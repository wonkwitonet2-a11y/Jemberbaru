// bkSesi.js — Perintah sesi kerja (Mulai/Berhenti oleh admin) dan jejak perjalanan YL.
// Tanpa dependensi luar supaya mudah dites. Dipakai oleh bkApi.js (sisi HP) dan bkAdminApi.js (sisi admin).
//
// Tabel (lihat sql/003_bk_sesi_jejak.sql):
//   bk_sesi   : satu baris per YL per tanggal (WIB) = perintah terakhir admin + konfirmasi HP
//   bk_jejak  : titik GPS (lat/lng/akurasi/waktu) per YL per tanggal

const WIB_MS = 7 * 3600 * 1000;
export const MAX_JEJAK_BATCH = 300;
export const JEJAK_BACK_MS = 36 * 3600 * 1000; // titik lama maksimal 36 jam (HP offline)
export const JEJAK_AHEAD_MS = 5 * 60 * 1000;
export const MAX_ACC = 100;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Tanggal 'YYYY-MM-DD' menurut WIB (UTC+7). */
export const wibDate = (ms = Date.now()) => new Date(Number(ms) + WIB_MS).toISOString().slice(0, 10);
export const isValidTgl = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

/** Bentuk perintah yang dikirim ke HP. */
export const publicSesi = (row) =>
  row
    ? {
        tgl: row.tgl,
        status: row.status,
        rev: Number(row.rev) || 0,
        start: row.mulai_ms == null ? null : Number(row.mulai_ms),
        end: row.berhenti_ms == null ? null : Number(row.berhenti_ms),
      }
    : null;

/** Saring titik dari HP. Mengembalikan { rows, ditolak }. Tanggal dihitung server dari waktu titik (bukan dari klien). */
export function cleanJejakPoints(ylId, points, nowMs = Date.now()) {
  const rows = [];
  let ditolak = 0;
  const list = Array.isArray(points) ? points.slice(0, MAX_JEJAK_BATCH) : [];
  if (Array.isArray(points) && points.length > MAX_JEJAK_BATCH) ditolak += points.length - MAX_JEJAK_BATCH;
  for (const p of list) {
    if (!isObj(p)) { ditolak++; continue; }
    const t = Number(p.t);
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    const acc = p.acc == null ? null : Number(p.acc);
    const okT = Number.isInteger(t) && t >= nowMs - JEJAK_BACK_MS && t <= nowMs + JEJAK_AHEAD_MS;
    const okXY = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
    const okAcc = acc == null || (Number.isFinite(acc) && acc >= 0 && acc <= MAX_ACC);
    if (!okT || !okXY || !okAcc) { ditolak++; continue; }
    rows.push({
      yl_id: ylId,
      tgl: wibDate(t),
      t,
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      acc: acc == null ? null : Math.round(acc),
    });
  }
  return { rows, ditolak };
}

/** Layanan sesi. `repo` harus punya metode dari memorySesiStore()/supabaseSesiMethods(). */
export function createSesiService(repo, { now = () => Date.now() } = {}) {
  /** Perintah admin. aksi: 'mulai' | 'berhenti'. Selalu untuk hari ini (WIB). */
  async function setCommand(ylId, aksi, oleh) {
    if (aksi !== 'mulai' && aksi !== 'berhenti') return { ok: false, code: 'bad_aksi' };
    const t = now();
    const tgl = wibDate(t);
    const cur = await repo.getSesi(ylId, tgl);
    if (aksi === 'mulai') {
      if (cur && cur.status === 'mulai') return { ok: true, changed: false, sesi: cur };
      const row = await repo.saveSesiCmd({
        yl_id: ylId, tgl, status: 'mulai', rev: (cur ? Number(cur.rev) || 0 : 0) + 1,
        mulai_ms: t, berhenti_ms: null, oleh: oleh || 'manager', updated_ms: t,
      });
      return { ok: true, changed: true, sesi: row };
    }
    if (!cur || cur.status !== 'mulai') return { ok: true, changed: false, sesi: cur || null };
    const row = await repo.saveSesiCmd({
      yl_id: ylId, tgl, status: 'berhenti', rev: (Number(cur.rev) || 0) + 1,
      mulai_ms: cur.mulai_ms, berhenti_ms: t, oleh: oleh || 'manager', updated_ms: t,
    });
    return { ok: true, changed: true, sesi: row };
  }

  /** Perintah hari ini untuk HP + catat konfirmasi (ack) bila HP melaporkan revisi yang sudah dijalankan. */
  async function sesiForYl(ylId, { sesiTgl, sesiRev } = {}) {
    const t = now();
    const tgl = wibDate(t);
    const row = await repo.getSesi(ylId, tgl);
    if (row && sesiTgl === tgl && Number(sesiRev) === Number(row.rev) && Number(row.ack_rev || 0) !== Number(row.rev)) {
      await repo.ackSesi(ylId, tgl, Number(row.rev), t);
    }
    return publicSesi(row);
  }

  /** Terima titik jejak dari HP. */
  async function ingestJejak(ylId, points) {
    const t = now();
    const { rows, ditolak: tolakBentuk } = cleanJejakPoints(ylId, points, t);
    if (!rows.length) return { diterima: 0, ditolak: tolakBentuk };
    // Hanya terima titik pada tanggal yang punya perintah sesi.
    const tglList = [...new Set(rows.map((r) => r.tgl))];
    const ok = new Set();
    const lastByTgl = new Map();
    for (const tgl of tglList) {
      const s = await repo.getSesi(ylId, tgl);
      if (s) { ok.add(tgl); lastByTgl.set(tgl, Number(s.last_t) || 0); }
    }
    const pakai = rows.filter((r) => ok.has(r.tgl));
    const ditolak = tolakBentuk + (rows.length - pakai.length);
    if (pakai.length) {
      await repo.insertJejak(pakai);
      for (const tgl of ok) {
        const mx = pakai.filter((r) => r.tgl === tgl).reduce((m, r) => Math.max(m, r.t), 0);
        if (mx > (lastByTgl.get(tgl) || 0)) await repo.touchSesi(ylId, tgl, mx);
      }
    }
    return { diterima: pakai.length, ditolak };
  }

  /** Status semua YL hari ini untuk panel admin. */
  async function statusList(ylList, tgl) {
    const rows = await repo.listSesi(tgl);
    const byYl = new Map(rows.map((r) => [r.yl_id, r]));
    return ylList.map((y) => {
      const r = byYl.get(y.yl_id) || null;
      return {
        yl_id: y.yl_id,
        nama: y.nama || y.yl_id,
        area: y.area || '',
        status: !r ? 'belum' : r.status === 'mulai' ? 'bekerja' : 'selesai',
        rev: r ? Number(r.rev) || 0 : 0,
        mulai_ms: r && r.mulai_ms != null ? Number(r.mulai_ms) : null,
        berhenti_ms: r && r.berhenti_ms != null ? Number(r.berhenti_ms) : null,
        oleh: r ? r.oleh || '' : '',
        diterima_hp: !!(r && Number(r.ack_rev || 0) === Number(r.rev)),
        diterima_ms: r && r.ack_ms != null ? Number(r.ack_ms) : null,
        titik_terakhir_ms: r && r.last_t != null ? Number(r.last_t) : null,
      };
    });
  }

  return { setCommand, sesiForYl, ingestJejak, statusList };
}

/** Jarak (meter) antar dua titik. */
export const jarakM = (a, b) => {
  const R = 6371000;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

// ---------------------------------------------------------------------------
// Penyimpanan
// ---------------------------------------------------------------------------

/** Penyimpanan memori (tes / mode pratinjau tanpa Supabase). */
export function memorySesiStore() {
  const sesi = new Map(); // yl|tgl -> row
  const jejak = new Map(); // yl|tgl -> Map(t -> row)
  const k = (y, t) => y + '|' + t;
  return {
    _sesi: sesi,
    _jejak: jejak,
    async getSesi(y, tgl) { const r = sesi.get(k(y, tgl)); return r ? { ...r } : null; },
    async listSesi(tgl) { return [...sesi.values()].filter((r) => r.tgl === tgl).map((r) => ({ ...r })); },
    async listSesiRiwayat(y, dariTgl) {
      return [...sesi.values()].filter((r) => r.yl_id === y && r.tgl >= dariTgl).sort((a, b) => (a.tgl < b.tgl ? 1 : -1)).map((r) => ({ ...r }));
    },
    async saveSesiCmd(row) {
      const key = k(row.yl_id, row.tgl);
      const old = sesi.get(key) || { ack_rev: 0, ack_ms: null, last_t: null };
      const next = { ...old, ...row };
      sesi.set(key, next);
      return { ...next };
    },
    async ackSesi(y, tgl, rev, ms) {
      const r = sesi.get(k(y, tgl));
      if (r && Number(r.rev) === Number(rev)) { r.ack_rev = rev; r.ack_ms = ms; }
    },
    async touchSesi(y, tgl, lastT) {
      const r = sesi.get(k(y, tgl));
      if (r && lastT > (Number(r.last_t) || 0)) r.last_t = lastT;
    },
    async insertJejak(rows) {
      for (const r of rows) {
        const key = k(r.yl_id, r.tgl);
        if (!jejak.has(key)) jejak.set(key, new Map());
        if (!jejak.get(key).has(r.t)) jejak.get(key).set(r.t, { ...r });
      }
    },
    async listJejak(y, tgl) {
      const m = jejak.get(k(y, tgl));
      return m ? [...m.values()].sort((a, b) => a.t - b.t).map((r) => ({ t: r.t, lat: r.lat, lng: r.lng, acc: r.acc })) : [];
    },
    async purgeJejakLama(sebelumTgl) {
      let n = 0;
      for (const [key, m] of jejak) {
        const tgl = key.split('|')[1];
        if (tgl < sebelumTgl) { n += m.size; jejak.delete(key); }
      }
      return n;
    },
  };
}

/** Penyimpanan Supabase. `from(tabel)` = fungsi yang mengembalikan query builder (service key). */
export function supabaseSesiMethods(from) {
  const must = ({ data, error }) => { if (error) throw error; return data; };
  const PAGE = 1000;
  return {
    async getSesi(y, tgl) {
      return must(await from('bk_sesi').select('*').eq('yl_id', y).eq('tgl', tgl).maybeSingle());
    },
    async listSesi(tgl) {
      return must(await from('bk_sesi').select('*').eq('tgl', tgl)) || [];
    },
    async listSesiRiwayat(y, dariTgl) {
      return must(await from('bk_sesi').select('*').eq('yl_id', y).gte('tgl', dariTgl).order('tgl', { ascending: false }).limit(120)) || [];
    },
    // Hanya kolom perintah yang ditulis, jadi kolom ack_* dan last_t tidak tertimpa.
    async saveSesiCmd(row) {
      return must(await from('bk_sesi').upsert(row, { onConflict: 'yl_id,tgl' }).select('*').single());
    },
    async ackSesi(y, tgl, rev, ms) {
      must(await from('bk_sesi').update({ ack_rev: rev, ack_ms: ms }).eq('yl_id', y).eq('tgl', tgl).eq('rev', rev));
    },
    async touchSesi(y, tgl, lastT) {
      must(await from('bk_sesi').update({ last_t: lastT }).eq('yl_id', y).eq('tgl', tgl));
    },
    async insertJejak(rows) {
      must(await from('bk_jejak').upsert(rows, { onConflict: 'yl_id,tgl,t', ignoreDuplicates: true }));
    },
    async listJejak(y, tgl) {
      const out = [];
      for (let from0 = 0; from0 < 30000; from0 += PAGE) {
        const d = must(await from('bk_jejak').select('t,lat,lng,acc').eq('yl_id', y).eq('tgl', tgl)
          .order('t', { ascending: true }).range(from0, from0 + PAGE - 1)) || [];
        out.push(...d.map((r) => ({ t: Number(r.t), lat: r.lat, lng: r.lng, acc: r.acc })));
        if (d.length < PAGE) break;
      }
      return out;
    },
    async purgeJejakLama(sebelumTgl) {
      const { error, count } = await from('bk_jejak').delete({ count: 'exact' }).lt('tgl', sebelumTgl);
      if (error) throw error;
      return Number(count) || 0;
    },
  };
}
