// bkJadwal.js — Jadwal kunjungan YL yang diatur admin di Joss (Tahap B).
// Tanpa dependensi luar supaya mudah dites. Dipakai oleh bkApi.js (sisi HP) dan bkAdminApi.js (sisi admin).
//
// Tabel (lihat sql/004_bk_jadwal.sql): satu baris per YL.
//   cfg  = { mode, span, days }   pola hari + urutan sesi (sama dengan S.bdCfg di BK)
//   skip = { 'YYYY-MM-DD': true } tanggal pola yang diliburkan (S.bdSkip)
//   add  = { 'YYYY-MM-DD': true } tanggal tambahan kunjungan   (S.bdAdd)

export const JADWAL_MODES = ['ganjil', 'genap', 'center', 'manual'];
export const JADWAL_SPANS = ['sore_pagi', 'pagi_sore'];
export const DEFAULT_JADWAL_CFG = { mode: 'ganjil', span: 'sore_pagi' };
export const MAX_TANGGAL = 800;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

function cleanDates(v) {
  if (v == null) return { ok: true, value: {} };
  if (!isObj(v)) return { ok: false };
  const keys = Object.keys(v);
  if (keys.length > MAX_TANGGAL) return { ok: false };
  const out = {};
  for (const k of keys.sort()) {
    if (!validDate(k)) return { ok: false };
    if (v[k]) out[k] = true;
  }
  return { ok: true, value: out };
}

/** Saring masukan jadwal. Mengembalikan { ok, value:{cfg,skip,add} } atau { ok:false, error }. */
export function sanitizeJadwal(input) {
  if (!isObj(input)) return { ok: false, error: 'Format jadwal tidak valid.' };
  const c = isObj(input.cfg) ? input.cfg : {};
  const mode = c.mode == null ? DEFAULT_JADWAL_CFG.mode : c.mode;
  const span = c.span == null ? DEFAULT_JADWAL_CFG.span : c.span;
  if (!JADWAL_MODES.includes(mode)) return { ok: false, error: 'Pola kunjungan tidak dikenal.' };
  if (!JADWAL_SPANS.includes(span)) return { ok: false, error: 'Urutan sesi tidak dikenal.' };
  const cfg = { mode, span };
  if (c.days != null) {
    if (!Array.isArray(c.days) || c.days.length > 7 || !c.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
      return { ok: false, error: 'Hari kunjungan tidak valid.' };
    }
    cfg.days = [...new Set(c.days)].sort((a, b) => a - b);
  }
  const skip = cleanDates(input.skip);
  const add = cleanDates(input.add);
  if (!skip.ok || !add.ok) return { ok: false, error: 'Daftar tanggal tidak valid.' };
  return { ok: true, value: { cfg, skip: skip.value, add: add.value } };
}

/** Bentuk jadwal yang dikirim ke HP / panel admin. */
export const publicJadwal = (row) =>
  row
    ? {
        rev: Number(row.rev) || 0,
        cfg: isObj(row.cfg) ? row.cfg : { ...DEFAULT_JADWAL_CFG },
        skip: isObj(row.skip) ? row.skip : {},
        add: isObj(row.add) ? row.add : {},
      }
    : null;

/** Cadangan: bila admin belum pernah menyimpan, pakai pengaturan lama dari salinan BK (bdCfg/bdSkip/bdAdd). */
export function jadwalFromState(data) {
  const d = isObj(data) ? data : {};
  const s = sanitizeJadwal({ cfg: d.bdCfg, skip: d.bdSkip, add: d.bdAdd });
  const v = s.ok ? s.value : { cfg: { ...DEFAULT_JADWAL_CFG }, skip: {}, add: {} };
  return { rev: 0, ...v, dariBk: true };
}

export function createJadwalService(repo, { now = () => Date.now() } = {}) {
  /** Untuk HP: jadwal bila admin sudah menyimpan, selain itu null (HP memakai pengaturan lamanya). */
  async function jadwalForYl(ylId) {
    return publicJadwal(await repo.getJadwal(ylId));
  }

  /** Untuk panel admin. `stateData` = isi bk_state YL (untuk cadangan). */
  async function getForAdmin(ylId, stateData) {
    const row = await repo.getJadwal(ylId);
    return row ? { ...publicJadwal(row), oleh: row.oleh || '', updated_ms: row.updated_ms == null ? null : Number(row.updated_ms) } : jadwalFromState(stateData);
  }

  /** Ambil jadwal terbaru yang pernah disimpan (untuk mode jadwal global semua YL). */
  async function getGlobal(ylIds = [], fallbackStateData = null) {
    let row = typeof repo.getAnyJadwal === 'function' ? await repo.getAnyJadwal() : null;
    if (!row && Array.isArray(ylIds)) {
      for (const y of ylIds) {
        const cur = await repo.getJadwal(y);
        if (cur && (!row || (Number(cur.updated_ms) || 0) >= (Number(row.updated_ms) || 0))) {
          row = cur;
        }
      }
    }
    return row
      ? { ...publicJadwal(row), oleh: row.oleh || '', updated_ms: row.updated_ms == null ? null : Number(row.updated_ms) }
      : jadwalFromState(fallbackStateData);
  }

  async function save(ylId, input, oleh) {
    const s = sanitizeJadwal(input);
    if (!s.ok) return { ok: false, code: 'invalid_input', error: s.error };
    const cur = await repo.getJadwal(ylId);
    const row = await repo.saveJadwal({
      yl_id: ylId, ...s.value, rev: (cur ? Number(cur.rev) || 0 : 0) + 1, oleh: oleh || 'manager', updated_ms: now(),
    });
    return { ok: true, jadwal: publicJadwal(row), prev: cur ? publicJadwal(cur) : null };
  }

  /** Simpan jadwal yang sama untuk semua YL sekaligus. */
  async function saveAll(ylIds, input, oleh) {
    const s = sanitizeJadwal(input);
    if (!s.ok) return { ok: false, code: 'invalid_input', error: s.error };
    const uniqueIds = [...new Set((Array.isArray(ylIds) ? ylIds : []).map((x) => String(x || '').trim()).filter(Boolean))];
    const ts = now();
    const hasil = await Promise.all(
      uniqueIds.map(async (ylId) => {
        const cur = await repo.getJadwal(ylId);
        const row = await repo.saveJadwal({
          yl_id: ylId,
          ...s.value,
          rev: (cur ? Number(cur.rev) || 0 : 0) + 1,
          oleh: oleh || 'manager',
          updated_ms: ts,
        });
        return publicJadwal(row);
      })
    );
    const maxRev = hasil.reduce((m, j) => Math.max(m, Number(j?.rev) || 0), 0);
    return {
      ok: true,
      count: uniqueIds.length,
      jadwal: hasil[0]
        ? { ...hasil[0], rev: maxRev || hasil[0].rev, updated_ms: ts, oleh: oleh || 'manager' }
        : { rev: 1, ...s.value, updated_ms: ts, oleh: oleh || 'manager' },
    };
  }

  return { jadwalForYl, getForAdmin, getGlobal, save, saveAll };
}

/** Penyimpanan memori (tes / mode pratinjau tanpa Supabase). */
export function memoryJadwalStore() {
  const map = new Map();
  return {
    _jadwal: map,
    async getJadwal(y) { const r = map.get(y); return r ? JSON.parse(JSON.stringify(r)) : null; },
    async getAnyJadwal() {
      let best = null;
      for (const r of map.values()) {
        if (!best || (Number(r.updated_ms) || 0) > (Number(best.updated_ms) || 0) || ((Number(r.updated_ms) || 0) === (Number(best.updated_ms) || 0) && (Number(r.rev) || 0) > (Number(best.rev) || 0))) {
          best = r;
        }
      }
      return best ? JSON.parse(JSON.stringify(best)) : null;
    },
    async saveJadwal(row) { map.set(row.yl_id, JSON.parse(JSON.stringify(row))); return JSON.parse(JSON.stringify(row)); },
  };
}

/** Penyimpanan Supabase. `from(tabel)` = fungsi yang mengembalikan query builder (service key). */
export function supabaseJadwalMethods(from) {
  const must = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async getJadwal(y) {
      return must(await from('bk_jadwal').select('*').eq('yl_id', y).maybeSingle());
    },
    async getAnyJadwal() {
      return must(await from('bk_jadwal').select('*').order('updated_ms', { ascending: false }).limit(1).maybeSingle());
    },
    async saveJadwal(row) {
      return must(await from('bk_jadwal').upsert(row, { onConflict: 'yl_id' }).select('*').single());
    },
  };
}
