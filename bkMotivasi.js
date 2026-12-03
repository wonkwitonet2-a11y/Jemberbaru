// bkMotivasi.js — Kalimat motivasi untuk apk BK (banner kecil di bawah header).
// Sumber = konfigurasi motivasi Joss (db.motivasi). Admin mengatur daftar kalimat
// dan saklar "Tampilkan di BK" dari Pengaturan Joss.
//
// Hemat egress: BK hanya menerima isi motivasi bila nomor versinya berbeda dari yang
// sudah tersimpan di HP (sama seperti seragam & PK). Setelah tersimpan di HP, banner
// tampil tanpa internet.

const MAX_ITEMS = 60;
const MAX_LEN = 160;
const MIN_IV = 10;
const DEF_IV = 30;

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/** Ubah konfigurasi motivasi Joss ke bentuk BK: { on, iv, items:[kalimat,...] } */
export function buildBkMotivasi(cfg) {
  const m = cfg && typeof cfg === 'object' ? cfg : {};
  const src = Array.isArray(m.terpilih) ? m.terpilih : [];
  const seen = new Set();
  const items = [];
  for (const raw of src) {
    const t = oneLine(raw).slice(0, MAX_LEN);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    items.push(t);
    if (items.length >= MAX_ITEMS) break;
  }
  const ivRaw = Number(m.intervalDetik);
  const iv = Number.isFinite(ivRaw) ? Math.min(600, Math.max(MIN_IV, Math.round(ivRaw))) : DEF_IV;
  // Saklar BK terpisah dari saklar Running Text YL. Bila belum pernah diatur: tampil.
  const on = m.bkEnabled !== false && items.length > 0;
  return { on, iv, items };
}

/** Nomor versi = sidik jari isi. Selalu > 0. Berubah otomatis kalau admin mengubah kalimat/saklar/interval. */
export function motivasiVersion(b) {
  const str = JSON.stringify([b.on ? 1 : 0, b.iv, b.items]);
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return (h % 2147483646) + 1;
}

/** Bentuk yang dikirim ke HP: { v, on, iv, items } */
export function currentBkMotivasi(cfg) {
  const b = buildBkMotivasi(cfg);
  return { v: motivasiVersion(b), on: b.on, iv: b.iv, items: b.on ? b.items : [] };
}
