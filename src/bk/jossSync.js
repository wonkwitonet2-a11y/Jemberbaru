// jossSync.js — Sinkron Buku Kunjung (BK) <-> Joss.
// Saat tertanam di Joss (mode YL), koneksi otomatis terhubung ke origin Joss menggunakan sessionToken / token.
// Urutan sinkron: (bootstrap bila HP baru) -> pull (koreksi Joss, jadwal seragam, data master) -> terapkan -> push.

export const JKEY = "bk-yakult-v3-joss";
export const jKeyFor = (ylId) => (ylId ? `${JKEY}-${ylId}` : JKEY);
export const JDEF = {
  on: false,
  url: "",
  yl: "",
  token: "",
  sessionToken: "",
  rev: 0,
  srvRev: 0,
  appliedOp: 0,
  seragamV: 0,
  masterRev: 0,
  sesiTgl: "",
  sesiRev: 0,
  jadwalRev: 0,
  pkV: 0,
  motV: 0,
  kontesV: 0,
  konvensiV: 0,
  lastHash: "",
  lastSync: 0,
  lastErr: "",
};

export const loadJ = (key = JKEY) => {
  try {
    return { ...JDEF, ...JSON.parse(localStorage.getItem(key) || "{}") };
  } catch (e) {
    return { ...JDEF };
  }
};

export const hashStr = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h + ":" + s.length;
};
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// ---------------------------------------------------------------------------
// Sesi kerja (perintah Mulai/Berhenti dari admin Joss) dan antrean jejak GPS
// ---------------------------------------------------------------------------
export const localIso = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
};

/** Apakah data BK perlu disesuaikan dengan perintah admin? (murni, tanpa efek samping) */
export const needsSesi = (S, sesi, todayStr) => {
  if (!isObj(sesi) || sesi.tgl !== todayStr) return false;
  const cur = S && S.days && S.days[todayStr] && S.days[todayStr].session;
  if (sesi.status === "mulai") return !(cur && cur.on && (!sesi.start || cur.start === sesi.start));
  if (sesi.status === "berhenti") return !(cur && !cur.on && cur.end);
  return false;
};

/** Terapkan perintah admin ke salinan data BK (n). Hari dibuat bila belum ada. */
export const applySesi = (n, sesi, todayStr) => {
  if (!isObj(sesi) || sesi.tgl !== todayStr) return false;
  n.days = n.days || {};
  const d = (n.days[todayStr] = n.days[todayStr] || { sv: {}, session: { on: false, start: null, end: null }, tx: {}, ib: [], track: [], det: {} });
  const cur = d.session || { on: false, start: null, end: null };
  if (sesi.status === "mulai") d.session = { on: true, start: sesi.start || Date.now(), end: null };
  else if (sesi.status === "berhenti") d.session = { on: false, start: cur.start || sesi.start || null, end: sesi.end || Date.now() };
  else return false;
  return true;
};

// ---------------------------------------------------------------------------
// Jadwal kunjungan (diatur admin di Joss; BK hanya membaca)
// ---------------------------------------------------------------------------
const canonObj = (o) => JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]]));
const jadwalSig = (cfg, skip, add) => JSON.stringify([isObj(cfg) ? { ...cfg, days: Array.isArray(cfg.days) ? cfg.days : null } : null, canonObj(skip), canonObj(add)]);

/** Apakah jadwal di data BK berbeda dari jadwal Joss? (murni, tanpa efek samping) */
/** PK dari admin Joss: simpan di data BK (tidak ikut dikirim balik ke Joss). */
export const applyPk = (n, pk) => {
  if (!isObj(pk) || !Array.isArray(pk.items)) return false;
  n.pk = { v: Number(pk.v) || 0, items: pk.items };
  return true;
};

/** Data kontes milik YL ini dari Joss (aturan + penjualan/PB/botol). Disimpan di HP, tidak dikirim balik ke Joss. */
export const applyKontes = (n, k) => {
  if (!isObj(k) || typeof k.v !== "number") return false;
  n.kontes = k;
  return true;
};

/** Data konvensi milik YL ini dari Joss. Disimpan di HP, tidak dikirim balik ke Joss. */
export const applyKonvensi = (n, k) => {
  if (!isObj(k) || typeof k.v !== "number") return false;
  n.konvensi = k;
  return true;
};

/** Kalimat motivasi dari admin Joss: simpan di data BK (tersimpan di HP, tampil tanpa internet; tidak dikirim balik ke Joss). */
export const applyMot = (n, mot) => {
  if (!isObj(mot) || !Array.isArray(mot.items)) return false;
  n.mot = { v: Number(mot.v) || 0, on: !!mot.on, iv: Number(mot.iv) || 30, items: mot.items.filter((t) => typeof t === "string" && t) };
  return true;
};

export const needsJadwal = (S, jadwal) => {
  if (!isObj(jadwal) || !isObj(jadwal.cfg)) return false;
  return jadwalSig(S && S.bdCfg, S && S.bdSkip, S && S.bdAdd) !== jadwalSig(jadwal.cfg, jadwal.skip, jadwal.add);
};

/** Timpa jadwal di salinan data BK (n) dengan jadwal Joss. Idempoten. */
export const applyJadwal = (n, jadwal) => {
  if (!isObj(jadwal) || !isObj(jadwal.cfg)) return false;
  n.bdCfg = { ...jadwal.cfg };
  n.bdSkip = isObj(jadwal.skip) ? { ...jadwal.skip } : {};
  n.bdAdd = isObj(jadwal.add) ? { ...jadwal.add } : {};
  return true;
};

const JQ_MAX = 6000;
const jqKey = (yl) => "bk-jejak-q-" + yl;
const jqLoad = (yl) => {
  try {
    const a = JSON.parse(localStorage.getItem(jqKey(yl)) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) {
    return [];
  }
};
const jqSave = (yl, a) => {
  try {
    localStorage.setItem(jqKey(yl), JSON.stringify(a.slice(-JQ_MAX)));
  } catch (e) {
    /* penyimpanan penuh: titik lama dibuang saat berikutnya */
  }
};
const geoDist = (a, b) => {
  const R = 6371000, r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};
const lastEnq = {};

/** Masukkan titik GPS ke antrean kirim (disaring: minimal 15 m dan 8 dtk, atau 2 menit sekali sebagai tanda hidup). */
export const jejakEnqueue = (yl, lat, lng, acc, t = Date.now()) => {
  if (!yl || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const l = lastEnq[yl];
  if (l) {
    const dt = t - l.t;
    const moved = geoDist(l, { lat, lng });
    if (!((dt >= 8000 && moved >= 15) || dt >= 120000)) return false;
  }
  lastEnq[yl] = { t, lat, lng };
  const q = jqLoad(yl);
  q.push({ t, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, acc: acc == null ? null : Math.round(acc) });
  jqSave(yl, q);
  return true;
};
export const jejakPending = (yl) => jqLoad(yl).length;
const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

export const jossUrl = (u) => {
  let raw = String(u || "").trim();
  if (/^https?:\/\/(www\.)?google\.[^/]+\/url\?/i.test(raw)) {
    try {
      const sp = new URL(raw).searchParams;
      const target = sp.get("q") || sp.get("url") || "";
      if (target) raw = target.trim();
    } catch (e) {
      /* abaikan */
    }
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const origin = parsed.origin.replace(/\/+$/, "");
      return /^https:\/\/[^\s/]+/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?/.test(origin)
        ? origin
        : "";
    } catch (e) {
      /* fallback */
    }
  }
  const x = raw.replace(/\/+$/, "");
  return /^https:\/\/[^\s/]+/.test(x) || /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?/.test(x) ? x : "";
};

// Tanpa token pun boleh: server mengenali YL dari yl_id-nya (mode tanpa token)
const hasValidCreds = (c) => Boolean(c && c.yl);

const jossMsg = (st, b) =>
  st === 401
    ? "Sesi atau token belum valid (coba masuk ulang saat online)"
    : st === 503
      ? "Server Joss belum diatur untuk BK"
      : st === 429
        ? "Terlalu banyak percobaan, coba lagi nanti"
        : st === 413
          ? "Data BK terlalu besar untuk dikirim"
          : "Gagal terhubung (" + ((b && b.code) || st) + ")";

const NOCREDS_MSG = "Sesi belum tersimpan di HP ini (keluar lalu masuk lagi saat online)";
const jerr = (r) => {
  const e = new Error(jossMsg(r.status, r.body));
  e.status = r.status;
  return e;
};

/** Apakah data BK di HP ini sudah berisi data nyata (pelanggan, hari/transaksi, PDM, rencana, atau TB)? */
export const hasLocalBkData = (S) => {
  if (!S || typeof S !== "object") return false;
  if (Array.isArray(S.customers) && S.customers.length > 0) return true;
  if (isObj(S.pdms) && Object.keys(S.pdms).length > 0) return true;
  if (isObj(S.bd) && Object.keys(S.bd).length > 0) return true;
  if (isObj(S.bdset) && Object.keys(S.bdset).length > 0) return true;
  if (Array.isArray(S.tb) && S.tb.length > 0) return true;
  if (isObj(S.days)) {
    for (const d of Object.values(S.days)) {
      if (!isObj(d)) continue;
      if (isObj(d.sv) && Object.keys(d.sv).length > 0) return true;
      if (isObj(d.tx) && Object.keys(d.tx).length > 0) return true;
      if (Array.isArray(d.ib) && d.ib.length > 0) return true;
      if (isObj(d.jm) && Object.keys(d.jm).length > 0) return true;
    }
  }
  if (S.owner && S.owner !== "akun-1") return true;
  return false;
};

/** Apakah data BK di HP ini berbeda dari yang terakhir diterima Joss? (true = ada data yang belum masuk Cloud) */
export const jossDirty = (S, c) => {
  if (!S || !c) return false;
  if (Number(c.rev || 0) === 0 && !hasLocalBkData(S)) return false;
  try {
    const h = hashStr(JSON.stringify(syncState(S)));
    return !(h === c.lastHash && c.rev > 0);
  } catch (e) {
    return false;
  }
};

export async function jossCall(cfg, path, body) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20000);
  try {
    const base =
      jossUrl(cfg.url) ||
      (typeof window !== "undefined" ? window.location.origin : "") ||
      String(cfg.url || "").replace(/\/+$/, "");
    const authPayload =
      cfg.sessionToken && String(cfg.sessionToken).length >= 16
        ? { yl: cfg.yl, sessionToken: cfg.sessionToken }
        : { yl: cfg.yl, token: cfg.token };
    const r = await fetch(base + "/api/bk/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...authPayload, ...body }),
      signal: ac.signal,
    });
    let j = null;
    try {
      j = await r.json();
    } catch (e) {
      /* bukan JSON */
    }
    return { status: r.status, body: j || { ok: false, code: "bad_response" } };
  } finally {
    clearTimeout(t);
  }
}

/** Salinan data BK yang dikirim: tanpa jejak GPS, foto, flag migrasi lokal, dan data yang berasal dari Joss. */
export const syncState = (S) => {
  const n = { ...S, days: {} };
  Object.keys(S.days || {}).forEach((d) => {
    const D = { ...S.days[d] };
    delete D.track;
    n.days[d] = D;
  });
  delete n.bio;
  delete n.master;
  delete n.seragam;
  delete n.pk;
  delete n.mot;
  delete n.kontes;
  delete n.konvensi;
  delete n.retV1;
  delete n.radV2;
  delete n.capV1;
  delete n.noDummyV1;
  delete n.noInstIbV1;
  return n;
};

// ---------------------------------------------------------------------------
// Gabung data saat dua HP mengubah akun YL yang sama: DATA INPUT TERAKHIR MENANG
// ---------------------------------------------------------------------------
const SESI_NAMA = ["Pagi", "Sore"];
const dayHasSesi = (D, se) =>
  Boolean(
    (D.sv && D.sv[se]) ||
      Object.keys(D.tx || {}).some((k) => k.startsWith(se + "|")) ||
      Object.keys(D.jm || {}).some((k) => k.startsWith(se + "|")) ||
      (D.ib || []).some((x) => x && x.sesi === se)
  );
const dayAt = (D, se) => Number((D.sv && D.sv[se] && D.sv[se].at) || 0);
const takeSesi = (dst, src, se) => {
  // buang isi sesi di dst, lalu salin isi sesi dari src
  if (dst.sv) delete dst.sv[se];
  Object.keys(dst.tx || {}).forEach((k) => k.startsWith(se + "|") && delete dst.tx[k]);
  Object.keys(dst.jm || {}).forEach((k) => k.startsWith(se + "|") && delete dst.jm[k]);
  dst.ib = (dst.ib || []).filter((x) => !(x && x.sesi === se));
  if (src.sv && src.sv[se]) (dst.sv = dst.sv || {})[se] = JSON.parse(JSON.stringify(src.sv[se]));
  Object.keys(src.tx || {}).forEach((k) => k.startsWith(se + "|") && ((dst.tx = dst.tx || {})[k] = JSON.parse(JSON.stringify(src.tx[k]))));
  Object.keys(src.jm || {}).forEach((k) => k.startsWith(se + "|") && ((dst.jm = dst.jm || {})[k] = JSON.parse(JSON.stringify(src.jm[k]))));
  (src.ib || []).forEach((x) => x && x.sesi === se && dst.ib.push(JSON.parse(JSON.stringify(x))));
};

/** Gabungkan data Cloud (cloud) dengan data HP ini (local). Per hari + per sesi (Pagi/Sore): yang waktu simpannya (sv[sesi].at) paling baru menang; seri -> HP ini. Pelanggan digabung per id (HP ini menang). Bidang lain milik HP ini. */
export const mergeBkState = (cloud, local) => {
  const out = JSON.parse(JSON.stringify(local || {}));
  const cl = isObj(cloud) ? cloud : {};
  // pelanggan: gabung per id
  const ids = new Set((out.customers || []).map((c) => c && c.id));
  out.customers = out.customers || [];
  (cl.customers || []).forEach((c) => {
    if (c && !ids.has(c.id)) out.customers.push(JSON.parse(JSON.stringify(c)));
  });
  // PDM: gabung per kunci (HP ini menang)
  out.pdms = { ...(isObj(cl.pdms) ? JSON.parse(JSON.stringify(cl.pdms)) : {}), ...(out.pdms || {}) };
  // hari
  out.days = out.days || {};
  Object.keys(cl.days || {}).forEach((d) => {
    const C = cl.days[d];
    if (!isObj(C)) return;
    const L = out.days[d];
    if (!isObj(L)) {
      out.days[d] = JSON.parse(JSON.stringify(C));
      return;
    }
    SESI_NAMA.forEach((se) => {
      if (!dayHasSesi(C, se)) return;
      if (!dayHasSesi(L, se) || dayAt(C, se) > dayAt(L, se)) takeSesi(L, C, se);
    });
    // bidang hari lain: lengkapi yang belum ada di HP ini
    Object.keys(C).forEach((k) => {
      if (!(k in L)) L[k] = JSON.parse(JSON.stringify(C[k]));
    });
  });
  return out;
};

/** Terapkan koreksi dari Joss ke data BK (n = salinan data yang boleh diubah). Mengembalikan catatan riwayat. */
export const applyOps = (n, ops) =>
  ops.map((o) => {
    const day = n.days && n.days[o.tgl];
    const v = ((day || {}).sv || {})[o.sesi];
    const draftKey = o.sesi + "|" + o.cust_id;
    const draftTx = day && isObj(day.tx) ? day.tx : null;
    const hasCustomer = Array.isArray(n.customers) && n.customers.some((c) => c && c.id === o.cust_id && !c.inst);
    if (v && isObj(v.data) && !isObj(v.data.tx)) v.data.tx = {};
    const svTx = v && isObj(v.data) ? v.data.tx : null;

    let target = null;
    if (svTx && o.cust_id) {
      if (isObj(svTx[o.cust_id])) target = svTx[o.cust_id];
      else if ((draftTx && isObj(draftTx[draftKey])) || hasCustomer) {
        svTx[o.cust_id] = {
          OM: 0,
          OS: 0,
          YO: 0,
          YT: 0,
          st: "",
          ...(draftTx && isObj(draftTx[draftKey]) ? draftTx[draftKey] : {}),
        };
        target = svTx[o.cust_id];
      }
    } else if (draftTx && o.cust_id && (isObj(draftTx[draftKey]) || (day && hasCustomer))) {
      if (!isObj(draftTx[draftKey])) draftTx[draftKey] = { OM: 0, OS: 0, YO: 0, YT: 0, st: "" };
      target = draftTx[draftKey];
    }

    let skip = "";
    if (!target || !o.cust_id) skip = "data BK tanggal itu belum ada";
    else if (/^tx\.(OM|OS|YO|YT)$/.test(o.field)) {
      const x = Number(o.value);
      if (Number.isFinite(x) && x >= 0) {
        const k = o.field.slice(3);
        target[k] = Math.round(x);
        if (target[k] > 0) target.st = "";
        if (draftTx && isObj(draftTx[draftKey]) && draftTx[draftKey] !== target) {
          draftTx[draftKey][k] = target[k];
          if (target[k] > 0) draftTx[draftKey].st = "";
        }
      } else skip = "nilai tidak valid";
    } else if (o.field === "st") {
      const stVal = o.value == null ? "" : String(o.value);
      if (!["", "X", "-", "N"].includes(stVal)) {
        skip = "status st tidak valid";
      } else {
        target.st = stVal;
        if (stVal) {
          target.OM = 0;
          target.OS = 0;
          target.YO = 0;
          target.YT = 0;
        }
        if (draftTx && isObj(draftTx[draftKey]) && draftTx[draftKey] !== target) {
          draftTx[draftKey].st = stVal;
          if (stVal) {
            draftTx[draftKey].OM = 0;
            draftTx[draftKey].OS = 0;
            draftTx[draftKey].YO = 0;
            draftTx[draftKey].YT = 0;
          }
        }
      }
    } else skip = "jenis koreksi belum didukung";

    if (skip) {
      n._skippedOps = [...(Array.isArray(n._skippedOps) ? n._skippedOps : []), o.id].slice(-200);
    }
    return {
      id: o.id,
      tgl: o.tgl,
      sesi: o.sesi,
      cust: o.cust_id,
      field: o.field,
      old: o.old_value,
      val: o.value,
      oleh: o.oleh || "admin",
      skip,
      at: Date.now(),
    };
  });

export function applyMasterToBkState(n, masterWrap) {
  n.master = { rev: masterWrap.rev, data: masterWrap.data };
  const md = masterWrap.data;
  if (!isObj(md)) return;

  // Sinkronkan profil YL dari Joss bila masih default/kosong atau milik YL yang sama
  const mp = md.profil;
  if (isObj(mp)) {
    const curKp = isObj(n.kp) ? { ...n.kp } : {};
    const defNama = "ENDANG SETIOWATI";
    const defKode = "Y21000083";
    const sameYl = !curKp.kode || curKp.kode === defKode || curKp.kode === mp.kode_yl || curKp.kode === mp.yl_id;
    if (mp.nama && (!curKp.nama || curKp.nama === defNama || sameYl)) curKp.nama = mp.nama;
    if ((mp.kode_yl || mp.yl_id) && (!curKp.kode || curKp.kode === defKode || sameYl)) curKp.kode = mp.kode_yl || mp.yl_id;
    if (mp.area && (!curKp.area || String(curKp.area).startsWith("A0007417") || sameYl)) curKp.area = mp.area;
    if (mp.tku && (!curKp.tku || String(curKp.tku).startsWith("YL0171") || sameYl)) curKp.tku = mp.tku;
    if (mp.tanggal_masuk && (!curKp.delivery || curKp.delivery === "2021-01-25")) curKp.delivery = mp.tanggal_masuk;
    n.kp = curKp;
  }

  // Aturan kompensasi (pengali, potongan, laba harian) diatur admin di Joss; BK hanya membaca
  const mk = md.komp;
  if (isObj(mk) && Array.isArray(mk.tiers) && mk.tiers.length) {
    n.komp = {
      tiers: mk.tiers.map((t) => [Number(t[0]) || 0, Number(t[1]) || 0]),
      pajak: String(mk.pajak ?? 0),
      jkk: Number(mk.jkk) || 0,
      jht: Number(mk.jht) || 0,
      jhtOn: mk.jhtOn !== false,
      laba: isObj(mk.laba) ? { ...mk.laba } : undefined,
      ...(Array.isArray(mk.setoran) && mk.setoran.length
        ? {
            setoran: mk.setoran.map((p) => ({
              mulai: String(p?.mulai || "2000-01-01"),
              harga: {
                YO: Number(p?.harga?.YO) || 0,
                OM: Number(p?.harga?.OM) || 0,
                OS: Number(p?.harga?.OS) || 0,
                YT: Number(p?.harga?.YT) || 0,
              },
            })),
          }
        : {}),
    };
  }

  // Simpan juga ke bdset bulan bersangkutan agar mode offline tetap punya angka pembanding dari Joss
  if (typeof md.bulan === "string" && /^\d{4}-\d{2}$/.test(md.bulan)) {
    n.activeYm = md.bulan;
    if (isObj(md.target)) {
      n.bdset = isObj(n.bdset) ? n.bdset : {};
      const prev = isObj(n.bdset[md.bulan]) ? { ...n.bdset[md.bulan] } : {};
      if (Number(md.target.target) > 0) prev.tgt = Number(md.target.target);
      if (Number(md.target.bln_lalu) > 0) prev.lm = Number(md.target.bln_lalu);
      if (Number(md.target.thn_lalu) > 0) prev.ly = Number(md.target.thn_lalu);
      n.bdset[md.bulan] = prev;
    }
  }
}

export function createJossSync({ getJ, patchJ, getS, updS, replaceS, rekapRows, onAuthFail, schedule = (f, ms) => setTimeout(f, ms) }) {
  let busy = false;
  let lastCheckAt = 0;
  // Token sesi ditolak server (401): minta aplikasi memperbarui sesi secara diam-diam (bila bisa).
  const notifyAuth = () => {
    try {
      if (typeof onAuthFail === "function") onAuthFail();
    } catch (e) {
      /* abaikan */
    }
  };

  async function bootstrap(opts = {}) {
    const forceReplace = Boolean(opts && opts.forceReplace);
    const c = getJ();
    if (!c.on || !c.url || !c.yl || !hasValidCreds(c) || busy) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    busy = true;
    try {
      const r = await jossCall(c, "bootstrap", {});
      if (r.status !== 200 || !r.body.ok) {
        patchJ({ lastErr: jossMsg(r.status, r.body) });
        if (r.status === 401) notifyAuth();
        return false;
      }
      const b = r.body;
      const ops = Array.isArray(b.ops) ? b.ops : [];
      if (b.state && isObj(b.state) && typeof replaceS === "function") {
        const loc = getS();
        const localHas = hasLocalBkData(loc);
        // Cadangkan data lokal HP ini sebelum diganti/digabung data Cloud (bisa dipulihkan bila perlu)
        try {
          if (localHas) {
            localStorage.setItem("bk-backup-sebelum-cloud-" + c.yl, JSON.stringify({ t: Date.now(), state: syncState(loc) }));
          }
        } catch (e) {
          /* penyimpanan penuh: lewati cadangan */
        }
        const shouldMerge = !forceReplace && Number(c.rev || 0) === 0 && localHas;
        const nextState = shouldMerge ? mergeBkState(b.state, loc) : JSON.parse(JSON.stringify(b.state));
        if (ops.length) nextState.koreksiLog = [...(nextState.koreksiLog || []), ...applyOps(nextState, ops)].slice(-200);
        if (b.seragam && isObj(b.seragam.items)) nextState.seragam = { v: b.seragam.v, items: b.seragam.items, src: "joss" };
        if (b.master && isObj(b.master.data)) applyMasterToBkState(nextState, b.master);
        applyJadwal(nextState, b.jadwal);
        applyPk(nextState, b.pk);
        applyMot(nextState, b.mot);
        applyKontes(nextState, b.kontes);
        applyKonvensi(nextState, b.konvensi);
        replaceS(nextState);
        // Jika hasil penggabungan mengandung data lokal yang belum masuk Cloud, pakai hash Cloud sebagai dasar agar sync berikutnya langsung mendorong gabungan ke Cloud.
        const h = shouldMerge ? hashStr(JSON.stringify(syncState(b.state))) : hashStr(JSON.stringify(syncState(nextState)));
        patchJ({
          rev: Number(b.rev) || 0,
          srvRev: Number(b.rev) || 0,
          appliedOp: ops.reduce((m, o) => Math.max(m, o.id), Number(b.applied_op) || 0),
          seragamV: b.seragam ? Number(b.seragam.v) || 0 : c.seragamV,
          masterRev: b.master ? Number(b.master.rev) || 0 : c.masterRev,
          jadwalRev: isObj(b.jadwal) ? Number(b.jadwal.rev) || 0 : c.jadwalRev,
          pkV: isObj(b.pk) ? Number(b.pk.v) || 0 : c.pkV,
          motV: isObj(b.mot) ? Number(b.mot.v) || 0 : c.motV,
          kontesV: isObj(b.kontes) ? Number(b.kontes.v) || 0 : c.kontesV,
          konvensiV: isObj(b.konvensi) ? Number(b.konvensi.v) || 0 : c.konvensiV,
          lastHash: h,
          lastSync: Date.now(),
          lastErr: "",
        });
      } else {
        updS((n) => {
          if (ops.length) n.koreksiLog = [...(n.koreksiLog || []), ...applyOps(n, ops)].slice(-200);
          if (b.seragam && isObj(b.seragam.items)) n.seragam = { v: b.seragam.v, items: b.seragam.items, src: "joss" };
          if (b.master && isObj(b.master.data)) applyMasterToBkState(n, b.master);
          applyJadwal(n, b.jadwal);
          applyPk(n, b.pk);
          applyMot(n, b.mot);
          applyKontes(n, b.kontes);
          applyKonvensi(n, b.konvensi);
        });
        patchJ({
          rev: Number(b.rev) || 0,
          srvRev: Number(b.rev) || 0,
          appliedOp: ops.reduce((m, o) => Math.max(m, o.id), Number(b.applied_op) || 0),
          seragamV: b.seragam ? Number(b.seragam.v) || 0 : c.seragamV,
          masterRev: b.master ? Number(b.master.rev) || 0 : c.masterRev,
          jadwalRev: isObj(b.jadwal) ? Number(b.jadwal.rev) || 0 : c.jadwalRev,
          pkV: isObj(b.pk) ? Number(b.pk.v) || 0 : c.pkV,
          motV: isObj(b.mot) ? Number(b.mot.v) || 0 : c.motV,
          kontesV: isObj(b.kontes) ? Number(b.kontes.v) || 0 : c.kontesV,
          konvensiV: isObj(b.konvensi) ? Number(b.konvensi.v) || 0 : c.konvensiV,
          lastHash: Number(b.rev || 0) === 0 ? "" : c.lastHash,
          lastSync: Date.now(),
          lastErr: "",
        });
      }
      handleSesi(b.sesi);
      return true;
    } catch (e) {
      patchJ({ lastErr: (e && e.message) || "Gagal memuat data awal dari Joss" });
      return false;
    } finally {
      busy = false;
    }
  }

  async function pull() {
    const c = getJ();
    const curS = getS();
    const hasJossSg = !!(curS && curS.seragam && curS.seragam.src === "joss");
    const r = await jossCall(c, "pull", { since_op: c.appliedOp, seragam_v: hasJossSg ? c.seragamV : 0, pk_v: curS && curS.pk ? c.pkV || 0 : 0, mot_v: curS && curS.mot ? c.motV || 0 : 0, kontes_v: curS && curS.kontes ? c.kontesV || 0 : 0, konvensi_v: curS && curS.konvensi ? c.konvensiV || 0 : 0, master_rev: curS && curS.master && curS.master.data ? c.masterRev || 0 : 0 });
    if (r.status !== 200 || !r.body.ok) throw jerr(r);
    const b = r.body;
    const ops = Array.isArray(b.ops) ? b.ops : [];
    const newMaster = !!(b.master && (b.master.rev !== c.masterRev || !curS || !curS.master || !curS.master.data));
    const newSeragam = !!(b.seragam && isObj(b.seragam.items));
    const newPk = !!(b.pk && Array.isArray(b.pk.items));
    const newMot = !!(b.mot && Array.isArray(b.mot.items));
    const newKontes = isObj(b.kontes) && typeof b.kontes.v === "number";
    const newKonvensi = isObj(b.konvensi) && typeof b.konvensi.v === "number";
    handleSesi(b.sesi);
    handleJadwal(b.jadwal);
    if (ops.length || newSeragam || newMaster || newPk || newMot || newKontes || newKonvensi) {
      updS((n) => {
        if (ops.length) n.koreksiLog = [...(n.koreksiLog || []), ...applyOps(n, ops)].slice(-200);
        if (newSeragam) n.seragam = { v: b.seragam.v, items: b.seragam.items, src: "joss" };
        if (newMaster) applyMasterToBkState(n, b.master);
        if (newPk) applyPk(n, b.pk);
        if (newMot) applyMot(n, b.mot);
        if (newKontes) applyKontes(n, b.kontes);
        if (newKonvensi) applyKonvensi(n, b.konvensi);
      });
    }
    patchJ({
      appliedOp: ops.reduce((m, o) => Math.max(m, o.id), c.appliedOp),
      seragamV: newSeragam ? b.seragam.v : c.seragamV,
      masterRev: newMaster ? b.master.rev : c.masterRev,
      pkV: newPk ? Number(b.pk.v) || 0 : c.pkV,
      motV: newMot ? Number(b.mot.v) || 0 : c.motV,
      kontesV: newKontes ? Number(b.kontes.v) || 0 : c.kontesV,
      konvensiV: newKonvensi ? Number(b.konvensi.v) || 0 : c.konvensiV,
      srvRev: Number(b.rev) || 0,
    });
    return { changed: ops.length > 0 || newSeragam || newMaster || newPk || newMot || newKontes || newKonvensi, more: !!b.more_ops };
  }

  /** Terapkan jadwal kunjungan dari Joss bila berbeda dengan data BK, lalu ingat revisinya. */
  function handleJadwal(jadwal) {
    if (!isObj(jadwal) || !isObj(jadwal.cfg)) return;
    if (needsJadwal(getS(), jadwal)) updS((n) => void applyJadwal(n, jadwal));
    const c = getJ();
    if (c.jadwalRev !== Number(jadwal.rev)) patchJ({ jadwalRev: Number(jadwal.rev) || 0 });
  }

  /** Jalankan perintah Mulai/Berhenti dari admin bila data BK belum sesuai, lalu ingat revisinya (untuk konfirmasi ke Joss). */
  function handleSesi(sesi) {
    if (!isObj(sesi)) return;
    const today = localIso();
    if (sesi.tgl !== today) return;
    const curJ = getJ();
    if (curJ.sesiTgl === sesi.tgl && Number(curJ.sesiRev || 0) > 0 && Number(sesi.rev || 0) < Number(curJ.sesiRev || 0)) {
      return;
    }
    if (needsSesi(getS(), sesi, today)) updS((n) => void applySesi(n, sesi, today));
    const c = getJ();
    if (c.sesiTgl !== sesi.tgl || c.sesiRev !== Number(sesi.rev)) patchJ({ sesiTgl: sesi.tgl, sesiRev: Number(sesi.rev) || 0 });
  }

  let polling = false;
  /** Tanya perintah sesi saja (ringan). Dipanggil berkala oleh BK. */
  async function sesiPoll() {
    const c = getJ();
    if (polling || !c.on || !c.url || !c.yl || !hasValidCreds(c)) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    polling = true;
    try {
      const r = await jossCall(c, "sesi", { sesi_tgl: c.sesiTgl, sesi_rev: c.sesiRev });
      if (r.status !== 200 || !r.body.ok) return false;
      handleSesi(r.body.sesi);
      handleJadwal(r.body.jadwal);
      return true;
    } catch (e) {
      return false;
    } finally {
      polling = false;
    }
  }

  let flushing = false;
  /** Kirim antrean titik jejak (maks 5 kelompok per panggilan). Titik baru dihapus dari antrean hanya setelah Joss menerima. */
  async function flushJejak() {
    const c = getJ();
    if (flushing || !c.on || !c.url || !c.yl || !hasValidCreds(c)) return 0;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
    flushing = true;
    let sent = 0;
    try {
      for (let i = 0; i < 5; i++) {
        const q = jqLoad(c.yl);
        if (!q.length) break;
        const batch = q.slice(0, 200);
        const r = await jossCall(c, "jejak", { points: batch, sesi_tgl: c.sesiTgl, sesi_rev: c.sesiRev });
        if (r.status !== 200 || !r.body.ok) break;
        const gone = new Set(batch.map((p) => p.t));
        jqSave(c.yl, jqLoad(c.yl).filter((p) => !gone.has(p.t)));
        sent += batch.length;
        handleSesi(r.body.sesi);
        if (batch.length < 200) break;
      }
    } catch (e) {
      /* offline atau server sibuk: antrean tetap utuh */
    } finally {
      flushing = false;
    }
    return sent;
  }

  async function sync(manual) {
    const c0 = getJ();
    if (!c0.on || !c0.url || !c0.yl || busy) return;
    if (!hasValidCreds(c0)) {
      if (c0.lastErr !== NOCREDS_MSG) patchJ({ lastErr: NOCREDS_MSG });
      notifyAuth();
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (manual) patchJ({ lastErr: "Tidak ada sinyal internet" });
      return;
    }
    busy = true;
    let loadAfter = false;
    try {
      for (let round = 0; round < 3; round++) {
        const p = await pull();
        if (p.more) {
          schedule(() => sync(false), 150);
          return;
        }
        if (p.changed) await waitMs(60);
        const c = getJ();
        const S = getS();
        // HP ini belum pernah sinkron, tapi Cloud sudah punya data (dari HP lain)
        if (c.rev === 0 && c.srvRev > 0) {
          if (!hasLocalBkData(S)) {
            loadAfter = true;
            break; // HP masih kosong -> ambil data Cloud bersih lewat bootstrap()
          }
          // HP ini sudah punya data lokal (mis. impor YLM sebelum sinkron pertama): gabungkan dengan Cloud lalu dorong ke Cloud
          const bs = await jossCall(c, "bootstrap", {});
          if (bs.status === 200 && bs.body.ok && isObj(bs.body.state)) {
            const merged = mergeBkState(bs.body.state, getS());
            if (typeof replaceS === "function") replaceS(merged);
            else updS((n) => void Object.assign(n, merged));
            const nr = Number(bs.body.rev) || c.srvRev;
            patchJ({ rev: nr, srvRev: nr });
            continue;
          }
          patchJ({ lastErr: "Gagal menggabungkan data lokal dengan Cloud, akan dicoba lagi" });
          return;
        }
        // Jangan pernah mendorong status kosong awal ke Cloud (bisa membuat rev=1 kosong yang menimpa HP lain)
        if (c.rev === 0 && !hasLocalBkData(S)) {
          patchJ({ lastSync: Date.now(), lastErr: "" });
          return;
        }
        const st = syncState(S);
        const js = JSON.stringify(st);
        const h = hashStr(js);
        // Tidak ada perubahan lokal, tapi Cloud lebih baru (YL input di HP lain): otomatis ambil data Cloud
        if (h === c.lastHash && c.rev > 0 && c.srvRev > c.rev) {
          loadAfter = true;
          break;
        }
        if (h === c.lastHash && c.rev > 0) {
          patchJ({ lastSync: Date.now(), lastErr: "" });
          return;
        }
        if (js.length > 2800000) {
          patchJ({ lastErr: "Data BK terlalu besar untuk dikirim" });
          return;
        }
        const r = await jossCall(c, "push", {
          base_rev: c.rev,
          applied_through: c.appliedOp,
          state: st,
          rekap: rekapRows(S),
        });
        if (r.status === 200 && r.body.ok) {
          patchJ({ rev: r.body.rev, srvRev: r.body.rev, lastHash: h, lastSync: Date.now(), lastErr: "" });
          return;
        }
        if (r.status === 409 && r.body.code === "need_pull") continue;
        if (r.status === 409 && r.body.code === "stale") {
          const sr = Number(r.body.rev) || 0;
          // HP lain sudah mengirim lebih dulu: JANGAN menimpa. Ambil data Cloud, gabungkan (input terakhir menang), lalu kirim hasil gabungan.
          const bs = await jossCall(c, "bootstrap", {});
          if (bs.status === 200 && bs.body.ok && isObj(bs.body.state)) {
            const merged = mergeBkState(bs.body.state, getS());
            if (typeof replaceS === "function") replaceS(merged);
            else updS((n) => void Object.assign(n, merged));
            const nr = Number(bs.body.rev) || sr;
            patchJ({ rev: nr, srvRev: nr });
            continue;
          }
          patchJ({ srvRev: sr, lastErr: "Gagal menggabungkan data dengan Cloud, akan dicoba lagi" });
          return;
        }
        throw jerr(r);
      }
      if (!loadAfter) patchJ({ lastErr: "Sinkron belum selesai, coba lagi" });
    } catch (e) {
      if (e && e.status === 401) notifyAuth();
      patchJ({
        lastErr:
          e && e.name === "AbortError"
            ? "Waktu habis, coba lagi"
            : e && e.name === "TypeError"
              ? "Tidak bisa menjangkau Joss (cek alamat dan sinyal)"
              : (e && e.message) || "Gagal terhubung",
      });
    } finally {
      busy = false;
    }
    if (loadAfter) await bootstrap();
  }

  /** Cek ringan: apakah Cloud punya data lebih baru dari HP ini (mis. YL input di HP lain)? Kalau ya dan tidak ada perubahan lokal, ambil. */
  async function checkCloud() {
    const c0 = getJ();
    if (!c0.on || !c0.url || !c0.yl || busy || !hasValidCreds(c0)) return;
    lastCheckAt = Date.now();
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    busy = true;
    let load = false;
    let mergeSync = false;
    try {
      const preS = getS();
      const preHash = preS ? hashStr(JSON.stringify(syncState(preS))) : "";
      const hadNoLocalChanges =
        !preS ||
        (Number(c0.rev || 0) === 0 && !hasLocalBkData(preS)) ||
        (Number(c0.rev || 0) > 0 && preHash === c0.lastHash);
      await pull();
      const c = getJ();
      if (c.srvRev > c.rev) {
        if (hadNoLocalChanges) load = true;
        else mergeSync = true;
      }
    } catch (e) {
      if (e && e.status === 401) notifyAuth();
    } finally {
      busy = false;
    }
    if (load) await bootstrap();
    else if (mergeSync) await sync(false);
  }
  // ---- Realtime: sambung ke sinyal server (SSE). Server hanya bilang "ada perubahan"; data tetap ditarik lewat pull().
  // Bila sinyal putus / tertahan proxy, streamOn() = false dan aplikasi memakai polling lambat sebagai cadangan.
  const rt = { on: false, stop: true, ctl: null, fails: 0, kickT: null };
  const kick = (tries = 0) => {
    clearTimeout(rt.kickT);
    rt.kickT = setTimeout(() => {
      if (rt.stop) return;
      if (busy) { if (tries < 12) kick(tries + 1); return; }
      checkCloud();
    }, tries ? 600 : 250);
  };
  async function streamLoop() {
    while (!rt.stop) {
      const c = getJ();
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      const hidden = typeof document !== "undefined" && document.hidden;
      if (!c.on || !c.yl || offline || hidden) { rt.on = false; await waitMs(2000); continue; }
      const ac = new AbortController();
      rt.ctl = ac;
      let beat = Date.now();
      let bye = false;
      const wd = setInterval(() => { if (Date.now() - beat > 50000) ac.abort(); }, 10000);
      try {
        const base =
          jossUrl(c.url) ||
          (typeof window !== "undefined" ? window.location.origin : "") ||
          String(c.url || "").replace(/\/+$/, "");
        const authPayload =
          c.sessionToken && String(c.sessionToken).length >= 16
            ? { yl: c.yl, sessionToken: c.sessionToken }
            : { yl: c.yl, token: c.token };
        const r = await fetch(base + "/api/bk/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(authPayload),
          signal: ac.signal,
        });
        if (r.status === 401) notifyAuth();
        if (!r.ok || !r.body || !r.body.getReader) throw new Error("stream " + r.status);
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          beat = Date.now();
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const blk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const m = /^event: *(.+)$/m.exec(blk);
            const name = m ? m[1].trim() : "";
            if (name === "hello") {
              rt.on = true;
              rt.fails = 0;
              if (Date.now() - lastCheckAt > 20000) kick(); // kejar perubahan selama sinyal sempat putus
            } else if (name === "change") kick();
            else if (name === "bye") bye = true;
          }
        }
      } catch (e) {
        /* putus / dibatalkan: coba lagi di bawah */
      } finally {
        clearInterval(wd);
        rt.on = false;
      }
      if (rt.stop) break;
      if (bye) { await waitMs(300); continue; }
      rt.fails++;
      await waitMs(Math.min(30000, 1000 * Math.pow(2, Math.min(rt.fails, 5))));
    }
  }
  const startStream = () => {
    if (!rt.stop) return;
    rt.stop = false;
    streamLoop();
  };
  const stopStream = () => {
    rt.stop = true;
    rt.on = false;
    clearTimeout(rt.kickT);
    try { if (rt.ctl) rt.ctl.abort(); } catch (e) { /* abaikan */ }
  };
  return { sync, bootstrap, checkCloud, sesiPoll, flushJejak, handleSesi, handleJadwal, startStream, stopStream, streamOn: () => rt.on, isBusy: () => busy };
}

export const prodDaySum = (o) => (o ? (+o.YO || 0) + (+o.OM || 0) + (+o.OS || 0) + (+o.YT || 0) : 0);

export const jossMasterOf = (S, ym, jossOn) => {
  const m = jossOn && S && S.master && S.master.data;
  if (!isObj(m)) return null;
  return !ym || m.bulan === ym ? m : null;
};

export const effKp = (S, defKp, jossOn) => {
  const kc = { ...(defKp || {}), ...((S && S.kp) || {}) };
  const mp = jossOn && S && S.master && S.master.data && S.master.data.profil;
  if (!isObj(mp)) return kc;
  const cur = (S && S.kp) || {};
  if (mp.nama && (!cur.nama || cur.nama === (defKp && defKp.nama))) kc.nama = mp.nama;
  if ((mp.kode_yl || mp.yl_id) && (!cur.kode || cur.kode === (defKp && defKp.kode))) kc.kode = mp.kode_yl || mp.yl_id;
  if (mp.area && (!cur.area || cur.area === (defKp && defKp.area))) kc.area = mp.area;
  if (mp.tku && (!cur.tku || cur.tku === (defKp && defKp.tku))) kc.tku = mp.tku;
  if (mp.tanggal_masuk && (!cur.delivery || cur.delivery === (defKp && defKp.delivery))) kc.delivery = mp.tanggal_masuk;
  return kc;
};
