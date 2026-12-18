// bkApi.js — Jalur sinkron Buku Kunjung (BK) <-> Joss.
//
// BK tetap offline-first. Saat ada sinyal dan koneksi ke Joss dinyalakan, BK memanggil:
//   POST /api/bk/bootstrap -> muat ulang state penuh + master + seragam (saat masuk di HP baru)
//   POST /api/bk/pull      -> ambil koreksi dari Joss, data master (profil/target/dll), jadwal seragam, PK dan kalimat motivasi (hanya bila berubah)
//   POST /api/bk/push      -> kirim salinan data BK + ringkasan Rekap
//   POST /api/bk/sesi      -> ambil perintah Mulai/Berhenti + jadwal kunjungan dari admin (ringan, dipanggil berkala)
//   POST /api/bk/jejak     -> kirim titik jejak GPS (juga mengembalikan perintah sesi)
import crypto from 'node:crypto';
import { createSesiService, memorySesiStore, supabaseSesiMethods } from './bkSesi.js';
import { createJadwalService, memoryJadwalStore, supabaseJadwalMethods } from './bkJadwal.js';
import { createPkService, jossPkMethods } from './bkPk.js';
import { bkOpenStream, bkNotifyYl, bkNotifyCoalesced } from './bkRealtime.js';
import { validFotoDataUrl } from './bkFoto.js';
import { currentBkMotivasi } from './bkMotivasi.js';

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
export function createBkService(repo, { now = () => new Date(), lenientAuth = false, verifySessionToken = null, onPushed = null, onFoto = null, getMotivasi = null, getKontes = null, getKonvensi = null } = {}) {
  const hasSesi = typeof repo.getSesi === 'function';
  const sesiSvc = hasSesi ? createSesiService(repo, { now: () => now().getTime() }) : null;
  const sesiOf = async (yl, b) => {
    if (!sesiSvc) return null;
    try {
      return await sesiSvc.sesiForYl(yl, { sesiTgl: b.sesi_tgl, sesiRev: b.sesi_rev });
    } catch (e) {
      console.error('[bk] sesi:', e && e.message); // tabel bk_sesi belum dibuat -> sinkron lain tetap jalan
      return null;
    }
  };
  const jadwalSvc = typeof repo.getJadwal === 'function' ? createJadwalService(repo) : null;
  const jadwalOf = async (yl) => {
    if (!jadwalSvc) return null;
    try {
      return await jadwalSvc.jadwalForYl(yl);
    } catch (e) {
      console.error('[bk] jadwal:', e && e.message); // tabel bk_jadwal belum dibuat -> sinkron lain tetap jalan
      return null;
    }
  };
  const pkSvc = typeof repo.getPk === 'function' ? createPkService(repo) : null;
  const pkOf = async () => {
    if (!pkSvc) return null;
    try {
      return await pkSvc.forHp();
    } catch (e) {
      console.error('[bk] pk:', e && e.message); // PK dibaca dari data Joss; kalau gagal, sinkron lain tetap jalan
      return null;
    }
  };
  // Motivasi dibaca dari konfigurasi Joss yang sudah ada di memori server (tanpa query Supabase tambahan).
  const motOf = () => {
    if (typeof getMotivasi !== 'function') return null;
    try {
      return currentBkMotivasi(getMotivasi());
    } catch (e) {
      console.error('[bk] motivasi:', e && e.message); // gagal di sini tidak boleh menggagalkan sinkron lain
      return null;
    }
  };
  // Data kontes milik YL ini (aturan + penjualan/PB/botol dalam periode). Gagal di sini tidak boleh menggagalkan sinkron lain.
  const kontesOf = async (row) => {
    if (typeof getKontes !== 'function') return null;
    try {
      return await getKontes(row);
    } catch (e) {
      console.error('[bk] kontes:', e && e.message);
      return null;
    }
  };
  const konvensiOf = async (row) => {
    if (typeof getKonvensi !== 'function') return null;
    try {
      return await getKonvensi(row);
    } catch (e) {
      console.error('[bk] konvensi:', e && e.message);
      return null;
    }
  };
  const fail = (status, code, extra) => ({ status, body: { ok: false, code, ...(extra || {}) } });

  async function auth(yl, token, sessionToken) {
    if (typeof yl !== 'string' || !ID_RE.test(yl)) {
      return { err: fail(400, 'bad_request') };
    }
    const hasSessionToken = typeof sessionToken === 'string' && sessionToken.length >= 16 && sessionToken.length <= 512;
    const hasToken = typeof token === 'string' && token.length >= 8 && token.length <= 200;
    if (!hasSessionToken && !hasToken && !lenientAuth) {
      return { err: fail(400, 'bad_request') };
    }
    const row = await repo.getYl(yl);
    if (!row || !row.aktif) return { err: fail(401, 'unauthorized') };
    // Mode tanpa token: cukup YL terdaftar & aktif (tidak perlu login ulang saat token hangus)
    if (lenientAuth) return { row };

    if (hasSessionToken && typeof verifySessionToken === 'function' && verifySessionToken(yl, sessionToken)) {
      return { row };
    }
    if (hasToken && row.token_hash && safeEq(row.token_hash, sha256(token))) {
      return { row };
    }
    return { err: fail(401, 'unauthorized') };
  }

  // body: { yl, token?, sessionToken?, since_op, seragam_v }
  async function pull(b) {
    const a = await auth(b.yl, b.token, b.sessionToken);
    if (a.err) return a.err;
    const since = int0(b.since_op) ? b.since_op : 0;
    const sv = int0(b.seragam_v) ? b.seragam_v : 0;
    // Hemat egress: data master besar hanya diunduh bila revisinya beda dari yang sudah ada di HP.
    const mr = int0(b.master_rev) ? b.master_rev : 0;
    const getMasterIfNew = async () => {
      if (mr > 0 && typeof repo.getMasterRev === 'function') {
        const cur = await repo.getMasterRev(b.yl);
        if (cur !== null && cur !== undefined && Number(cur) === mr) return null; // sama: tidak perlu dikirim ulang
      }
      return repo.getMaster(b.yl);
    };
    const [st, ops, master, sg] = await Promise.all([
      repo.getStateMeta(b.yl), repo.getOps(b.yl, since, MAX_OPS), getMasterIfNew(), repo.getSeragam(),
    ]);
    const body = {
      ok: true,
      server_time: now().toISOString(),
      rev: st ? st.rev : 0,
      ops,
      more_ops: ops.length >= MAX_OPS,
      master: master ? { rev: master.rev, data: master.data } : null,
    };
    if (sg && sg.v > sv) body.seragam = { v: sg.v, items: sg.items };
    body.sesi = await sesiOf(b.yl, b);
    body.jadwal = await jadwalOf(b.yl);
    const pk = await pkOf();
    if (pk && pk.v !== (int0(b.pk_v) ? b.pk_v : 0)) body.pk = pk;
    const mot = motOf();
    if (mot && mot.v !== (int0(b.mot_v) ? b.mot_v : 0)) body.mot = mot;
    const kon = await kontesOf(a.row);
    if (kon && kon.v !== (int0(b.kontes_v) ? b.kontes_v : 0)) body.kontes = kon;
    const konv = await konvensiOf(a.row);
    if (konv && konv.v !== (int0(b.konvensi_v) ? b.konvensi_v : 0)) body.konvensi = konv;
    return { status: 200, body };
  }

  // body: { yl, token?, sessionToken?, sesi_tgl?, sesi_rev? }
  async function sesi(b) {
    const a = await auth(b.yl, b.token, b.sessionToken);
    if (a.err) return a.err;
    return { status: 200, body: { ok: true, server_time: now().toISOString(), sesi: await sesiOf(b.yl, b), jadwal: await jadwalOf(b.yl) } };
  }

  // body: { yl, token?, sessionToken?, points:[{t,lat,lng,acc}], sesi_tgl?, sesi_rev? }
  async function jejak(b) {
    const a = await auth(b.yl, b.token, b.sessionToken);
    if (a.err) return a.err;
    if (!sesiSvc) return fail(503, 'not_configured');
    if (!Array.isArray(b.points)) return fail(400, 'bad_request');
    const r = await sesiSvc.ingestJejak(b.yl, b.points);
    return { status: 200, body: { ok: true, ...r, sesi: await sesiOf(b.yl, b) } };
  }

  // body: { yl, token?, sessionToken? }
  async function bootstrap(b) {
    const a = await auth(b.yl, b.token, b.sessionToken);
    if (a.err) return a.err;
    const getFull = typeof repo.getStateFull === 'function'
      ? repo.getStateFull(b.yl)
      : repo.getStateMeta(b.yl);
    const [stFull, master, sg] = await Promise.all([
      getFull, repo.getMaster(b.yl), repo.getSeragam(),
    ]);
    const appliedOp = stFull ? Number(stFull.applied_op || 0) : 0;
    const ops = await repo.getOps(b.yl, appliedOp, MAX_OPS);
    return {
      status: 200,
      body: {
        ok: true,
        server_time: now().toISOString(),
        rev: stFull ? Number(stFull.rev || 0) : 0,
        applied_op: appliedOp,
        state: (stFull && isObj(stFull.data)) ? stFull.data : null,
        ops,
        more_ops: ops.length >= MAX_OPS,
        master: master ? { rev: master.rev, data: master.data } : null,
        seragam: sg && isObj(sg.items) ? { v: Number(sg.v || 0), items: sg.items } : null,
        sesi: await sesiOf(b.yl, b),
        jadwal: await jadwalOf(b.yl),
        pk: await pkOf(),
        mot: motOf(),
        kontes: await kontesOf(a.row),
        konvensi: await konvensiOf(a.row),
      },
    };
  }

  // body: { yl, token?, sessionToken?, base_rev, applied_through, state, rekap:[{ym,plg,rk,ra,rb,pjl}] }
  async function push(b) {
    const a = await auth(b.yl, b.token, b.sessionToken);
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
    if (typeof onPushed === 'function') {
      try { await onPushed({ yl: b.yl, row: a.row, state: s }); } catch (e) { console.error('[bk] onPushed:', e && e.message); } // gagal di sini tidak boleh menggagalkan sinkron HP
    }
    return { status: 200, body: { ok: true, rev } };
  }

  // body: { yl, token?, sessionToken?, foto: "data:image/jpeg;base64,..." } — YL mengganti foto profil di BK; Joss ikut berubah
  async function foto(b) {
    const a = await auth(b.yl, b.token, b.sessionToken);
    if (a.err) return a.err;
    if (typeof onFoto !== 'function') return fail(501, 'not_implemented');
    if (!validFotoDataUrl(b.foto)) return fail(400, 'bad_foto');
    await onFoto({ yl: b.yl, row: a.row, foto: b.foto });
    return { status: 200, body: { ok: true } };
  }

  return { pull, push, bootstrap, sesi, jejak, foto, auth };
}

/** Akses data lewat Supabase (service key). */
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
    ...supabaseSesiMethods((t) => sb.from(t)),
    ...supabaseJadwalMethods((t) => sb.from(t)),
    ...jossPkMethods(),
    async getYl(yl) {
      return must(await sb.from('bk_yl').select('yl_id,token_hash,aktif').eq('yl_id', yl).maybeSingle());
    },
    async getStateMeta(yl) {
      return must(await sb.from('bk_state').select('rev,applied_op').eq('yl_id', yl).maybeSingle());
    },
    async getStateFull(yl) {
      return must(await sb.from('bk_state').select('rev,applied_op,data').eq('yl_id', yl).maybeSingle());
    },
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
    async getMasterRev(yl) {
      const r = must(await sb.from('bk_master').select('rev').eq('yl_id', yl).maybeSingle());
      return r ? Number(r.rev) : null;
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
    ...memorySesiStore(),
    ...memoryJadwalStore(),
    ...jossPkMethods(),
    _state: state, _rekap: rekap, _ops: ops,
    addOp(o) { const id = ++seq; ops.push({ id, created_at: new Date().toISOString(), ...o }); return id; },
    async getYl(id) { return yl.find((r) => r.yl_id === id) || null; },
    async getStateMeta(id) { const s = state.get(id); return s ? { rev: s.rev, applied_op: s.applied_op } : null; },
    async getStateFull(id) { const s = state.get(id); return s ? { rev: s.rev, applied_op: s.applied_op, data: s.data } : null; },
    async casState(id, cur, row) {
      const s = state.get(id);
      if ((s ? s.rev : 0) !== cur) return false;
      state.set(id, row); return true;
    },
    async maxOpId(id) { return ops.filter((o) => o.yl_id === id).reduce((m, o) => Math.max(m, o.id), 0); },
    async getOps(id, since, limit) { return ops.filter((o) => o.yl_id === id && o.id > since).slice(0, limit); },
    async getMaster(id) { return master[id] || null; },
    async getMasterRev(id) { return master[id] ? Number(master[id].rev) : null; },
    async getSeragam() { return seragam; },
    async upsertRekap(rows) { rows.forEach((r) => rekap.set(r.yl_id + '|' + r.ym, r)); },
  };
}

// Pembatas: dihitung PER YL (bukan per alamat IP), supaya banyak YL di WiFi/IP operator/proxy yang sama
// tidak saling memblokir. Maks 240 permintaan/menit per YL, 10 token salah per 10 menit per YL,
// dan batas longgar per IP (1500/menit) hanya untuk mencegah penyalahgunaan. Token yang valid tidak pernah ikut terblokir.
function rateGuard(now = () => Date.now()) {
  const hits = new Map(); const fails = new Map(); const ipHits = new Map();
  const ipOf = (req) => {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    return xff.length ? xff[xff.length - 1] : (req.ip || 'unknown');
  };
  const keyOf = (req) => {
    const b = req && req.body && typeof req.body === 'object' ? req.body : {};
    const yl = typeof b.yl === 'string' ? b.yl.trim().slice(0, 60) : '';
    return yl ? 'yl:' + yl : 'ip:' + ipOf(req);
  };
  const bump = (map, k, win) => {
    const t = now(); let e = map.get(k);
    if (!e || t > e.reset) { e = { n: 0, reset: t + win }; map.set(k, e); }
    e.n++; if (map.size > 5000) for (const [kk, v] of map) if (t > v.reset) map.delete(kk);
    return e.n;
  };
  return {
    blocked(req) {
      const k = keyOf(req); const f = fails.get(k);
      if (f && now() <= f.reset && f.n >= 10) return true;
      if (bump(ipHits, ipOf(req), 60_000) > 1500) return true;
      return bump(hits, k, 60_000) > 240;
    },
    fail(req) { bump(fails, keyOf(req), 600_000); },
    ok(req) { fails.delete(keyOf(req)); },
  };
}

export function mountBkApi(app, express, { repo, getClient, lenientAuth, verifySessionToken, onPushed, onFoto, onDevice, getMotivasi, getKontes, getKonvensi } = {}) {
  let service = null;
  try {
    const r = repo || (typeof getClient === 'function' ? supabaseRepo(getClient) : null);
    if (r) service = createBkService(r, { lenientAuth, verifySessionToken, onPushed, onFoto, getMotivasi, getKontes, getKonvensi });
  } catch (e) {
    console.error('[bk] gagal menyiapkan penyimpanan:', e && e.message);
  }
  const guard = rateGuard();
  const router = express.Router();
  router.use((req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',          // aman: autentikasi memakai JSON token/sessionToken, bukan cookie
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
      if (out.status === 401) guard.fail(req); else if (out.status === 200) guard.ok(req);
      res.status(out.status).json(out.body);
      // Catat HP yang dipakai YL (model, terakhir aktif, lokasi terakhir). Tidak boleh mengganggu respons.
      if (out.status === 200 && typeof onDevice === 'function' && isObj(req.body) && typeof req.body.yl === 'string') {
        try { onDevice({ yl: req.body.yl.trim(), kind: name, body: req.body, ua: String(req.headers['user-agent'] || '') }); } catch (e) { /* abaikan */ }
      }
      // Realtime: kabari HP/tab lain milik YL yang sama bahwa ada data baru (push & perintah sesi).
      if (out.status === 200 && isObj(req.body) && typeof req.body.yl === 'string') {
        const y = req.body.yl.trim();
        if (name === 'push' || name === 'sesi') bkNotifyYl(y, name); // HP/tab lain milik YL yang sama
        if (name === 'push') { bkNotifyYl('admin:' + y, 'push'); bkNotifyCoalesced('admin:*', 'push', 1500); } // layar admin
        if (name === 'jejak') bkNotifyCoalesced('admin:*', 'jejak', 2000); // peta/status sesi kerja admin
      }
    } catch (e) {
      if (e && e.code === 'DB_NOT_READY') return res.status(503).json({ ok: false, code: 'not_ready' });
      console.error('[bk]', name, e && e.message);
      res.status(500).json({ ok: false, code: 'server_error' });
    }
  };
  router.post('/pull', route('pull'));
  router.post('/push', route('push'));
  router.post('/bootstrap', route('bootstrap'));
  router.post('/sesi', route('sesi'));
  router.post('/jejak', route('jejak'));
  router.post('/foto', route('foto'));
  // Sinyal realtime (SSE lewat POST supaya token tidak muncul di URL). Hanya mengirim sinyal, bukan data.
  router.post('/stream', async (req, res) => {
    if (!service) return res.status(503).json({ ok: false, code: 'not_configured' });
    if (guard.blocked(req)) return res.status(429).json({ ok: false, code: 'too_many_requests' });
    const b = isObj(req.body) ? req.body : {};
    try {
      const a = await service.auth(b.yl, b.token, b.sessionToken);
      if (a.err) { if (a.err.status === 401) guard.fail(req); return res.status(a.err.status).json(a.err.body); }
      guard.ok(req);
      bkOpenStream(req, res, b.yl);
    } catch (e) {
      if (e && e.code === 'DB_NOT_READY') return res.status(503).json({ ok: false, code: 'not_ready' });
      console.error('[bk] stream', e && e.message);
      if (!res.headersSent) res.status(500).json({ ok: false, code: 'server_error' });
    }
  });
  // eslint-disable-next-line no-unused-vars
  router.use((err, _req, res, _next) => {
    const big = err && err.type === 'entity.too.large';
    res.status(big ? 413 : 400).json({ ok: false, code: big ? 'too_large' : 'bad_json' });
  });
  app.use('/api/bk', router);
  return { configured: !!service };
}
