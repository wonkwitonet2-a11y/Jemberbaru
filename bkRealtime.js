// bkRealtime.js — Sinyal realtime Buku Kunjung (BK) lewat Server-Sent Events.
//
// Server TIDAK mengirim data, hanya sinyal kecil "ada perubahan". Klien (HP YL / layar admin) lalu menarik
// data lewat endpoint biasa. Hasilnya: perubahan sampai dalam sekitar 1 detik tanpa klien bertanya
// terus-menerus ke server (hemat egress & kuota Supabase).
// Kanal: "<yl_id>" = HP milik YL itu; "admin:<yl_id>" = layar admin yang membuka YL itu; "admin:*" = layar admin umum.
// Bila sinyal terputus (jaringan buruk / proxy menahan data), klien otomatis kembali ke polling lambat.
//
// Hub disimpan di globalThis supaya server.ts, bkApi.js dan bkAdminApi.js pasti memakai satu hub yang sama.
const H = (globalThis.__bkRtHub = globalThis.__bkRtHub || { subs: new Map(), total: 0, pend: new Map() });
const BEAT_MS = 20_000;     // detak jantung supaya koneksi tidak dianggap mati oleh proxy
const BYE_MS = 240_000;     // tutup rapi sebelum batas waktu request Cloud Run; klien langsung sambung lagi
const MAX_PER_KEY = 3;      // satu YL boleh punya beberapa HP/tab
const MAX_TOTAL = 400;

const flush = (res) => { try { if (typeof res.flush === 'function') res.flush(); } catch (e) { /* abaikan */ } };
const write = (res, s) => { try { res.write(s); flush(res); return true; } catch (e) { return false; } };

export function bkOpenStream(req, res, key) {
  key = String(key || '');
  if (H.total >= MAX_TOTAL) { res.status(503).json({ ok: false, code: 'stream_full' }); return false; }
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform', // no-transform: middleware compression tidak menahan data
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  req.socket && req.socket.setTimeout && req.socket.setTimeout(0);
  let set = H.subs.get(key);
  if (!set) { set = new Set(); H.subs.set(key, set); }
  while (set.size >= MAX_PER_KEY) { // buang koneksi paling lama
    const old = set.values().next().value;
    try { old.end(); } catch (e) { /* abaikan */ }
    set.delete(old); H.total = Math.max(0, H.total - 1);
  }
  set.add(res); H.total++;
  write(res, 'retry: 3000\n\nevent: hello\ndata: {}\n\n');
  const beat = setInterval(() => { if (!write(res, ': ping\n\n')) cleanup(); }, BEAT_MS);
  const bye = setTimeout(() => { write(res, 'event: bye\ndata: {}\n\n'); try { res.end(); } catch (e) { /* abaikan */ } cleanup(); }, BYE_MS);
  let done = false;
  function cleanup() {
    if (done) return; done = true;
    clearInterval(beat); clearTimeout(bye);
    const s = H.subs.get(key);
    if (s && s.delete(res)) { H.total = Math.max(0, H.total - 1); if (!s.size) H.subs.delete(key); }
  }
  res.on('close', cleanup);
  res.on('error', cleanup);
  return true;
}

const payload = (kind) => `event: change\ndata: ${JSON.stringify({ k: kind || 'change', t: Date.now() })}\n\n`;

export function bkNotifyYl(key, kind) {
  const set = H.subs.get(String(key || ''));
  if (!set) return 0;
  let n = 0;
  for (const res of [...set]) if (write(res, payload(kind))) n++;
  return n;
}

// Sinyal yang sering datang (mis. jejak GPS tiap beberapa detik): digabung supaya satu kanal paling banyak
// menerima satu sinyal per `ms`. Sinyal terakhir tetap terkirim (tidak ada yang hilang).
export function bkNotifyCoalesced(key, kind, ms = 2000) {
  key = String(key || '');
  if (!H.subs.has(key)) return 0;
  const p = H.pend.get(key);
  if (p) { p.again = true; return 0; }
  const n = bkNotifyYl(key, kind);
  const st = { again: false };
  H.pend.set(key, st);
  setTimeout(() => {
    H.pend.delete(key);
    if (st.again) bkNotifyYl(key, kind);
  }, ms);
  return n;
}

// Semua HP YL (kanal tanpa awalan "admin:") — untuk perubahan umum: motivasi, kontes, konvensi, seragam.
export function bkNotifyYlAll(kind) {
  let n = 0;
  for (const key of [...H.subs.keys()]) if (!key.startsWith('admin:')) n += bkNotifyYl(key, kind);
  return n;
}

// Semua kanal (YL + admin).
export function bkNotifyAll(kind) {
  let n = 0;
  for (const key of [...H.subs.keys()]) n += bkNotifyYl(key, kind);
  return n;
}

export function bkStreamStats() { return { kanal: H.subs.size, koneksi: H.total }; }
