// bkApi.js — Jalur sinkron Buku Kunjung (BK) <-> Joss.
//
// BK tetap offline-first. Saat ada sinyal dan koneksi ke Joss dinyalakan, BK memanggil:
//   POST /api/bk/pull  -> ambil koreksi dari Joss, data master (profil/target/dll) dan jadwal seragam
//   POST /api/bk/push  -> kirim salinan data BK + ringkasan Rekap
//
// Aturan penting:
//  - Token YL disimpan sebagai hash SHA-256 di tabel bk_yl; kunci Supabase hanya ada di server (env), tidak di apk BK.
//  - push memakai nomor revisi (base_rev): kalau salinan BK ketinggalan, server menolak (409 stale).
//  - push juga ditolak (409 need_pull) kalau masih ada koreksi Joss yang belum diterapkan BK, jadi koreksi tidak tertimpa.
//    Urutan BK saat sinkron: pull -> terapkan koreksi -> push.
//  - Modul ini sengaja tidak mengimpor express/supabase di tingkat atas, supaya logikanya bisa dites tanpa keduanya.
import crypto from 'node:crypto';

const ID_RE = /^[A-Za-z0-9_-]{3,40}$/;
const YM_RE = /^\d{4}-\d{2}$/;
const MAX_OPS = 500;

export const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const safeEq = (a, b) => {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const int0 = (v) => Number.isInteger(v) && v >= 0;
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0; };

/** Logika sinkron. `repo` = akses data (lihat supabaseRepo / memoryRepo). */
export function createBkService(repo, { now = () => new Date() } = {}) {
  const fail = (status, code, extra) => ({ status, body: { ok: false, code, ...(extra || {}) } });

  async function auth(yl, token) {
    if (typeof yl !== 'string' || !ID_RE.test(yl) || typeof token !== 'string' || token.length < 8 || token.length > 200) {
      return { err: fail(400, 'bad_request') };
    }
    const row = await repo.getYl(yl);
    if (!row || !row.aktif || !safeEq(row.token_hash, sha256(token))) return { err: fail(401, 'unauthorized') };
    return { row };
  }

  // body: { yl, token, since_op, seragam_v }
  async function pull(b) {
    const a = await auth(b.yl, b.token);
    if (a.err) return a.err;
    const since = int0(b.since_op) ? b.since_op : 0;
    const sv = int0(b.seragam_v) ? b.seragam_v : 0;
    const [st, ops, master, sg] = await Promise.all([
      repo.getStateMeta(b.yl), repo.getOps(b.yl, since, MAX_OPS), repo.getMaster(b.yl), repo.getSeragam(),
    ]);
    const body = {
      ok: true,
      server_time: now().toISOString(),
      rev: st ? st.rev : 0,
      ops,
      more_ops: ops.length >= MAX_OPS,
      master: master ? { rev: master.rev, data: master.data } : null,
    };
    if (sg && sg.v > sv) body.seragam = { v: sg.v, items: sg.items };   // hanya dikirim kalau ada versi baru
    return { status: 200, body };
  }

  // body: { yl, token, base_rev, applied_through, state, rekap:[{ym,plg,rk,ra,rb,pjl}] }
  async function push(b) {
    const a = await auth(b.yl, b.token);
    if (a.err) return a.err;
    if (!int0(b.base_rev) || !int0(b.applied_through)) return fail(400, 'bad_request');
    const s = b.state;
    if (!isObj(s) || !Array.isArray(s.customers) || !isObj(s.days)) return fail(400, 'bad_state');
    if (JSON.stringify(s).length > 3_000_000) return fail(413, 'too_large');
    if (b.rekap !== undefined && (!Array.isArray(b.rekap) || b.rekap.length > 24)) return fail(400, 'bad_rekap');

    const maxOp = await repo.maxOpId(b.yl);
    if (maxOp > b.applied_through) return fail(409, 'need_pull', { max_op: maxOp });

    const meta = await repo.getStateMeta(b.yl);
    const cur = meta ? meta.rev : 0;
    if (b.base_rev !== cur) return fail(409, 'stale', { rev: cur });

    const rev = cur + 1;
    const t = now().toISOString();
    const saved = await repo.casState(b.yl, cur, { yl_id: b.yl, data: s, rev, applied_op: b.applied_through, updated_at: t });
    if (!saved) {
      const m2 = await repo.getStateMeta(b.yl);
      return fail(409, 'stale', { rev: m2 ? m2.rev : 0 });
    }
    const rows = (b.rekap || [])
      .filter((r) => isObj(r) && YM_RE.test(r.ym))
      .map((r) => ({
        yl_id: b.yl, ym: r.ym, plg: num(r.plg), rk: num(r.rk), ra: num(r.ra), rb: num(r.rb),
        pjl: isObj(r.pjl) && JSON.stringify(r.pjl).length <= 4000 ? r.pjl : {}, updated_at: t,
      }));
    if (rows.length) await repo.upsertRekap(rows);
    return { status: 200, body: { ok: true, rev } };
  }

  return { pull, push };
}

/** Akses data lewat Supabase (service key). `client` boleh berupa klien Supabase atau fungsi yang mengembalikan klien (atau null kalau belum siap). */
export function supabaseRepo(client) {
  const sb = {
    from(t) {
      const c = typeof client === 'function' ? client() : client;
      if (!c) { const e = new Error('Supabase belum siap'); e.code = 'DB_NOT_READY'; throw e; }
      return c.from(t);
    },
  };
  const must = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async getYl(yl) {
      return must(await sb.from('bk_yl').select('yl_id,token_hash,aktif').eq('yl_id', yl).maybeSingle());
    },
    async getStateMeta(yl) {
      return must(await sb.from('bk_state').select('rev,applied_op').eq('yl_id', yl).maybeSingle());
    },
    // Simpan hanya kalau rev di database masih sama dengan `cur` (compare-and-set), supaya dua kiriman bersamaan tidak saling timpa.
    async casState(yl, cur, row) {
      if (cur === 0) {
        const { error } = await sb.from('bk_state').insert(row);
        if (error) { if (error.code === '23505') return false; throw error; }
        return true;
      }
      const data = must(await sb.from('bk_state').update(row).eq('yl_id', yl).eq('rev', cur).select('rev'));
      return Array.isArray(data) && data.length === 1;
    },
    async maxOpId(yl) {
      const d = must(await sb.from('bk_koreksi').select('id').eq('yl_id', yl).order('id', { ascending: false }).limit(1));
      return d && d[0] ? Number(d[0].id) : 0;
    },
    async getOps(yl, since, limit) {
      const d = must(await sb.from('bk_koreksi').select('id,tgl,sesi,cust_id,field,value,old_value,oleh,created_at')
        .eq('yl_id', yl).gt('id', since).order('id', { ascending: true }).limit(limit));
      return (d || []).map((r) => ({ ...r, id: Number(r.id) }));
    },
    async getMaster(yl) {
      return must(await sb.from('bk_master').select('rev,data').eq('yl_id', yl).maybeSingle());
    },
    async getSeragam() {
      return must(await sb.from('bk_seragam').select('v,items').eq('id', 1).maybeSingle());
    },
    async upsertRekap(rows) {
      must(await sb.from('bk_rekap').upsert(rows, { onConflict: 'yl_id,ym' }));
    },
  };
}

/** Penyimpanan di memori — hanya untuk tes. */
export function memoryRepo({ yl = [], master = {}, seragam = { v: 0, items: {} } } = {}) {
  const state = new Map(); const rekap = new Map(); const ops = []; let seq = 0;
  return {
    _state: state, _rekap: rekap, _ops: ops,
    addOp(o) { const id = ++seq; ops.push({ id, created_at: new Date().toISOString(), ...o }); return id; },
    async getYl(id) { return yl.find((r) => r.yl_id === id) || null; },
    async getStateMeta(id) { const s = state.get(id); return s ? { rev: s.rev, applied_op: s.applied_op } : null; },
    async casState(id, cur, row) {
      const s = state.get(id);
      if ((s ? s.rev : 0) !== cur) return false;
      state.set(id, row); return true;
    },
    async maxOpId(id) { return ops.filter((o) => o.yl_id === id).reduce((m, o) => Math.max(m, o.id), 0); },
    async getOps(id, since, limit) { return ops.filter((o) => o.yl_id === id && o.id > since).slice(0, limit); },
    async getMaster(id) { return master[id] || null; },
    async getSeragam() { return seragam; },
    async upsertRekap(rows) { rows.forEach((r) => rekap.set(r.yl_id + '|' + r.ym, r)); },
  };
}

/** Hanya untuk server yang belum punya klien Supabase sendiri. Di Joss pakai mountBkApi(..., { getClient }). */
export async function bkRepoFromEnv(env = process.env) {
  const url = env.SUPABASE_URL; const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY;
  if (!url || !key) { console.warn('[bk] SUPABASE_URL / kunci service belum diatur: /api/bk dinonaktifkan'); return null; }
  const { createClient } = await import('@supabase/supabase-js');
  return supabaseRepo(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
}

// Pembatas sederhana: maks 120 permintaan/menit per alamat, dan 10 token salah per 10 menit.
function rateGuard(now = () => Date.now()) {
  const hits = new Map(); const fails = new Map();
  const ipOf = (req) => {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    return xff.length ? xff[xff.length - 1] : (req.ip || 'unknown');
  };
  const bump = (map, ip, win) => {
    const t = now(); let e = map.get(ip);
    if (!e || t > e.reset) { e = { n: 0, reset: t + win }; map.set(ip, e); }
    e.n++; if (map.size > 5000) for (const [k, v] of map) if (t > v.reset) map.delete(k);
    return e.n;
  };
  return {
    blocked(req) {
      const ip = ipOf(req); const f = fails.get(ip);
      if (f && now() <= f.reset && f.n >= 10) return true;
      return bump(hits, ip, 60_000) > 120;
    },
    fail(req) { bump(fails, ipOf(req), 600_000); },
  };
}

/**
 * Pasang /api/bk/pull dan /api/bk/push di aplikasi express (sinkron, tidak perlu await).
 * Beri salah satu: { repo } atau { getClient: () => klienSupabase | null }.
 * Tidak pernah melempar error: kalau penyimpanan belum siap, jalur dijawab 503.
 * PENTING di Joss: pasang SEBELUM gerbang data `app.use("/api", ...)` supaya push BK tidak ikut antre/terkunci dengan penyimpanan main_db.
 */
export function mountBkApi(app, express, { repo, getClient } = {}) {
  let service = null;
  try {
    const r = repo || (typeof getClient === 'function' ? supabaseRepo(getClient) : null);
    if (r) service = createBkService(r);
  } catch (e) {
    console.error('[bk] gagal menyiapkan penyimpanan:', e && e.message);
  }
  const guard = rateGuard();
  const router = express.Router();
  router.use((req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',          // aman: autentikasi memakai token, bukan cookie
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  router.use(express.json({ limit: '3mb' }));
  const route = (name) => async (req, res) => {
    if (!service) return res.status(503).json({ ok: false, code: 'not_configured' });
    if (guard.blocked(req)) return res.status(429).json({ ok: false, code: 'too_many_requests' });
    try {
      const out = await service[name](isObj(req.body) ? req.body : {});
      if (out.status === 401) guard.fail(req);
      res.status(out.status).json(out.body);
    } catch (e) {
      if (e && e.code === 'DB_NOT_READY') return res.status(503).json({ ok: false, code: 'not_ready' });
      console.error('[bk]', name, e && e.message);
      res.status(500).json({ ok: false, code: 'server_error' });
    }
  };
  router.post('/pull', route('pull'));
  router.post('/push', route('push'));
  // eslint-disable-next-line no-unused-vars
  router.use((err, _req, res, _next) => {
    const big = err && err.type === 'entity.too.large';
    res.status(big ? 413 : 400).json({ ok: false, code: big ? 'too_large' : 'bad_json' });
  });
  app.use('/api/bk', router);
  return { configured: !!service };
}
