import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createSesiService, memorySesiStore, supabaseSesiMethods, wibDate, isValidTgl } from "./bkSesi.js";
import { createJadwalService, memoryJadwalStore, supabaseJadwalMethods, jadwalFromState } from "./bkJadwal.js";
import { createPkService, jossPkMethods } from "./bkPk.js";
import { normalizeCompConfig } from "./src/lib/compensation.ts";
import { findFotoUrl, versionedUrl, isHttpUrl } from "./bkFoto.js";
import { pdmPlanOverride, nextScheduledVisitDate } from "./bkBreakdown.js";
import { bkNotifyYl, bkNotifyAll, bkOpenStream } from "./bkRealtime.js";

export const MEMORY_MODE_WARNING = "Mode memori: data hilang saat server restart";

const YL_ID_RE = /^[A-Za-z0-9_-]{2,40}$/;

function formatSupabaseUrl(rawUrl) {
  let url = String(rawUrl || "").trim();
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  return url;
}

function isValidHttpUrl(urlString) {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token), "utf8").digest("hex");
}

export function generateYlToken() {
  // 18 bytes -> 24 karakter base64url (acak kriptografis, >= 12 karakter)
  return crypto.randomBytes(18).toString("base64url");
}

export function constantTimePinEqual(inputPin, expectedPin) {
  const a = String(inputPin ?? "").trim();
  const b = String(expectedPin ?? "").trim();
  if (!a || !b) return false;
  const ha = crypto.createHash("sha256").update(a, "utf8").digest();
  const hb = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function getClientIp(req) {
  const xff = req.headers?.["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

export function createFailRateLimiter({ maxAttempts = 8, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  const buckets = new Map();

  function prune(ip, t) {
    const entry = buckets.get(ip);
    if (!entry) return null;
    if (t >= entry.resetAt) {
      buckets.delete(ip);
      return null;
    }
    return entry;
  }

  return {
    isBlocked(ip) {
      const t = now();
      const entry = prune(ip, t);
      return Boolean(entry && entry.count >= maxAttempts);
    },
    recordFailure(ip) {
      const t = now();
      let entry = prune(ip, t);
      if (!entry) {
        entry = { count: 0, resetAt: t + windowMs };
        buckets.set(ip, entry);
      }
      entry.count += 1;
      return entry.count;
    },
    reset(ip) {
      buckets.delete(ip);
    },
  };
}

function currentYearMonth() {
  return new Date().toISOString().slice(0, 7);
}

const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const ALLOWED_KOREKSI_FIELDS = new Set(["tx.OM", "tx.OS", "tx.YO", "tx.YT", "st"]);
const ALLOWED_ST_VALUES = new Set(["", "X", "-", "N"]);

function sanitizeText(val, maxLen = 100) {
  return String(val ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function isValidYlId(id) {
  return typeof id === "string" && YL_ID_RE.test(id.trim());
}

function isValidIsoDate(tgl) {
  if (typeof tgl !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(tgl)) return false;
  const [y, m, d] = tgl.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseKoreksiValue(field, rawValue) {
  if (field === "st") {
    if (typeof rawValue !== "string" || !ALLOWED_ST_VALUES.has(rawValue)) {
      return {
        ok: false,
        error: "Nilai status (st) hanya boleh 'X', '-', 'N', atau kosong ('').",
      };
    }
    return { ok: true, value: rawValue };
  }

  if (typeof rawValue === "boolean" || rawValue === null || rawValue === undefined || rawValue === "") {
    return { ok: false, error: `Nilai untuk ${field} wajib berupa bilangan bulat >= 0.` };
  }
  let num = NaN;
  if (typeof rawValue === "number") {
    if (!Number.isInteger(rawValue)) {
      return { ok: false, error: `Nilai untuk ${field} wajib berupa bilangan bulat >= 0.` };
    }
    num = rawValue;
  } else if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    if (!/^\d{1,7}$/.test(trimmed)) {
      return { ok: false, error: `Nilai untuk ${field} wajib berupa bilangan bulat >= 0.` };
    }
    num = Number(trimmed);
  } else {
    return { ok: false, error: `Nilai untuk ${field} wajib berupa bilangan bulat >= 0.` };
  }

  if (!Number.isSafeInteger(num) || num < 0 || num > 1_000_000) {
    return { ok: false, error: `Nilai untuk ${field} harus antara 0 sampai 1.000.000.` };
  }
  return { ok: true, value: num };
}

function sanitizeOldValue(field, rawOld, fallbackVal) {
  if (rawOld === undefined || rawOld === null) return fallbackVal;
  if (field === "st") {
    if (typeof rawOld === "string" && ALLOWED_ST_VALUES.has(rawOld)) return rawOld;
    return fallbackVal;
  }
  if (typeof rawOld === "number" && Number.isInteger(rawOld) && rawOld >= 0 && rawOld <= 1_000_000) {
    return rawOld;
  }
  if (typeof rawOld === "string" && /^\d{1,7}$/.test(rawOld.trim())) {
    return Number(rawOld.trim());
  }
  return fallbackVal;
}

function validateKoreksiTargetInState(stateRow, { tgl, sesi, cust_id, field }) {
  if (!stateRow || !stateRow.data || typeof stateRow.data !== "object") {
    return {
      ok: false,
      code: "state_missing",
      error: "Salinan data BK terakhir belum tersedia untuk YL ini.",
    };
  }
  const data = stateRow.data;
  const days = data.days && typeof data.days === "object" ? data.days : {};
  const day = days[tgl];
  if (!day || typeof day !== "object") {
    return {
      ok: false,
      code: "date_not_found",
      error: `Tanggal ${tgl} tidak ada di salinan BK terakhir.`,
    };
  }

  const svSlot = day.sv && typeof day.sv === "object" ? day.sv[sesi] : null;
  const hasSv = Boolean(svSlot && typeof svSlot === "object");
  const hasDraftSesi = Boolean(
    day.tx && typeof day.tx === "object" && Object.keys(day.tx).some((k) => k.startsWith(`${sesi}|`))
  );
  const hasIbSesi = Array.isArray(day.ib) && day.ib.some((b) => b && b.sesi === sesi);
  const hasJmSesi = Boolean(
    day.jm && typeof day.jm === "object" && Object.keys(day.jm).some((k) => k.startsWith(`${sesi}|`))
  );
  if (!hasSv && !hasDraftSesi && !hasIbSesi && !hasJmSesi) {
    return {
      ok: false,
      code: "sesi_not_found",
      error: `Sesi ${sesi} pada tanggal ${tgl} tidak ada di salinan BK terakhir.`,
    };
  }

  const svTx = svSlot?.data?.tx && typeof svSlot.data.tx === "object" ? svSlot.data.tx : {};
  const draftTx = day.tx && typeof day.tx === "object" ? day.tx : {};
  const draftKey = `${sesi}|${cust_id}`;
  const inSvTx = Object.prototype.hasOwnProperty.call(svTx, cust_id);
  const inDraftTx = Object.prototype.hasOwnProperty.call(draftTx, draftKey);
  const inSlotTx = inSvTx || inDraftTx;

  const customers = Array.isArray(data.customers) ? data.customers : [];
  const cust = customers.find((c) => c && c.id === cust_id && !c.inst);

  if (!inSlotTx && !cust) {
    return {
      ok: false,
      code: "customer_not_found",
      error: "Pelanggan tidak ditemukan di salinan BK terakhir.",
    };
  }

  if (!inSlotTx && cust && typeof cust.block === "string" && cust.block.trim()) {
    const [yy, mm, dd] = tgl.split("-").map(Number);
    const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
    const expectedBlock = `${HARI_ID[dow]} ${sesi}`;
    if (cust.block.trim() !== expectedBlock) {
      return {
        ok: false,
        code: "customer_not_in_session",
        error: `Pelanggan tidak terjadwal di ${expectedBlock} pada salinan BK terakhir.`,
      };
    }
  }

  const existingCell = (inSvTx ? svTx[cust_id] : null) || (inDraftTx ? draftTx[draftKey] : null) || {};
  const currentValue = field === "st" ? String(existingCell.st || "") : Number(existingCell[field.slice(3)] || 0);

  return { ok: true, currentValue };
}

function resolveKoreksiStatus(k, appliedOp, stateRow) {
  const idNum = Number(k.id);
  if (idNum > appliedOp) return "menunggu";
  if (k.dilewati === true || k.status === "dilewati") return "dilewati";
  const skippedOps = Array.isArray(stateRow?.skipped_ops)
    ? stateRow.skipped_ops
    : Array.isArray(stateRow?.data?._skippedOps)
      ? stateRow.data._skippedOps
      : [];
  if (skippedOps.some((x) => Number(x) === idNum)) return "dilewati";

  const day = stateRow?.data?.days?.[k.tgl];
  if (day && typeof day === "object") {
    const svSlot = day.sv?.[k.sesi];
    const svTx = svSlot?.data?.tx || {};
    const draftTx = day.tx || {};
    const inTx =
      Object.prototype.hasOwnProperty.call(svTx, k.cust_id) ||
      Object.prototype.hasOwnProperty.call(draftTx, `${k.sesi}|${k.cust_id}`);
    const customers = Array.isArray(stateRow?.data?.customers) ? stateRow.data.customers : [];
    const hasCust = customers.some((c) => c && c.id === k.cust_id && !c.inst);
    if (svSlot && !inTx && !hasCust) return "dilewati";
  }

  return "diterapkan";
}

const MAX_MASTER_BYTES = 64 * 1024;
const FORBIDDEN_MASTER_KEYS = new Set([
  "pin",
  "managerpin",
  "ylpins",
  "token",
  "token_hash",
  "nik",
  "tgllahir",
  "foto",
  "password",
  "secret",
  "service_key",
]);

function isValidYearMonth(ym) {
  return typeof ym === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(ym.trim());
}

function normAreaDigits(v) {
  const d = String(v ?? "").replace(/\D/g, "");
  if (!d) return "";
  return d.slice(-2).padStart(2, "0");
}

function sameAreaCode(a, b) {
  const x = normAreaDigits(a);
  return Boolean(x) && x === normAreaDigits(b);
}

function areaPrefixFromName(name) {
  const m = String(name ?? "").trim().match(/^(?:Area\s*)?(\d{1,3})(?!\d)/i);
  return m ? m[1] : "";
}

function cleanYlDisplayName(fullName) {
  if (!fullName) return "";
  let s = String(fullName).trim();
  s = s.replace(/^Area\s+\d+\s*[-_:]?\s*/i, "").trim();
  s = s.replace(/^\d+\s*[-_:]?\s*/, "").trim();
  s = s.replace(/^Area\s+[-_:]?\s*/i, "").trim();
  return s || String(fullName).trim();
}

function pickAreaEntry(obj, area) {
  if (!obj || typeof obj !== "object") return undefined;
  const raw = String(area ?? "").trim();
  if (raw && Object.prototype.hasOwnProperty.call(obj, raw) && obj[raw] != null) return obj[raw];
  const n = normAreaDigits(raw);
  if (!n) return undefined;
  for (const k of Object.keys(obj)) {
    if (normAreaDigits(k) === n && obj[k] != null) return obj[k];
  }
  return undefined;
}

function toNonNegInt(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(10_000_000, Math.round(n));
}

function zeroProdTotals() {
  return { YO: 0, OM: 0, OS: 0, YT: 0, sum: 0 };
}

function addProdDay(daysMap, total, dateStr, rawObj) {
  if (!isValidIsoDate(dateStr) || !rawObj || typeof rawObj !== "object") return;
  const YO = toNonNegInt(rawObj.YO ?? rawObj.yo);
  const OM = toNonNegInt(rawObj.OM ?? rawObj.om);
  const OS = toNonNegInt(rawObj.OS ?? rawObj.os);
  const YT = toNonNegInt(rawObj.YT ?? rawObj.yt);
  const daySum = YO + OM + OS + YT;
  if (daySum <= 0) return;
  daysMap[dateStr] = { YO, OM, OS, YT };
  total.YO += YO;
  total.OM += OM;
  total.OS += OS;
  total.YT += YT;
  total.sum += daySum;
}

function normalizeSectionDays(rawSec, bulan) {
  const days = {};
  const total = zeroProdTotals();
  if (rawSec && typeof rawSec === "object") {
    const rawDays = rawSec.days && typeof rawSec.days === "object" ? rawSec.days : {};
    for (const dateKey of Object.keys(rawDays).sort()) {
      if (!dateKey.startsWith(`${bulan}-`)) continue;
      addProdDay(days, total, dateKey, rawDays[dateKey]);
    }
  }
  return { days, total };
}

function normalizePdmHariIniSection(rawSec, bulan) {
  const base = normalizeSectionDays(rawSec, bulan);
  let prev = null;
  const rawPrev = rawSec && typeof rawSec === "object" ? rawSec.prev : null;
  if (
    rawPrev &&
    typeof rawPrev === "object" &&
    isValidIsoDate(rawPrev.date) &&
    rawPrev.date < `${bulan}-01`
  ) {
    const YO = toNonNegInt(rawPrev.YO ?? rawPrev.yo);
    const OM = toNonNegInt(rawPrev.OM ?? rawPrev.om);
    const OS = toNonNegInt(rawPrev.OS ?? rawPrev.os);
    const YT = toNonNegInt(rawPrev.YT ?? rawPrev.yt);
    if (YO + OM + OS + YT > 0) {
      prev = { date: rawPrev.date, YO, OM, OS, YT };
    }
  }
  return { ...base, prev };
}

/** Waktu simpan breakdown admin per tanggal: { "YYYY-MM-DD": ms }. Dipakai BK untuk aturan "terakhir disimpan menang". */
function normalizeDayStamps(raw, bulan) {
  const out = {};
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(raw).sort()) {
      const ms = Number(raw[k]);
      if (k.startsWith(`${bulan}-`) && /^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(ms) && ms > 0) out[k] = Math.round(ms);
    }
  }
  return out;
}

function normalizeIsoAtStamps(raw) {
  const out = {};
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(raw).sort()) {
      const ms = Number(raw[k]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(ms) && ms > 0) out[k] = Math.round(ms);
    }
  }
  return out;
}

export function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

function stripVolatileMasterFields(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const { generated_at: _ignored, ...rest } = data;
  return rest;
}

function containsForbiddenMasterKey(val, depth = 0) {
  if (!val || typeof val !== "object" || depth > 6) return null;
  if (Array.isArray(val)) {
    for (const item of val) {
      const hit = containsForbiddenMasterKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const k of Object.keys(val)) {
    if (FORBIDDEN_MASTER_KEYS.has(String(k).toLowerCase())) return k;
    const nested = containsForbiddenMasterKey(val[k], depth + 1);
    if (nested) return nested;
  }
  return null;
}

/** Aturan kompensasi dari Joss (Target & Kompensasi) dalam bentuk yang dipakai BK: tiers = [[mulai, pengali], ...]. */
function sanitizeBkKomp(raw) {
  const c = normalizeCompConfig({
    tiers: (Array.isArray(raw.tiers) ? raw.tiers : []).map((t) => ({ threshold: t && t[0], rate: t && t[1] })),
    pphRate: raw.pajak,
    jkkJkm: raw.jkk,
    jht: raw.jht,
    laba: raw.laba,
    setoran: raw.setoran,
  });
  return {
    tiers: c.tiers.map((t) => [t.threshold, t.rate]),
    pajak: c.pphRate,
    jkk: c.jkkJkm,
    jht: c.jht,
    jhtOn: raw.jhtOn !== false,
    laba: c.laba,
    setoran: c.setoran.map((p) => ({ mulai: p.mulai, harga: { ...p.harga } })),
  };
}

export function sanitizeBkMasterData(rawData, fallbackBulan = currentYearMonth()) {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return { ok: false, code: "invalid_input", error: "Payload master harus berupa objek JSON." };
  }

  const forbiddenKey = containsForbiddenMasterKey(rawData);
  if (forbiddenKey) {
    return {
      ok: false,
      code: "forbidden_field",
      error: `Field sensitif '${forbiddenKey}' tidak boleh disimpan ke bk_master.`,
    };
  }

  const bulan = isValidYearMonth(rawData.bulan) ? rawData.bulan.trim() : fallbackBulan;
  if (!isValidYearMonth(bulan)) {
    return { ok: false, code: "invalid_input", error: "Format bulan tidak valid (gunakan YYYY-MM)." };
  }

  const rawProfil = rawData.profil && typeof rawData.profil === "object" ? rawData.profil : {};
  const rawTarget = rawData.target && typeof rawData.target === "object" ? rawData.target : {};

  const sanitized = {
    v: 1,
    bulan,
    generated_at:
      typeof rawData.generated_at === "string" && rawData.generated_at.trim()
        ? rawData.generated_at.trim().slice(0, 40)
        : new Date().toISOString(),
    profil: {
      yl_id: sanitizeText(rawProfil.yl_id, 40),
      kode_yl: sanitizeText(rawProfil.kode_yl || rawProfil.yl_id, 40),
      area: sanitizeText(rawProfil.area, 40),
      nama: sanitizeText(rawProfil.nama, 100),
      status: sanitizeText(rawProfil.status || "Aktif", 30) || "Aktif",
      tku: sanitizeText(rawProfil.tku || "DP Jember 1", 80) || "DP Jember 1",
      tanggal_masuk:
        typeof rawProfil.tanggal_masuk === "string" && rawProfil.tanggal_masuk.trim()
          ? sanitizeText(rawProfil.tanggal_masuk, 20)
          : null,
      tgl_lahir:
        typeof rawProfil.tgl_lahir === "string" && rawProfil.tgl_lahir.trim()
          ? sanitizeText(rawProfil.tgl_lahir, 20)
          : null,
      ...(isHttpUrl(rawProfil.foto_url) ? { foto_url: rawProfil.foto_url, foto_at: toNonNegInt(rawProfil.foto_at) } : {}),
    },
    target: {
      target: toNonNegInt(rawTarget.target),
      bln_lalu: toNonNegInt(rawTarget.bln_lalu),
      thn_lalu: toNonNegInt(rawTarget.thn_lalu),
      pembagi: Math.max(1, Math.min(31, toNonNegInt(rawTarget.pembagi) || 15)),
    },
    breakdown: normalizeSectionDays(rawData.breakdown, bulan),
    realisasi: normalizeSectionDays(rawData.realisasi, bulan),
    terjual_asli: normalizeSectionDays(rawData.terjual_asli, bulan),
    bb: normalizeSectionDays(rawData.bb, bulan),
    pdm_sebelum: normalizeSectionDays(rawData.pdm_sebelum, bulan),
    pdm_hari_ini: normalizePdmHariIniSection(rawData.pdm_hari_ini, bulan),
  };
  const bdAt = normalizeDayStamps(rawData.breakdown_at, bulan);
  if (Object.keys(bdAt).length > 0) sanitized.breakdown_at = bdAt;
  const pdmAt = normalizeIsoAtStamps(rawData.pdm_hari_ini_at);
  if (Object.keys(pdmAt).length > 0) sanitized.pdm_hari_ini_at = pdmAt;
  if (rawData.komp && typeof rawData.komp === "object" && !Array.isArray(rawData.komp)) {
    sanitized.komp = sanitizeBkKomp(rawData.komp);
  }

  const byteLen = Buffer.byteLength(JSON.stringify(sanitized), "utf8");
  if (byteLen > MAX_MASTER_BYTES) {
    return {
      ok: false,
      code: "payload_too_large",
      error: `Ukuran bk_master melebihi batas ${Math.round(MAX_MASTER_BYTES / 1024)} KB.`,
    };
  }

  return { ok: true, data: sanitized, bytes: byteLen };
}

const REKAP_POTENSI_KEYS = ["Rumah", "Pasar", "Sekolah", "Kantor", "Ruko", "Toko", "IB", "Lain"];
const MAX_BK_STATE_BYTES = 3 * 1024 * 1024;
const BK_BD_CT = ["Rumah", "Pasar", "Sekolah", "Kantor", "Ruko", "Toko", "Lain"];

function sumBkProd(o) {
  if (!o || typeof o !== "object") return 0;
  return (Number(o.OM) || 0) + (Number(o.OS) || 0) + (Number(o.YO) || 0) + (Number(o.YT) || 0);
}

function isoDateFromUtc(dt) {
  return dt.toISOString().slice(0, 10);
}

function addDaysIso(s, n) {
  if (!isValidIsoDate(s)) return s;
  const [y, m, d] = s.split("-").map(Number);
  return isoDateFromUtc(new Date(Date.UTC(y, m - 1, d + n)));
}

function dowOfIso(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function bkSlotKey(d, se) {
  return d + (se === "Pagi" ? "a" : "b");
}

function bkIsCustActiveOn(c, d) {
  if (!c) return false;
  if (c.active) return true;
  return Boolean(c.offDate && d < addDaysIso(c.offDate, 7));
}

function bkPdmList(S, fallbackYm) {
  const manualRaw = Object.entries((S && S.pdms) || {})
    .map(([key, rec]) => {
      const r = rec && typeof rec === "object" ? rec : {};
      const fd = isValidIsoDate(r.fromDate) ? r.fromDate : key.slice(0, 10);
      const fs = r.fromSesi || (key.endsWith("a") ? "Pagi" : "Sore");
      const td = isValidIsoDate(r.toDate) ? r.toDate : null;
      const ts = r.toSesi || "Pagi";
      return { key, fromDate: fd, fromSesi: fs, toDate: td, toSesi: ts, from: bkSlotKey(fd, fs), rec: r, auto: false };
    })
    .filter((x) => isValidIsoDate(x.fromDate))
    .sort((a, b) => a.from.localeCompare(b.from));

  const manual = manualRaw.map((x, i) => {
    const nx = manualRaw[i + 1];
    const to = x.toDate ? bkSlotKey(x.toDate, x.toSesi) : nx ? nx.from : "~";
    return { ...x, to, inc: Boolean(x.toDate) };
  });

  const cfg = { mode: "ganjil", span: "sore_pagi", ...((S && S.bdCfg) || {}) };
  if (cfg.mode === "manual") return manual;

  const PRESET_DAYS = { center: [1, 2, 3, 4, 5, 6], ganjil: [1, 3, 5], genap: [2, 4, 6] };
  const effDays = Array.isArray(cfg.days) ? cfg.days : PRESET_DAYS[cfg.mode] || [];
  const isSchedDropDate = (d) => {
    if (S?.bdAdd?.[d]) return true;
    if (S?.bdSkip?.[d]) return false;
    return effDays.includes(dowOfIso(d));
  };
  const prevSchedDrop = (d) => {
    for (let k = 1; k <= 14; k++) {
      const p = addDaysIso(d, -k);
      if (isSchedDropDate(p)) return p;
    }
    return addDaysIso(d, -1);
  };
  const tpAfter = (d, se) => (se === "Pagi" ? { d, se: "Sore" } : { d: addDaysIso(d, 1), se: "Pagi" });
  const inCyc = (c, k) => Boolean(c && (c.inc ? k >= c.from && k <= c.to : k >= c.from && k < c.to));

  const ymSet = new Set();
  const act = isValidYearMonth(S?.activeYm) ? S.activeYm : fallbackYm || currentYearMonth();
  ymSet.add(act);
  const [ay, am] = act.split("-").map(Number);
  ymSet.add(isoDateFromUtc(new Date(Date.UTC(ay, am - 2, 1))).slice(0, 7));
  Object.keys((S && S.days) || {}).forEach((d) => {
    if (/^\d{4}-\d{2}/.test(d)) ymSet.add(d.slice(0, 7));
  });
  manual.forEach((m) => {
    if (m.fromDate) ymSet.add(m.fromDate.slice(0, 7));
    if (m.toDate) ymSet.add(m.toDate.slice(0, 7));
  });

  const autos = [];
  Array.from(ymSet)
    .sort()
    .forEach((ym) => {
      const [y, m] = ym.split("-").map(Number);
      const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
      for (let i = 1; i <= n; i++) {
        const d = `${ym}-${String(i).padStart(2, "0")}`;
        if (!isSchedDropDate(d)) continue;
        const pd = prevSchedDrop(d);
        let fd, fs, td, ts;
        if (cfg.span === "pagi_sore") {
          const st = tpAfter(pd, "Sore");
          fd = st.d <= d ? st.d : d;
          fs = "Pagi";
          td = d;
          ts = "Sore";
        } else {
          fd = pd < d ? pd : addDaysIso(d, -1);
          fs = "Sore";
          td = d;
          ts = "Pagi";
        }
        const toK = bkSlotKey(td, ts);
        if (manual.some((x) => x.toDate === d || inCyc(x, toK))) continue;
        let fromK = bkSlotKey(fd, fs);
        const prevMan = manual
          .filter((x) => x.toDate && bkSlotKey(x.toDate, x.toSesi) < toK && bkSlotKey(x.toDate, x.toSesi) >= fromK)
          .sort((a, b) => bkSlotKey(a.toDate, a.toSesi).localeCompare(bkSlotKey(b.toDate, b.toSesi)))
          .pop();
        if (prevMan) {
          const nx = tpAfter(prevMan.toDate, prevMan.toSesi);
          fd = nx.d;
          fs = nx.se;
          fromK = bkSlotKey(fd, fs);
        }
        if (fromK > toK) continue;
        if (manual.some((x) => x.from >= fromK && x.from <= toK)) continue;
        autos.push({ key: `auto:${d}`, fromDate: fd, fromSesi: fs, toDate: td, toSesi: ts, from: fromK, to: toK, inc: true, auto: true, rec: {} });
      }
    });

  return [...manual, ...autos].sort((a, b) => a.from.localeCompare(b.from));
}

function bkCycSlots(c, maxD) {
  if (!c) return [];
  const end = c.toDate || (c.to !== "~" ? c.to.slice(0, 10) : maxD && maxD > c.fromDate ? maxD : c.fromDate);
  const inCyc = (k) => (c.inc ? k >= c.from && k <= c.to : k >= c.from && k < c.to);
  const out = [];
  for (let i = 0; i < 31; i++) {
    const k = addDaysIso(c.fromDate, i);
    if (k > end) break;
    const h = HARI_ID[dowOfIso(k)];
    for (const se of ["Pagi", "Sore"]) {
      if (inCyc(bkSlotKey(k, se))) out.push({ d: k, se, h });
    }
  }
  return out;
}

/* ---- Sampah botol: bersumber dari data aplikasi Tukar Botol (TB), BUKAN ketikan manual ---- */
let _tbDbGetter = null;
const TB_WIB_MS = 7 * 3600 * 1000;

/** Daftar penukaran TB satu bulan (arsip bila bulan sudah diarsipkan). null = sumber TB tidak tersedia. */
async function loadTbMonth(ym) {
  if (typeof _tbDbGetter !== "function") return null;
  try {
    const db = await _tbDbGetter();
    if (!db) return null;
    const arc = db.tukarBotolArsip && db.tukarBotolArsip[ym];
    const list = arc
      ? (Array.isArray(arc.entries) ? arc.entries : [])
      : (Array.isArray(db.tukarBotol) ? db.tukarBotol : []).filter((x) => x && String(x.tgl).startsWith(`${ym}-`));
    return list.filter((x) => x && Number(x.jml) > 0);
  } catch {
    return null;
  }
}

/**
 * Penukaran TB milik satu YL -> {tanggal: botol}. Aturan tanggal sama dengan Evaluasi Harian YL:
 * penukaran sampai pukul 14.30 WIB dicatat di tanggal itu, setelah 14.30 dicatat di tanggal berikutnya.
 * Tanggal di luar bulan ym dijepit ke hari terakhir bulan tsb.
 */
function tbBucketsFor(list, yl, ym) {
  if (!Array.isArray(list)) return null;
  const wantId = String(yl?.yl_id || "").trim();
  const wantNm = cleanYlDisplayName(yl?.nama || "").toLowerCase();
  const [y, m] = ym.split("-").map(Number);
  const last = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
  const out = {};
  for (const e of list) {
    const okId = wantId && e.yl_id && String(e.yl_id) === wantId;
    const okNm = wantNm && cleanYlDisplayName(e.yl_nama || "").toLowerCase() === wantNm;
    if (!okId && !okNm) continue;
    const ts = Number(e.ts);
    let d;
    if (Number.isFinite(ts) && ts > 0) {
      const w = new Date(ts + TB_WIB_MS).toISOString();
      d = w.slice(0, 10);
      if (w.slice(11, 16) > "14:30") d = addDaysIso(d, 1);
    } else {
      d = String(e.tgl || "").slice(0, 10);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (!d.startsWith(`${ym}-`)) d = last;
    out[d] = (out[d] || 0) + Math.round(Number(e.jml) || 0);
  }
  return out;
}

function computeBkStateMonthMetrics(stateData, ym, targetDate, tbBuckets = null) {
  const catTotals = { Rumah: 0, Pasar: 0, Sekolah: 0, Kantor: 0, Ruko: 0, Toko: 0, Lain: 0, IB: 0 };
  if (!stateData || typeof stateData !== "object") {
    return {
      hasBkData: false,
      catTotals,
      rumahHariIni: 0,
      rumahAkm: 0,
      allSektorAkm: 0,
      plg: 0,
      rb: 0,
      pbPagi: 0,
      pbSore: 0,
      pbAkm: 0,
      sampahHariIni: 0,
      sampahAkm: 0,
    };
  }

  const customers = Array.isArray(stateData.customers) ? stateData.customers : [];
  const custMap = new Map();
  for (const cu of customers) {
    if (cu && cu.id) custMap.set(cu.id, cu);
  }

  const days = stateData.days && typeof stateData.days === "object" ? stateData.days : {};
  const ymPrefix = `${ym}-`;
  let hasBkData = false;
  let pbAkm = 0;

  for (const d of Object.keys(days).sort()) {
    if (!d.startsWith(ymPrefix)) continue;
    const svObj = days[d]?.sv;
    if (!svObj || typeof svObj !== "object") continue;
    for (const se of ["Pagi", "Sore"]) {
      const sv = svObj[se]?.data;
      if (!sv || typeof sv !== "object") continue;
      hasBkData = true;
      const tx = sv.tx && typeof sv.tx === "object" ? sv.tx : {};
      for (const [cid, t] of Object.entries(tx)) {
        if (!t || typeof t !== "object") continue;
        const q = sumBkProd(t);
        if (q > 0) {
          const cu = custMap.get(cid);
          const rawCat = cu?.cats?.[0];
          const ct = BK_BD_CT.includes(rawCat) ? rawCat : "Lain";
          catTotals[ct] += q;
          if (t.pb) pbAkm += 1;
        }
      }
      const ibList = Array.isArray(sv.ib) ? sv.ib : [];
      for (const b of ibList) {
        catTotals.IB += sumBkProd(b);
      }
    }
  }

  // Sampah botol = data Tukar Botol (tbBuckets). Ketikan manual lama (ev[d].sb) hanya dipakai bila sumber TB tidak tersedia.
  let sampahAkm = 0;
  let sampahHariIni = 0;
  if (tbBuckets && typeof tbBuckets === "object") {
    for (const [d, v] of Object.entries(tbBuckets)) {
      if (!d.startsWith(ymPrefix)) continue;
      if (targetDate && d > targetDate) continue;
      sampahAkm += Math.max(0, Number(v) || 0);
    }
    sampahHariIni = targetDate ? Math.max(0, Number(tbBuckets[targetDate]) || 0) : 0;
  } else {
    const evMap = stateData.ev && typeof stateData.ev === "object" ? stateData.ev : {};
    for (const d of Object.keys(evMap)) {
      if (d.startsWith(ymPrefix)) {
        sampahAkm += Math.max(0, Number(evMap[d]?.sb) || 0);
      }
    }
    sampahHariIni = targetDate && evMap[targetDate] ? Math.max(0, Number(evMap[targetDate].sb) || 0) : 0;
  }

  const rumahAkm = catTotals.Rumah;
  const allSektorAkm = Object.values(catTotals).reduce((a, b) => a + b, 0);

  let rumahHariIni = 0;
  let plg = 0;
  let rb = 0;
  let pbPagi = 0;
  let pbSore = 0;
  let viaCycle = false;

  if (targetDate && isValidIsoDate(targetDate)) {
    const inCyc = (c, k) => (c.inc ? k >= c.from && k <= c.to : k >= c.from && k < c.to);
    const pdms = bkPdmList(stateData, ym);
    const endMap = [];
    for (const c of pdms) {
      let any = false;
      let last = null;
      for (const d of Object.keys(days).sort()) {
        for (const se of ["Pagi", "Sore"]) {
          if (inCyc(c, bkSlotKey(d, se)) && days[d]?.sv?.[se]) {
            any = true;
            last = d;
          }
        }
      }
      if (!any) continue;
      const ed = c.toDate || (c.to !== "~" ? c.to.slice(0, 10) : last);
      if (ed === targetDate) endMap.push(c);
    }

    if (endMap.length > 0) {
      viaCycle = true;
      for (const c of endMap) {
        const slots = bkCycSlots(c, targetDate);
        for (const x of slots) {
          const xs = days[x.d]?.sv?.[x.se];
          if (xs?.data?.tx) {
            for (const [cid, t] of Object.entries(xs.data.tx)) {
              const cu = custMap.get(cid);
              const q = sumBkProd(t);
              if (cu?.cats?.[0] === "Rumah") {
                rumahHariIni += q;
                if (q > 0) rb += 1;
              }
              if (q > 0 && t?.pb) {
                if (x.se === "Pagi") pbPagi += 1;
                else pbSore += 1;
              }
            }
          }
          const blk = `${x.h} ${x.se}`;
          for (const cu of customers) {
            if (cu?.cats?.[0] === "Rumah" && cu.block === blk && bkIsCustActiveOn(cu, x.d)) {
              plg += 1;
            }
          }
        }
      }
    } else if (days[targetDate]?.sv) {
      const h = HARI_ID[dowOfIso(targetDate)];
      for (const se of ["Pagi", "Sore"]) {
        const xs = days[targetDate]?.sv?.[se];
        if (!xs?.data?.tx) continue;
        for (const [cid, t] of Object.entries(xs.data.tx)) {
          const cu = custMap.get(cid);
          const q = sumBkProd(t);
          if (cu?.cats?.[0] === "Rumah") {
            rumahHariIni += q;
            if (q > 0) rb += 1;
          }
          if (q > 0 && t?.pb) {
            if (se === "Pagi") pbPagi += 1;
            else pbSore += 1;
          }
        }
        const blk = `${h} ${se}`;
        for (const cu of customers) {
          if (cu?.cats?.[0] === "Rumah" && cu.block === blk && bkIsCustActiveOn(cu, targetDate)) {
            plg += 1;
          }
        }
      }
    }
  }

  return {
    hasBkData,
    catTotals,
    rumahHariIni,
    rumahAkm,
    allSektorAkm,
    plg,
    rb,
    pbPagi,
    pbSore,
    pbAkm,
    sampahHariIni,
    sampahAkm,
    viaCycle,
  };
}

export async function computeBkMetricsForMonth(repo, ym, { targetDateStr = null, targetDatesByArea = null } = {}) {
  if (!repo || typeof repo.listAllStates !== "function" || !isValidYearMonth(ym)) {
    return {
      hasSales: false,
      teamSektor: { rumah: 0, pasar: 0, sekolah: 0, kantor: 0, ruko: 0, toko: 0, ib: 0 },
      perYlEval: {},
    };
  }

  const [stateRows, rekapRes] = await Promise.all([
    repo.listAllStates({ aktif: true }),
    typeof repo.listAllRekap === "function" ? repo.listAllRekap(ym, { aktif: true }) : Promise.resolve({ items: [] }),
  ]);

  const rekapById = new Map((rekapRes?.items || []).map((r) => [r.yl_id, r]));
  const teamSektor = { rumah: 0, pasar: 0, sekolah: 0, kantor: 0, ruko: 0, toko: 0, ib: 0 };
  const perYlEval = {};
  let hasSales = false;

  const tbList = await loadTbMonth(ym);
  for (const row of stateRows || []) {
    const yl = row.yl || {};
    const areaKey = String(yl.area || yl.yl_id || "").trim();
    const normArea = normAreaDigits(areaKey);
    const resolvedDate =
      (targetDatesByArea &&
        (targetDatesByArea[areaKey] ||
          (normArea && targetDatesByArea[normArea]) ||
          targetDatesByArea[yl.yl_id])) ||
      targetDateStr ||
      `${ym}-15`;

    const met = computeBkStateMonthMetrics(row.data, ym, resolvedDate, tbBucketsFor(tbList, yl, ym));
    const rk = rekapById.get(yl.yl_id);

    // Fallback to bk_rekap.pjl if state has no sv data for this month yet
    let usedCat = met.catTotals;
    const stateCatSum = Object.values(met.catTotals).reduce((a, b) => a + b, 0);
    if (stateCatSum === 0 && rk && rk.pjl_total > 0) {
      usedCat = {};
      for (const k of REKAP_POTENSI_KEYS) {
        usedCat[k] = Number(rk.pjl?.[k]?.total || 0);
      }
    }

    const totalForYl = Object.values(usedCat).reduce((a, b) => a + b, 0);
    if (totalForYl > 0 || met.hasBkData) {
      hasSales = true;
    }

    teamSektor.rumah += Number(usedCat.Rumah || 0);
    teamSektor.pasar += Number(usedCat.Pasar || 0);
    teamSektor.sekolah += Number(usedCat.Sekolah || 0);
    teamSektor.kantor += Number(usedCat.Kantor || 0);
    teamSektor.ruko += Number(usedCat.Ruko || 0);
    teamSektor.toko += Number(usedCat.Toko || 0);
    teamSektor.ib += Number(usedCat.IB || 0) + Number(usedCat.Lain || 0);

    const evalEntry = {
      yl_id: yl.yl_id,
      area: areaKey,
      nama: yl.nama || "",
      hasBkData: met.hasBkData || (rk ? rk.pjl_total > 0 : false),
      rumahHariIni: met.rumahHariIni,
      rumahAkm: met.hasBkData ? computeBkCycleRumahAkm(row.data, ym, resolvedDate) : Number(usedCat.Rumah || 0),
      allSektorAkm: met.hasBkData ? met.allSektorAkm : totalForYl,
      plg: met.plg,
      rb: met.rb,
      pbPagi: met.pbPagi,
      pbSore: met.pbSore,
      pbAkm: met.pbAkm,
      sampahHariIni: met.sampahHariIni,
      sampahAkm: met.sampahAkm,
    };

    if (areaKey) perYlEval[areaKey] = evalEntry;
    if (normArea) perYlEval[normArea] = evalEntry;
    if (yl.yl_id) perYlEval[yl.yl_id] = evalEntry;
    const cleanNm = cleanYlDisplayName(yl.nama || "").toLowerCase();
    if (cleanNm) perYlEval[`name:${cleanNm}`] = evalEntry;
  }

  return { hasSales, teamSektor, perYlEval };
}

/**
 * Rumah AKUMULASI per siklus PDM (dihitung dari awal PDM), dijumlah di tanggal akhir siklus s/d upToDate.
 * Sama dengan kolom RMH AKM di Evaluasi BK. Beda dari catTotals.Rumah yang menjumlah per bulan kalender
 * (itu hitungan Rekap / PLG PJL).
 */
function computeBkCycleRumahAkm(stateData, ym, upToDate) {
  const [y, m] = ym.split("-").map(Number);
  const nDays = new Date(y, m, 0).getDate();
  let acc = 0;
  for (let i = 1; i <= nDays; i++) {
    const date = `${ym}-${String(i).padStart(2, "0")}`;
    if (upToDate && date > upToDate) break;
    const met = computeBkStateMonthMetrics(stateData, ym, date);
    if (met.viaCycle) acc += met.rumahHariIni;
  }
  return acc;
}

/**
 * Rincian BK satu YL pada satu tanggal kunjungan (port ringan dayBkDetail di apk BK, jalur "per tanggal"):
 * total botol, Pagi/Sore, kategori, corong Kunjungan Rumah (Jadwal=PLG, Didatangi=RK, Ada orang=RA, Beli=RB) dan PB.
 */
function bkDayDetailLite(stateData, d) {
  const out = { has: false, tot: 0, pagi: 0, sore: 0, plg: 0, rk: 0, ra: 0, rb: 0, pbN: 0, pbBot: 0, cats: {} };
  const svObj = stateData && stateData.days && stateData.days[d] && stateData.days[d].sv;
  if (!svObj || typeof svObj !== "object") return out;
  const customers = Array.isArray(stateData.customers) ? stateData.customers : [];
  const cm = new Map();
  for (const c of customers) if (c && c.id) cm.set(c.id, c);
  const hari = HARI_ID[dowOfIso(d)];
  for (const se of ["Pagi", "Sore"]) {
    const sv = svObj[se];
    if (!sv || typeof sv !== "object") continue;
    out.has = true;
    const data = sv.data && typeof sv.data === "object" ? sv.data : {};
    const tx = data.tx && typeof data.tx === "object" ? data.tx : {};
    let ran = false;
    for (const [id, t] of Object.entries(tx)) {
      if (!t || typeof t !== "object") continue;
      const cu = cm.get(id);
      const q = sumBkProd(t);
      const cat = cu ? (cu.cats && cu.cats[0]) || "Lainnya" : "Lainnya";
      if (cat === "Rumah") {
        if (q > 0 || t.st === "X" || t.st === "-" || t.st === "N") ran = true;
        if (q > 0) {
          out.rb++;
          if (!t.pb) { out.ra++; out.rk++; }
        } else if (t.st === "X") { out.ra++; out.rk++; }
        else if (t.st === "-" || t.st === "N") out.rk++;
      }
      if (q > 0) {
        out.tot += q;
        if (se === "Pagi") out.pagi += q; else out.sore += q;
        out.cats[cat] = (out.cats[cat] || 0) + q;
        if (t.pb) { out.pbN++; out.pbBot += q; }
      }
    }
    for (const b of Array.isArray(data.ib) ? data.ib : []) {
      const q = sumBkProd(b);
      if (q <= 0) continue;
      out.tot += q;
      if (se === "Pagi") out.pagi += q; else out.sore += q;
      out.cats.IB = (out.cats.IB || 0) + q;
    }
    if (ran) {
      const blk = `${hari} ${se}`;
      for (const cu of customers) {
        if (cu && cu.cats && cu.cats[0] === "Rumah" && cu.block === blk && bkIsCustActiveOn(cu, d) && !(cu.pbDate && d <= cu.pbDate)) out.plg++;
      }
    }
  }
  return out;
}

const TEAM_KEYS = ["tot", "pagi", "sore", "plg", "rk", "ra", "rb", "pbN", "pbBot"];
const blankTeam = () => ({ tot: 0, pagi: 0, sore: 0, plg: 0, rk: 0, ra: 0, rb: 0, pbN: 0, pbBot: 0, cats: {}, yl: 0 });
function addTeam(into, x) {
  for (const k of TEAM_KEYS) into[k] += x[k] || 0;
  for (const [c, v] of Object.entries(x.cats || {})) into.cats[c] = (into.cats[c] || 0) + v;
}

/** Pembagian minggu Senin–Minggu di dalam satu bulan (sama dengan Evaluasi Mingguan di BK). */
function bkMonthWeeks(ym) {
  const [y, m] = ym.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weeks = [];
  let cur = null;
  for (let i = 1; i <= n; i++) {
    const d = `${ym}-${String(i).padStart(2, "0")}`;
    if (!cur || dowOfIso(d) === 1) {
      cur = { no: weeks.length + 1, days: [] };
      weeks.push(cur);
    }
    cur.days.push(d);
  }
  return weeks.map((w) => ({ ...w, label: `${Number(w.days[0].slice(8))}–${Number(w.days[w.days.length - 1].slice(8))}` }));
}

/**
 * RANGKUMAN Evaluasi BK untuk SEMUA YL: harian & mingguan (dipakai di bawah Evaluasi Harian admin).
 * Hasil kecil (angka saja) — data BK mentah tidak dikirim ke browser.
 */
export function computeBkTeamEvalFromRows(stateRows, ym) {
  const yls = [];
  const states = [];
  for (const r of stateRows || []) {
    if (!r || !r.data) continue;
    yls.push({ id: r.yl?.yl_id || "", nama: cleanYlDisplayName(r.yl?.nama || "") || r.yl?.nama || "", area: r.yl?.area || "" });
    states.push(r.data);
  }
  const weeks = bkMonthWeeks(ym);
  const allDates = weeks.flatMap((w) => w.days);
  const days = {};
  for (const d of allDates) {
    const team = blankTeam();
    const rows = [];
    states.forEach((st, i) => {
      const x = bkDayDetailLite(st, d);
      if (!x.has) return;
      addTeam(team, x);
      team.yl++;
      rows.push({ i, tot: x.tot, plg: x.plg, rk: x.rk, ra: x.ra, rb: x.rb, pbN: x.pbN, cats: x.cats });
    });
    if (team.yl === 0) continue;
    // Pembanding: hari yang sama minggu lalu (total semua YL)
    const prev = blankTeam();
    const pd = addDaysIso(d, -7);
    states.forEach((st) => {
      const x = bkDayDetailLite(st, pd);
      if (x.has) { addTeam(prev, x); prev.yl++; }
    });
    days[d] = { team, prev: { tot: prev.tot, plg: prev.plg, rb: prev.rb, yl: prev.yl }, rows };
  }
  const outWeeks = weeks.map((w) => {
    const dates = w.days.filter((d) => days[d]);
    if (!dates.length) return { no: w.no, label: w.label, hasData: false };
    const lastDay = dates[dates.length - 1];
    const cmpDays = w.days.filter((d) => d <= lastDay);
    const full = blankTeam();
    const cur = blankTeam();
    const prev = blankTeam();
    const per = new Map();
    for (const d of w.days) {
      if (!days[d]) continue;
      addTeam(full, days[d].team);
      for (const r of days[d].rows) {
        const o = per.get(r.i) || { i: r.i, tot: 0, plg: 0, rk: 0, ra: 0, rb: 0, pbN: 0, act: 0 };
        o.tot += r.tot; o.plg += r.plg; o.rk += r.rk; o.ra += r.ra; o.rb += r.rb; o.pbN += r.pbN; o.act++;
        per.set(r.i, o);
      }
    }
    for (const d of cmpDays) {
      if (days[d]) addTeam(cur, days[d].team);
      const pd = addDaysIso(d, -7);
      states.forEach((st) => {
        const x = bkDayDetailLite(st, pd);
        if (x.has) addTeam(prev, x);
      });
    }
    return {
      no: w.no,
      label: w.label,
      hasData: true,
      actDays: dates.length,
      full,
      cmp: { tot: cur.tot, plg: cur.plg, rb: cur.rb, prevTot: prev.tot, prevPlg: prev.plg, prevRb: prev.rb, days: cmpDays.length },
      rows: [...per.values()],
    };
  });
  return { found: states.length > 0, ym, yls, days, weeks: outWeeks };
}

export async function computeBkTeamEval(repo, ym) {
  if (!repo || typeof repo.listAllStates !== "function" || !isValidYearMonth(ym)) return { found: false, ym, yls: [], days: {}, weeks: [] };
  const rows = await repo.listAllStates({ aktif: true });
  return computeBkTeamEvalFromRows(rows, ym);
}

/**
 * Metrik BK PER TANGGAL untuk satu YL (dipakai Evaluasi Harian YL di admin/Joss).
 * Memakai fungsi yang sama dengan Evaluasi Manager (computeBkStateMonthMetrics), jadi
 * Rumah, PLG, RB, PB, dan Sampah di kedua layar selalu bersumber dari induk BK.
 */
export async function computeBkDailyEvalForYl(repo, ym, { area = "", name = "" } = {}) {
  const empty = { found: false, hasBkData: false, days: {} };
  if (!repo || typeof repo.listAllStates !== "function" || !isValidYearMonth(ym)) return empty;
  const stateRows = await repo.listAllStates({ aktif: true });
  const wantArea = normAreaDigits(area);
  const wantName = cleanYlDisplayName(name || "").toLowerCase();
  const rows = stateRows || [];
  const row =
    (wantArea && rows.find((r) => normAreaDigits(r?.yl?.area || r?.yl?.yl_id || "") === wantArea)) ||
    (wantName && rows.find((r) => cleanYlDisplayName(r?.yl?.nama || "").toLowerCase() === wantName)) ||
    null;
  if (!row) return empty;

  const [y, m] = ym.split("-").map(Number);
  const nDays = new Date(y, m, 0).getDate();
  const days = {};
  let hasBkData = false;
  const tbBuckets = tbBucketsFor(await loadTbMonth(ym), row.yl, ym);
  for (let i = 1; i <= nDays; i++) {
    const date = `${ym}-${String(i).padStart(2, "0")}`;
    const met = computeBkStateMonthMetrics(row.data, ym, date, tbBuckets);
    if (met.hasBkData) hasBkData = true;
    // Seri harian hanya mencatat TANGGAL AKHIR siklus (sama dengan Evaluasi di BK), supaya tidak dihitung ganda
    // dengan tanggal kunjungan aslinya.
    // Sampah botol bersumber dari data Tukar Botol per tanggal, jadi selalu ikut walau bukan tanggal akhir siklus.
    const entry = met.viaCycle
      ? {
          rumah: met.rumahHariIni,
          plg: met.plg,
          rb: met.rb,
          pbPagi: met.pbPagi,
          pbSore: met.pbSore,
          sampah: met.sampahHariIni,
        }
      : { rumah: 0, plg: 0, rb: 0, pbPagi: 0, pbSore: 0, sampah: met.sampahHariIni };
    if (Object.values(entry).some((v) => Number(v) > 0)) days[date] = entry;
  }
  return { found: true, hasBkData, days };
}

// Evaluasi harian SEMUA YL aktif untuk satu bulan (PB pagi/sore & sampah botol per tanggal).
// Dipakai menu Kontes: membaca daftar state BK satu kali saja, hasil dikelompokkan per kode area 2 angka.
export async function computeBkDailyEvalAll(repo, ym) {
  const out = {};
  if (!repo || typeof repo.listAllStates !== "function" || !isValidYearMonth(ym)) return out;
  const rows = (await repo.listAllStates({ aktif: true })) || [];
  const [y, m] = ym.split("-").map(Number);
  const nDays = new Date(y, m, 0).getDate();
  const tbList = await loadTbMonth(ym);
  for (const row of rows) {
    const area = normAreaDigits(row?.yl?.area || row?.yl?.yl_id || "");
    if (!area || !row?.data) continue;
    const days = {};
    const tbBuckets = tbBucketsFor(tbList, row.yl, ym);
    for (let i = 1; i <= nDays; i++) {
      const date = `${ym}-${String(i).padStart(2, "0")}`;
      const met = computeBkStateMonthMetrics(row.data, ym, date, tbBuckets);
      const entry = met.viaCycle
        ? { pbPagi: met.pbPagi, pbSore: met.pbSore, sampah: met.sampahHariIni }
        : { pbPagi: 0, pbSore: 0, sampah: met.sampahHariIni };
      if (Object.values(entry).some((v) => Number(v) > 0)) days[date] = entry;
    }
    out[area] = { nama: row?.yl?.nama || "", days };
  }
  return out;
}

function sanitizeAdminBkState(rawState) {
  if (!rawState || typeof rawState !== "object" || Array.isArray(rawState)) {
    return { ok: false, code: "invalid_input", error: "Payload 'data' BK harus berupa objek JSON." };
  }
  const clean = {
    ...rawState,
    customers: Array.isArray(rawState.customers) ? rawState.customers : [],
    days: rawState.days && typeof rawState.days === "object" && !Array.isArray(rawState.days) ? rawState.days : {},
    pdms: rawState.pdms && typeof rawState.pdms === "object" && !Array.isArray(rawState.pdms) ? rawState.pdms : {},
  };
  let bytes = 0;
  try {
    bytes = Buffer.byteLength(JSON.stringify(clean), "utf8");
  } catch {
    return { ok: false, code: "invalid_input", error: "Data BK tidak dapat diserialisasi." };
  }
  if (bytes > MAX_BK_STATE_BYTES) {
    return { ok: false, code: "payload_too_large", error: "Ukuran data BK melebihi batas 3 MB." };
  }
  return { ok: true, data: clean, bytes };
}

function sanitizeAdminRekapRows(rawRows, ylId, nowIso) {
  if (!Array.isArray(rawRows)) return [];
  const out = [];
  for (const r of rawRows.slice(0, 12)) {
    if (!r || typeof r !== "object" || !isValidYearMonth(r.ym)) continue;
    const pjlNorm = normalizeRekapPjl(r.pjl).pjl;
    const cleanPjl = {};
    for (const k of REKAP_POTENSI_KEYS) {
      cleanPjl[k] = {
        OM: pjlNorm[k].OM,
        OS: pjlNorm[k].OS,
        YO: pjlNorm[k].YO,
        YT: pjlNorm[k].YT,
      };
    }
    out.push({
      yl_id: ylId,
      ym: r.ym.trim(),
      plg: toNonNegInt(r.plg),
      rk: toNonNegInt(r.rk),
      ra: toNonNegInt(r.ra),
      rb: toNonNegInt(r.rb),
      pjl: cleanPjl,
      updated_at: nowIso,
    });
  }
  return out;
}

function createEmptyRekapPjl() {
  const out = {};
  for (const pot of REKAP_POTENSI_KEYS) {
    out[pot] = { OM: 0, OS: 0, YO: 0, YT: 0, total: 0 };
  }
  return out;
}

function normalizeRekapPjl(rawPjl) {
  const src = rawPjl && typeof rawPjl === "object" && !Array.isArray(rawPjl) ? rawPjl : {};
  const out = createEmptyRekapPjl();
  let pjlTotal = 0;

  for (const pot of REKAP_POTENSI_KEYS) {
    const cell = src[pot] && typeof src[pot] === "object" && !Array.isArray(src[pot]) ? src[pot] : {};
    const OM = toNonNegInt(cell.OM);
    const OS = toNonNegInt(cell.OS);
    const YO = toNonNegInt(cell.YO);
    const YT = toNonNegInt(cell.YT);
    const total = OM + OS + YO + YT;
    out[pot] = { OM, OS, YO, YT, total };
    pjlTotal += total;
  }

  return { pjl: out, pjl_total: pjlTotal };
}

function buildCombinedRekapItem(yl, st, rk) {
  const { pjl, pjl_total } = normalizeRekapPjl(rk?.pjl);
  return {
    yl_id: yl.yl_id,
    nama: yl.nama,
    area: yl.area,
    aktif: Boolean(yl.aktif),
    rev: Number(st?.rev || 0),
    last_sync_at: st?.updated_at || null,
    rekap_updated_at: rk?.updated_at || null,
    has_rekap: Boolean(rk),
    plg: toNonNegInt(rk?.plg),
    rk: toNonNegInt(rk?.rk),
    ra: toNonNegInt(rk?.ra),
    rb: toNonNegInt(rk?.rb),
    pjl,
    pjl_total,
  };
}

function buildRekapTotals(items) {
  const totals = {
    yl_count: items.length,
    synced_rekap_count: 0,
    plg: 0,
    rk: 0,
    ra: 0,
    rb: 0,
    pjl: createEmptyRekapPjl(),
    pjl_total: 0,
  };
  for (const row of items) {
    if (row.has_rekap) totals.synced_rekap_count += 1;
    totals.plg += row.plg;
    totals.rk += row.rk;
    totals.ra += row.ra;
    totals.rb += row.rb;
    totals.pjl_total += row.pjl_total;
    for (const pot of REKAP_POTENSI_KEYS) {
      const c = row.pjl[pot];
      const t = totals.pjl[pot];
      t.OM += c.OM;
      t.OS += c.OS;
      t.YO += c.YO;
      t.YT += c.YT;
      t.total += c.total;
    }
  }
  return totals;
}

function matchJossYlRow(db, ylRow) {
  const ylList = Array.isArray(db?.ylList) ? db.ylList : [];
  const ylIdLower = String(ylRow?.yl_id || "").trim().toLowerCase();
  const byKode = ylList.find(
    (y) => y && y.kodeYl && String(y.kodeYl).trim().toLowerCase() === ylIdLower
  );
  if (byKode) return byKode;

  const byArea = ylList.find(
    (y) => y && y.area && (sameAreaCode(y.area, ylRow?.area) || String(y.area).trim() === String(ylRow?.area || "").trim())
  );
  if (byArea) return byArea;

  const byIdAsArea = ylList.find(
    (y) => y && y.area && (sameAreaCode(y.area, ylRow?.yl_id) || String(y.area).trim().toLowerCase() === ylIdLower)
  );
  if (byIdAsArea) return byIdAsArea;

  const targetName = cleanYlDisplayName(ylRow?.nama || "").toLowerCase();
  if (targetName) {
    return ylList.find((y) => y && cleanYlDisplayName(y.nama || "").toLowerCase() === targetName) || null;
  }
  return null;
}

export function buildBkMasterDataForYl(db, ylRow, bulan = currentYearMonth(), opts = {}) {
  const month = isValidYearMonth(bulan) ? bulan.trim() : currentYearMonth();
  const jossYl = matchJossYlRow(db, ylRow);
  const effectiveArea = sanitizeText(jossYl?.area || ylRow?.area || ylRow?.yl_id || "", 40);
  const displayName = sanitizeText(
    cleanYlDisplayName(jossYl?.nama || ylRow?.nama || "") || ylRow?.nama || "",
    100
  );

  // 1. Target YL
  const monthTargets = db?.targetYLByMonth?.[month];
  let tgtObj = pickAreaEntry(monthTargets, effectiveArea);
  if (!tgtObj && db?.targetYL && typeof db.targetYL === "object") {
    for (const k of Object.keys(db.targetYL)) {
      const idx = k.indexOf("_");
      if (idx > 0 && k.slice(idx + 1) === month && sameAreaCode(k.slice(0, idx), effectiveArea)) {
        tgtObj = db.targetYL[k];
        break;
      }
    }
    if (!tgtObj) {
      tgtObj = pickAreaEntry(db.targetYL, effectiveArea);
    }
  }

  // 2. Breakdown Plan & Realisasi (BD & Realisasi)
  const planArea = pickAreaEntry(db?.breakdownPlan?.[month], effectiveArea);
  const realArea = pickAreaEntry(db?.breakdownRealisasi?.[month], effectiveArea);

  const bdDaysMap = {};
  const bdTotal = zeroProdTotals();
  if (planArea?.days && typeof planArea.days === "object") {
    for (const dStr of Object.keys(planArea.days).sort((a, b) => Number(a) - Number(b))) {
      const dNum = parseInt(dStr, 10);
      if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31) continue;
      const dateStr = `${month}-${String(dNum).padStart(2, "0")}`;
      addProdDay(bdDaysMap, bdTotal, dateStr, planArea.days[dStr]);
    }
  }

  const realDaysMap = {};
  const realTotal = zeroProdTotals();
  if (realArea?.days && typeof realArea.days === "object") {
    for (const dStr of Object.keys(realArea.days).sort((a, b) => Number(a) - Number(b))) {
      const dNum = parseInt(dStr, 10);
      if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31) continue;
      const dateStr = `${month}-${String(dNum).padStart(2, "0")}`;
      addProdDay(realDaysMap, realTotal, dateStr, realArea.days[dStr]);
    }
  }

  // 3. Terjual Asli & BB (dari LHPP PDM dan transactions)
  const terjualAsliByDate = {};
  const bbByDate = {};

  const txs = Array.isArray(db?.transactions) ? db.transactions : [];
  for (const t of txs) {
    if (!t || typeof t.tanggal !== "string" || !t.tanggal.startsWith(`${month}-`)) continue;
    const tArea = t.area || areaPrefixFromName(t.nama);
    const matchesArea = Boolean(effectiveArea) && sameAreaCode(tArea, effectiveArea);
    const matchesName =
      Boolean(displayName) &&
      cleanYlDisplayName(t.nama || "").toLowerCase() === displayName.toLowerCase();
    if (!matchesArea && !matchesName) continue;

    if (Object.keys(bdDaysMap).length === 0) {
      const planSum =
        toNonNegInt(t.plan_yo) + toNonNegInt(t.plan_om) + toNonNegInt(t.plan_os) + toNonNegInt(t.plan_yt);
      if (planSum > 0) {
        addProdDay(bdDaysMap, bdTotal, t.tanggal, {
          YO: t.plan_yo,
          OM: t.plan_om,
          OS: t.plan_os,
          YT: t.plan_yt,
        });
      }
    }

    terjualAsliByDate[t.tanggal] = {
      YO: toNonNegInt(t.tot_yo),
      OM: toNonNegInt(t.tot_om),
      OS: toNonNegInt(t.tot_os),
      YT: toNonNegInt(t.tot_yt),
    };
    bbByDate[t.tanggal] = {
      YO: toNonNegInt(t.bb_yo),
      OM: toNonNegInt(t.bb_om),
      OS: toNonNegInt(t.bb_os),
      YT: toNonNegInt(t.bb_yt),
    };
  }

  // Prioritaskan data LHPP PDM resmi jika tercatat di db.lhppPdm[tanggal]
  const pdmSebelumDaysMap = {};
  const pdmSebelumTotal = zeroProdTotals();
  const pdmHariIniDaysMap = {};
  const pdmHariIniTotal = zeroProdTotals();
  const pdmAtMap = {};
  let prevPdmHariIni = null;

  const lhppPdm = db?.lhppPdm && typeof db.lhppPdm === "object" ? db.lhppPdm : {};
  for (const dateKey of Object.keys(lhppPdm).sort()) {
    if (!isValidIsoDate(dateKey) || dateKey > `${month}-31`) continue;
    const dayMap = lhppPdm[dateKey];
    if (!dayMap || typeof dayMap !== "object") continue;
    let entry = pickAreaEntry(dayMap, effectiveArea);
    if (!entry && displayName) {
      for (const k of Object.keys(dayMap)) {
        if (cleanYlDisplayName(k).toLowerCase() === displayName.toLowerCase()) {
          entry = dayMap[k];
          break;
        }
      }
    }
    if (!entry || typeof entry !== "object") continue;
    const pre = entry.pdmSebelum || {};
    const post = entry.pdmHariIni || {};
    const bb = entry.bb || {};
    const entryPdmAt = Number(entry.pdmUpdatedAt) || 0;

    if (dateKey < `${month}-01`) {
      const YO = toNonNegInt(post.yo ?? post.YO);
      const OM = toNonNegInt(post.om ?? post.OM);
      const OS = toNonNegInt(post.os ?? post.OS);
      const YT = toNonNegInt(post.yt ?? post.YT);
      if (YO + OM + OS + YT > 0) {
        prevPdmHariIni = { date: dateKey, YO, OM, OS, YT };
        if (entryPdmAt > 0) pdmAtMap[dateKey] = Math.round(entryPdmAt);
      }
      continue;
    }

    if (!dateKey.startsWith(`${month}-`)) continue;

    terjualAsliByDate[dateKey] = {
      YO: Math.max(0, toNonNegInt(pre.yo) - toNonNegInt(bb.yo)),
      OM: Math.max(0, toNonNegInt(pre.om) - toNonNegInt(bb.om)),
      OS: Math.max(0, toNonNegInt(pre.os) - toNonNegInt(bb.os)),
      YT: Math.max(0, toNonNegInt(pre.yt) - toNonNegInt(bb.yt)),
    };
    bbByDate[dateKey] = {
      YO: toNonNegInt(bb.yo),
      OM: toNonNegInt(bb.om),
      OS: toNonNegInt(bb.os),
      YT: toNonNegInt(bb.yt),
    };
    addProdDay(pdmSebelumDaysMap, pdmSebelumTotal, dateKey, pre);
    addProdDay(pdmHariIniDaysMap, pdmHariIniTotal, dateKey, post);
    if (entryPdmAt > 0 && toNonNegInt(post.yo ?? post.YO) + toNonNegInt(post.om ?? post.OM) + toNonNegInt(post.os ?? post.OS) + toNonNegInt(post.yt ?? post.YT) > 0) {
      pdmAtMap[dateKey] = Math.round(entryPdmAt);
    }
  }

  const areaAtObj = db?.breakdownPlanAtArea?.[month];
  const planAt = (areaAtObj ? pickAreaEntry(areaAtObj, effectiveArea) : null) || db?.breakdownPlanAt?.[month];
  const stamps = {};
  if (planAt && typeof planAt === "object") {
    for (const dStr of Object.keys(planAt)) {
      const dNum = parseInt(dStr, 10);
      if (Number.isInteger(dNum) && dNum >= 1 && dNum <= 31) stamps[`${month}-${String(dNum).padStart(2, "0")}`] = planAt[dStr];
    }
  }

  // PDM langsung MENGGANTI breakdown per tanggal:
  // - PDM Sebelum tanggal D mengganti breakdown tanggal D (bila D belum realisasi).
  // - PDM Hari Ini tanggal D mengganti breakdown kunjungan berikutnya setelah D (bila belum realisasi).
  const nextVisitFn = (d) => nextScheduledVisitDate(d, opts?.jadwal || null, Object.keys(bdDaysMap));
  const pdmOverRaw = pdmPlanOverride({
    pdmSebelum: pdmSebelumDaysMap,
    pdmHariIni: pdmHariIniDaysMap,
    pdmPrev: prevPdmHariIni,
    realisasi: realDaysMap,
    nextVisitFn,
    breakdownAt: stamps,
    pdmAt: pdmAtMap,
  });
  const pdmOver = {};
  for (const d of Object.keys(pdmOverRaw)) {
    if (d.startsWith(`${month}-`)) pdmOver[d] = pdmOverRaw[d];
  }
  const pdmOverDates = Object.keys(pdmOver);
  if (pdmOverDates.length > 0) {
    for (const d of pdmOverDates) delete bdDaysMap[d];
    bdTotal.YO = bdTotal.OM = bdTotal.OS = bdTotal.YT = bdTotal.sum = 0;
    for (const d of Object.keys(bdDaysMap)) addProdDay({}, bdTotal, d, bdDaysMap[d]);
    for (const d of pdmOverDates) addProdDay(bdDaysMap, bdTotal, d, pdmOver[d]);
  }

  const terjualDaysMap = {};
  const terjualTotal = zeroProdTotals();
  for (const dKey of Object.keys(terjualAsliByDate).sort()) {
    addProdDay(terjualDaysMap, terjualTotal, dKey, terjualAsliByDate[dKey]);
  }

  const bbDaysMap = {};
  const bbTotal = zeroProdTotals();
  for (const dKey of Object.keys(bbByDate).sort()) {
    addProdDay(bbDaysMap, bbTotal, dKey, bbByDate[dKey]);
  }

  const pembagiRaw = toNonNegInt(realArea?.pembagiTanggal || tgtObj?.e6 || 15);
  // Foto profil dari Joss: hanya alamat gambar (bukan data base64) + waktu ubah, supaya master tetap kecil
  const fotoHit = findFotoUrl(db?.ylPhotos, [jossYl?.nama, ylRow?.nama, displayName], effectiveArea);
  const fotoAt = fotoHit ? toNonNegInt(db?.ylPhotoAt?.[fotoHit.key]) : 0;
  const fotoProfil = fotoHit ? { foto_url: versionedUrl(fotoHit.url, fotoAt), foto_at: fotoAt } : {};
  const rawPayload = {
    v: 1,
    bulan: month,
    generated_at: new Date().toISOString(),
    profil: {
      yl_id: ylRow.yl_id,
      kode_yl: sanitizeText(jossYl?.kodeYl || ylRow.yl_id, 40),
      area: effectiveArea,
      nama: displayName,
      status: sanitizeText(jossYl?.status || (ylRow.aktif === false ? "Nonaktif" : "Aktif"), 30),
      tku: sanitizeText(db?.motivasi?.tkuName || "DP Jember 1", 80),
      tanggal_masuk: jossYl?.tanggalMasuk || jossYl?.tanggalDaftar || null,
      tgl_lahir: jossYl?.tglLahir || null,
      ...fotoProfil,
    },
    target: {
      target: toNonNegInt(tgtObj?.target),
      bln_lalu: toNonNegInt(tgtObj?.bln_lalu),
      thn_lalu: toNonNegInt(tgtObj?.thn_lalu),
      pembagi: Math.max(1, Math.min(31, pembagiRaw || 15)),
    },
    breakdown: { days: bdDaysMap, total: bdTotal },
    realisasi: { days: realDaysMap, total: realTotal },
    terjual_asli: { days: terjualDaysMap, total: terjualTotal },
    bb: { days: bbDaysMap, total: bbTotal },
    pdm_sebelum: { days: pdmSebelumDaysMap, total: pdmSebelumTotal },
    pdm_hari_ini: { days: pdmHariIniDaysMap, prev: prevPdmHariIni, total: pdmHariIniTotal },
  };
  const komp = normalizeCompConfig(db?.compensationConfig);
  rawPayload.komp = {
    tiers: komp.tiers.map((t) => [t.threshold, t.rate]),
    pajak: komp.pphRate,
    jkk: komp.jkkJkm,
    jht: komp.jht,
    jhtOn: jossYl?.ikutJht !== false,
    laba: komp.laba,
    setoran: komp.setoran.map((p) => ({ mulai: p.mulai, harga: { ...p.harga } })),
  };
  if (Object.keys(stamps).length > 0) {
    rawPayload.breakdown_at = stamps;
  }
  if (Object.keys(pdmAtMap).length > 0) {
    rawPayload.pdm_hari_ini_at = pdmAtMap;
  }

  return sanitizeBkMasterData(rawPayload, month);
}

async function resolveJadwalForRepoYl(repo, ylId) {
  if (!repo) return null;
  try {
    let row = typeof repo.getJadwal === "function" ? await repo.getJadwal(ylId) : null;
    if (!row && typeof repo.getAnyJadwal === "function") row = await repo.getAnyJadwal();
    if (row && row.cfg) return { cfg: row.cfg, skip: row.skip || {}, add: row.add || {} };
    if (typeof repo.getYlState === "function") {
      const st = await repo.getYlState(ylId);
      if (st?.data) return jadwalFromState(st.data);
    }
  } catch { /* abaikan, pakai jadwal default */ }
  return null;
}

/** Nama YL di Joss (dipakai sebagai kunci foto). */
export function resolveYlNameFromJossDb(db, ylRow) {
  const jossYl = matchJossYlRow(db, ylRow);
  return sanitizeText(jossYl?.nama || ylRow?.nama || "", 100);
}

/** Kode area YL (dipakai Joss sebagai kunci breakdown), sama dengan yang dipakai buildBkMasterDataForYl. */
export function resolveYlAreaFromJossDb(db, ylRow) {
  const jossYl = matchJossYlRow(db, ylRow);
  return sanitizeText(jossYl?.area || ylRow?.area || ylRow?.yl_id || "", 40);
}

/**
 * In-memory repository untuk pratinjau (tanpa Supabase) dan pengujian unit.
 */
/**
 * Membuat repo memori BK PERMANEN: setiap perubahan disimpan ke tabel app_store (jalur yang sama dengan data Joss,
 * jadi tidak butuh tabel bk_* maupun service key terpisah) dan dibaca ulang bila instance lain mengubahnya.
 * store = { loadAll(), listMeta(), loadKeys(keys), save(key, obj) }. Bila simpan gagal, request ikut gagal (HP YL tahu & mengulang).
 */
export async function attachBkPersistence(repo, store, { log = console } = {}) {
  const META = "bk_store_meta";
  const STATE_PREFIX = "bk_store_state_";
  const sig = new Map();
  const seen = new Map();
  let chain = Promise.resolve();
  let lastCheck = 0;

  const parts = () => {
    const e = repo._export();
    const out = {};
    out[META] = { yl: e.yl, masters: e.masters, rekap: e.rekap, koreksi: e.koreksi, logs: e.logs, seragam: e.seragam, jadwal: e.jadwal };
    for (const st of e.states) out[STATE_PREFIX + st.yl_id] = st;
    return out;
  };
  const stamp = (v) => {
    const n = Date.parse(String(v || ""));
    return Number.isFinite(n) ? n : 0;
  };
  const apply = (rows) => {
    const meta = rows.find((r) => r.key === META);
    const states = rows.filter((r) => String(r.key).startsWith(STATE_PREFIX)).map((r) => r.data);
    repo._import({ meta: meta ? meta.data : null, states });
    const cur = parts();
    for (const r of rows) {
      seen.set(r.key, stamp(r.updated_at));
      sig.set(r.key, JSON.stringify(cur[r.key]));
    }
  };
  const flush = () => {
    const run = chain.then(async () => {
      const cur = parts();
      for (const [k, v] of Object.entries(cur)) {
        const sg = JSON.stringify(v);
        if (sig.get(k) === sg) continue;
        const at = await store.save(k, v);
        sig.set(k, sg);
        if (at) seen.set(k, stamp(at));
      }
    });
    chain = run.catch(() => {});
    return run;
  };
  const refresh = async (force) => {
    const now = Date.now();
    if (!force && now - lastCheck < 1500) return;
    lastCheck = now;
    const metas = await store.listMeta();
    const stale = (metas || []).filter((m) => seen.get(m.key) !== stamp(m.updated_at)).map((m) => m.key);
    if (!stale.length) return;
    apply(await store.loadKeys(stale));
  };

  const initial = await store.loadAll();
  if (initial.length) apply(initial);

  const MUT = new Set(["upsertYl", "updateYlToken", "updateYlAktif", "saveYlState", "createKoreksi", "upsertYlMaster", "saveSeragam", "saveJadwal", "appendAdminLog", "casState", "upsertRekap"]);
  const isRead = (n) => /^(get|list|compute)/.test(n);
  const wrapObj = (obj) => {
    for (const n of Object.keys(obj)) {
      const f = obj[n];
      if (n.startsWith("_") || typeof f !== "function") continue;
      if (n === "asBkApiRepo") {
        obj[n] = function () {
          const o = f.apply(obj, arguments);
          wrapObj(o);
          return o;
        };
      } else if (MUT.has(n)) {
        obj[n] = async function (...a) {
          try { await refresh(true); } catch (e) { log.warn("[bkPersist] refresh gagal:", e && e.message); }
          const r = await f.apply(obj, a);
          await flush();
          return r;
        };
      } else if (isRead(n)) {
        obj[n] = async function (...a) {
          try { await refresh(false); } catch (e) { log.warn("[bkPersist] refresh gagal:", e && e.message); }
          return f.apply(obj, a);
        };
      }
    }
  };
  wrapObj(repo);
  repo.persisted = true;
  repo.warning = null;
  if (typeof process !== "undefined" && process.once) process.once("SIGTERM", () => { flush().catch(() => {}); });
  log.log("[bkPersist] Data BK disimpan permanen di app_store (" + initial.length + " baris dimuat).");
  return repo;
}

export function createMemoryBkAdminRepo(seed = {}) {
  const ylMap = new Map();
  const stateMap = new Map();
  const masterMap = new Map();
  const rekapList = Array.isArray(seed.rekap) ? seed.rekap.map((r) => ({ ...r })) : [];
  const koreksiList = Array.isArray(seed.koreksi) ? seed.koreksi.map((k) => ({ ...k })) : [];
  const adminLogs = Array.isArray(seed.logs) ? seed.logs.map((l) => ({ ...l })) : [];
  let nextLogId = adminLogs.reduce((m, l) => Math.max(m, Number(l.id) || 0), 0) + 1;
  let nextKoreksiId = koreksiList.reduce((m, k) => Math.max(m, Number(k.id) || 0), 0) + 1;
  const sesiStore = memorySesiStore();
  const jadwalStore = memoryJadwalStore();
  const pkStore = jossPkMethods();

  for (const row of seed.yl || []) {
    ylMap.set(row.yl_id, { ...row });
  }
  for (const row of seed.states || []) {
    stateMap.set(row.yl_id, { ...row });
  }
  for (const row of seed.masters || []) {
    masterMap.set(row.yl_id, { ...row });
  }
  let seragamRow =
    seed.seragam && typeof seed.seragam === "object"
      ? {
          id: 1,
          v: Number(seed.seragam.v || 0),
          items: { ...(seed.seragam.items || {}) },
          updated_at: seed.seragam.updated_at || null,
        }
      : { id: 1, v: 0, items: {}, updated_at: null };

  return {
    mode: "memory",
    warning: MEMORY_MODE_WARNING,
    ...sesiStore,
    ...jadwalStore,
    ...pkStore,

    // Dipakai attachBkPersistence (simpan ke app_store seperti data Joss) — bukan bagian API publik.
    _export() {
      return {
        yl: [...ylMap.values()],
        states: [...stateMap.values()],
        masters: [...masterMap.values()],
        rekap: rekapList,
        koreksi: koreksiList,
        logs: adminLogs.slice(-200),
        seragam: seragamRow,
        jadwal: jadwalStore._jadwal ? [...jadwalStore._jadwal.values()] : [],
      };
    },
    _import({ meta = null, states = [] } = {}) {
      if (meta && typeof meta === "object") {
        ylMap.clear();
        for (const r of meta.yl || []) ylMap.set(r.yl_id, { ...r });
        masterMap.clear();
        for (const r of meta.masters || []) masterMap.set(r.yl_id, { ...r });
        rekapList.splice(0, rekapList.length, ...(meta.rekap || []).map((r) => ({ ...r })));
        koreksiList.splice(0, koreksiList.length, ...(meta.koreksi || []).map((r) => ({ ...r })));
        adminLogs.splice(0, adminLogs.length, ...(meta.logs || []).map((r) => ({ ...r })));
        nextLogId = adminLogs.reduce((m, l) => Math.max(m, Number(l.id) || 0), 0) + 1;
        nextKoreksiId = koreksiList.reduce((m, k) => Math.max(m, Number(k.id) || 0), 0) + 1;
        if (meta.seragam && typeof meta.seragam === "object") seragamRow = { ...meta.seragam };
        if (jadwalStore._jadwal) {
          jadwalStore._jadwal.clear();
          for (const r of meta.jadwal || []) jadwalStore._jadwal.set(r.yl_id, { ...r });
        }
      }
      for (const st of states) if (st && st.yl_id) stateMap.set(st.yl_id, { ...st });
    },

    async listYl({ aktif } = {}) {
      const ymNow = currentYearMonth();
      const out = [];
      for (const yl of ylMap.values()) {
        if (typeof aktif === "boolean" && Boolean(yl.aktif) !== aktif) continue;
        const st = stateMap.get(yl.yl_id);
        const appliedOp = Number(st?.applied_op || 0);
        const pendingCount = koreksiList.filter(
          (k) => k.yl_id === yl.yl_id && Number(k.id) > appliedOp
        ).length;
        const curRekap = rekapList.find((r) => r.yl_id === yl.yl_id && r.ym === ymNow) || null;
        out.push({
          yl_id: yl.yl_id,
          nama: yl.nama,
          area: yl.area,
          aktif: Boolean(yl.aktif),
          created_at: yl.created_at || null,
          rev: Number(st?.rev || 0),
          updated_at: st?.updated_at || null,
          jumlah_koreksi_menunggu: pendingCount,
          rekap_bulan_ini: curRekap
            ? {
                ym: curRekap.ym,
                plg: Number(curRekap.plg || 0),
                rk: Number(curRekap.rk || 0),
                ra: Number(curRekap.ra || 0),
                rb: Number(curRekap.rb || 0),
                pjl: curRekap.pjl || {},
                updated_at: curRekap.updated_at || null,
              }
            : null,
        });
      }
      out.sort((a, b) => a.area.localeCompare(b.area) || a.nama.localeCompare(b.nama));
      return out;
    },

    async getYlById(ylId) {
      const row = ylMap.get(ylId);
      return row ? { ...row } : null;
    },

    async upsertYl({ yl_id, nama, area, token_hash, aktif }) {
      const existing = ylMap.get(yl_id);
      if (existing) {
        const updated = {
          ...existing,
          nama,
          area,
          ...(typeof aktif === "boolean" ? { aktif } : {}),
          ...(token_hash ? { token_hash } : {}),
        };
        ylMap.set(yl_id, updated);
        return { row: { ...updated }, created: false };
      }
      const createdRow = {
        yl_id,
        nama,
        area,
        token_hash,
        aktif: typeof aktif === "boolean" ? aktif : true,
        created_at: new Date().toISOString(),
      };
      ylMap.set(yl_id, createdRow);
      return { row: { ...createdRow }, created: true };
    },

    async updateYlToken(ylId, tokenHash) {
      const existing = ylMap.get(ylId);
      if (!existing) return null;
      const updated = { ...existing, token_hash: tokenHash };
      ylMap.set(ylId, updated);
      return { ...updated };
    },

    async updateYlAktif(ylId, aktif) {
      const existing = ylMap.get(ylId);
      if (!existing) return null;
      const updated = { ...existing, aktif: Boolean(aktif) };
      ylMap.set(ylId, updated);
      return { ...updated };
    },

    async getYlState(ylId) {
      const yl = ylMap.get(ylId);
      if (!yl) return null;
      const st = stateMap.get(ylId) || null;
      const appliedOp = Number(st?.applied_op || 0);
      const pending = koreksiList
        .filter((k) => k.yl_id === ylId && Number(k.id) > appliedOp)
        .sort((a, b) => Number(a.id) - Number(b.id));
      return {
        yl: { yl_id: yl.yl_id, nama: yl.nama, area: yl.area, aktif: Boolean(yl.aktif) },
        rev: Number(st?.rev || 0),
        applied_op: appliedOp,
        updated_at: st?.updated_at || null,
        data: st?.data || null,
        pending_koreksi: pending,
      };
    },

    async listAllStates({ aktif } = {}) {
      const out = [];
      for (const yl of ylMap.values()) {
        if (typeof aktif === "boolean" && Boolean(yl.aktif) !== aktif) continue;
        const st = stateMap.get(yl.yl_id) || null;
        out.push({
          yl: { yl_id: yl.yl_id, nama: yl.nama, area: yl.area, aktif: Boolean(yl.aktif), created_at: yl.created_at || null },
          rev: Number(st?.rev || 0),
          applied_op: Number(st?.applied_op || 0),
          updated_at: st?.updated_at || null,
          data: st?.data || null,
        });
      }
      out.sort((a, b) => String(a.yl.area || "").localeCompare(String(b.yl.area || "")) || String(a.yl.nama || "").localeCompare(String(b.yl.nama || "")));
      return out;
    },

    async saveYlState(ylId, sanitizedData, rekapRows = []) {
      const yl = ylMap.get(ylId);
      if (!yl) return null;
      const existing = stateMap.get(ylId) || null;
      const nextRev = Number(existing?.rev || 0) + 1;
      const appliedOp = Number(existing?.applied_op || 0);
      const nowIso = new Date().toISOString();
      stateMap.set(ylId, {
        yl_id: ylId,
        data: sanitizedData,
        rev: nextRev,
        applied_op: appliedOp,
        updated_at: nowIso,
      });
      for (const r of rekapRows || []) {
        const idx = rekapList.findIndex((x) => x.yl_id === ylId && x.ym === r.ym);
        const nextRow = { ...r, yl_id: ylId, updated_at: nowIso };
        if (idx >= 0) rekapList[idx] = nextRow;
        else rekapList.push(nextRow);
      }
      return { yl_id: ylId, rev: nextRev, applied_op: appliedOp, updated_at: nowIso };
    },

    async listYlRekap(ylId, limit = 6) {
      const yl = ylMap.get(ylId);
      if (!yl) return null;
      return rekapList
        .filter((r) => r.yl_id === ylId)
        .sort((a, b) => String(b.ym).localeCompare(String(a.ym)))
        .slice(0, limit);
    },

    async listAllRekap(ym, { aktif } = {}) {
      const targetYm = isValidYearMonth(ym) ? ym.trim() : currentYearMonth();
      const monthSet = new Set([currentYearMonth(), targetYm]);
      for (const r of rekapList) {
        if (isValidYearMonth(r?.ym)) monthSet.add(r.ym.trim());
      }
      const available_months = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

      const rkMap = new Map();
      for (const r of rekapList) {
        if (r?.ym === targetYm) {
          rkMap.set(r.yl_id, r);
        }
      }

      const items = [];
      for (const yl of ylMap.values()) {
        if (typeof aktif === "boolean" && Boolean(yl.aktif) !== aktif) continue;
        const st = stateMap.get(yl.yl_id) || null;
        const rk = rkMap.get(yl.yl_id) || null;
        items.push(buildCombinedRekapItem(yl, st, rk));
      }
      items.sort((a, b) => a.area.localeCompare(b.area) || a.nama.localeCompare(b.nama));

      return {
        ym: targetYm,
        available_months,
        items,
        totals: buildRekapTotals(items),
      };
    },

    async listYlKoreksi(ylId, { limit = 50, offset = 0 } = {}) {
      const yl = ylMap.get(ylId);
      if (!yl) return null;
      const st = stateMap.get(ylId);
      const appliedOp = Number(st?.applied_op || 0);
      const all = koreksiList
        .filter((k) => k.yl_id === ylId)
        .sort((a, b) => Number(b.id) - Number(a.id));
      const items = all.slice(offset, offset + limit).map((k) => ({
        ...k,
        status: resolveKoreksiStatus(k, appliedOp, st),
      }));
      return { items, total: all.length, applied_op: appliedOp };
    },

    async createKoreksi({ yl_id, tgl, sesi, cust_id, field, value, old_value, oleh }) {
      const entry = {
        id: nextKoreksiId++,
        yl_id,
        tgl,
        sesi,
        cust_id,
        field,
        value,
        old_value: old_value === undefined ? null : old_value,
        oleh: oleh || "manager",
        created_at: new Date().toISOString(),
      };
      koreksiList.push(entry);
      return { ...entry };
    },

    async getYlMaster(ylId) {
      const yl = ylMap.get(ylId);
      if (!yl) return null;
      const m = masterMap.get(ylId) || null;
      return {
        yl: { yl_id: yl.yl_id, nama: yl.nama, area: yl.area, aktif: Boolean(yl.aktif) },
        rev: Number(m?.rev || 0),
        updated_at: m?.updated_at || null,
        data: m?.data || null,
      };
    },

    async upsertYlMaster(ylId, sanitizedData) {
      const yl = ylMap.get(ylId);
      if (!yl) return null;
      const existing = masterMap.get(ylId) || null;
      if (
        existing &&
        canonicalJson(stripVolatileMasterFields(existing.data)) ===
          canonicalJson(stripVolatileMasterFields(sanitizedData))
      ) {
        return {
          changed: false,
          master: {
            yl_id: existing.yl_id,
            rev: Number(existing.rev || 0),
            updated_at: existing.updated_at || null,
            data: existing.data,
          },
        };
      }
      const nextRev = Number(existing?.rev || 0) + 1;
      const nowIso = new Date().toISOString();
      const row = {
        yl_id: ylId,
        rev: nextRev,
        updated_at: nowIso,
        data: sanitizedData,
      };
      masterMap.set(ylId, row);
      return { changed: true, master: { ...row } };
    },

    async getSeragam() {
      return {
        id: 1,
        v: Number(seragamRow.v || 0),
        items: { ...(seragamRow.items || {}) },
        updated_at: seragamRow.updated_at || null,
      };
    },

    async saveSeragam(cleanItems) {
      const nextV = Number(seragamRow.v || 0) + 1;
      const nowIso = new Date().toISOString();
      seragamRow = {
        id: 1,
        v: nextV,
        items: { ...cleanItems },
        updated_at: nowIso,
      };
      return {
        id: 1,
        v: seragamRow.v,
        items: { ...seragamRow.items },
        updated_at: seragamRow.updated_at,
      };
    },

    async appendAdminLog({ aksi, yl_id = null, oleh = "manager", detail = null }) {
      const entry = {
        id: nextLogId++,
        aksi,
        yl_id,
        oleh,
        detail,
        created_at: new Date().toISOString(),
      };
      adminLogs.push(entry);
      return entry;
    },

    asBkApiRepo() {
      return {
        ...sesiStore,
        ...jadwalStore,
    ...pkStore,
        async getYl(yl) {
          const row = ylMap.get(yl);
          if (!row) return null;
          return {
            yl_id: row.yl_id,
            token_hash: row.token_hash,
            aktif: Boolean(row.aktif),
          };
        },
        async getStateMeta(yl) {
          const st = stateMap.get(yl);
          return st
            ? { rev: Number(st.rev || 0), applied_op: Number(st.applied_op || 0) }
            : null;
        },
        async getStateFull(yl) {
          const st = stateMap.get(yl);
          return st
            ? {
                rev: Number(st.rev || 0),
                applied_op: Number(st.applied_op || 0),
                data: st.data || null,
              }
            : null;
        },
        async casState(yl, cur, row) {
          const existing = stateMap.get(yl);
          const existingRev = existing ? Number(existing.rev || 0) : 0;
          if (existingRev !== cur) return false;
          stateMap.set(yl, {
            yl_id: yl,
            data: row.data,
            rev: Number(row.rev),
            applied_op: Number(row.applied_op || 0),
            updated_at: row.updated_at || new Date().toISOString(),
          });
          return true;
        },
        async maxOpId(yl) {
          return koreksiList
            .filter((k) => k.yl_id === yl)
            .reduce((m, k) => Math.max(m, Number(k.id) || 0), 0);
        },
        async getOps(yl, since, limit) {
          return koreksiList
            .filter((k) => k.yl_id === yl && Number(k.id) > since)
            .sort((a, b) => Number(a.id) - Number(b.id))
            .slice(0, limit)
            .map((k) => ({
              id: Number(k.id),
              tgl: k.tgl,
              sesi: k.sesi,
              cust_id: k.cust_id,
              field: k.field,
              value: k.value,
              old_value: k.old_value,
              oleh: k.oleh,
              created_at: k.created_at,
            }));
        },
        async getMaster(yl) {
          const m = masterMap.get(yl);
          return m ? { rev: Number(m.rev || 0), data: m.data } : null;
        },
        async getMasterRev(yl) {
          const m = masterMap.get(yl);
          return m ? Number(m.rev || 0) : null;
        },
        async getSeragam() {
          return {
            v: Number(seragamRow.v || 0),
            items: { ...(seragamRow.items || {}) },
          };
        },
        async upsertRekap(rows) {
          for (const r of rows) {
            const idx = rekapList.findIndex(
              (x) => x.yl_id === r.yl_id && x.ym === r.ym
            );
            const nextRow = { ...r };
            if (idx >= 0) rekapList[idx] = nextRow;
            else rekapList.push(nextRow);
          }
        },
      };
    },

    // Helper inspeksi untuk test
    _dump() {
      return {
        yl: Array.from(ylMap.values()),
        states: Array.from(stateMap.values()),
        masters: Array.from(masterMap.values()),
        seragam: { ...seragamRow, items: { ...(seragamRow.items || {}) } },
        rekap: rekapList,
        koreksi: koreksiList,
        logs: adminLogs,
      };
    },
  };
}

/**
 * Supabase repository (server-side service key only).
 */
export function createSupabaseBkAdminRepo(supabase) {
  const stateCache = new Map();
  return {
    mode: "supabase",
    warning: null,
    ...supabaseSesiMethods((t) => supabase.from(t)),
    ...supabaseJadwalMethods((t) => supabase.from(t)),
    ...jossPkMethods(),

    async listYl({ aktif } = {}) {
      let ylQuery = supabase
        .from("bk_yl")
        .select("yl_id, nama, area, aktif, created_at")
        .order("area", { ascending: true })
        .order("nama", { ascending: true });

      if (typeof aktif === "boolean") {
        ylQuery = ylQuery.eq("aktif", aktif);
      }

      const { data: yls, error: ylErr } = await ylQuery;
      if (ylErr) throw new Error("Gagal membaca daftar YL: " + ylErr.message);
      if (!yls || yls.length === 0) return [];

      const ids = yls.map((y) => y.yl_id);
      const ymNow = currentYearMonth();

      const [{ data: states, error: stErr }, { data: rekaps, error: rkErr }, { data: koreksis, error: krErr }] =
        await Promise.all([
          supabase.from("bk_state").select("yl_id, rev, applied_op, updated_at").in("yl_id", ids),
          supabase
            .from("bk_rekap")
            .select("yl_id, ym, plg, rk, ra, rb, pjl, updated_at")
            .in("yl_id", ids)
            .eq("ym", ymNow),
          supabase.from("bk_koreksi").select("id, yl_id").in("yl_id", ids),
        ]);

      if (stErr) throw new Error("Gagal membaca status sinkron BK: " + stErr.message);
      if (rkErr) throw new Error("Gagal membaca rekap BK: " + rkErr.message);
      if (krErr) throw new Error("Gagal membaca antrean koreksi BK: " + krErr.message);

      const stMap = new Map((states || []).map((s) => [s.yl_id, s]));
      const rkMap = new Map((rekaps || []).map((r) => [r.yl_id, r]));

      return yls.map((yl) => {
        const st = stMap.get(yl.yl_id);
        const appliedOp = Number(st?.applied_op || 0);
        const pendingCount = (koreksis || []).filter(
          (k) => k.yl_id === yl.yl_id && Number(k.id) > appliedOp
        ).length;
        const rk = rkMap.get(yl.yl_id) || null;
        return {
          yl_id: yl.yl_id,
          nama: yl.nama,
          area: yl.area,
          aktif: Boolean(yl.aktif),
          created_at: yl.created_at || null,
          rev: Number(st?.rev || 0),
          updated_at: st?.updated_at || null,
          jumlah_koreksi_menunggu: pendingCount,
          rekap_bulan_ini: rk
            ? {
                ym: rk.ym,
                plg: Number(rk.plg || 0),
                rk: Number(rk.rk || 0),
                ra: Number(rk.ra || 0),
                rb: Number(rk.rb || 0),
                pjl: rk.pjl || {},
                updated_at: rk.updated_at || null,
              }
            : null,
        };
      });
    },

    async getYlById(ylId) {
      const { data, error } = await supabase
        .from("bk_yl")
        .select("yl_id, nama, area, aktif, created_at")
        .eq("yl_id", ylId)
        .maybeSingle();
      if (error) throw new Error("Gagal membaca profil YL: " + error.message);
      return data || null;
    },

    async upsertYl({ yl_id, nama, area, token_hash, aktif }) {
      const existing = await this.getYlById(yl_id);
      if (existing) {
        const patch = {
          nama,
          area,
          ...(typeof aktif === "boolean" ? { aktif } : {}),
        };
        const { data, error } = await supabase
          .from("bk_yl")
          .update(patch)
          .eq("yl_id", yl_id)
          .select("yl_id, nama, area, aktif, created_at")
          .single();
        if (error) throw new Error("Gagal memperbarui YL: " + error.message);
        return { row: data, created: false };
      }

      const insertRow = {
        yl_id,
        nama,
        area,
        token_hash,
        aktif: typeof aktif === "boolean" ? aktif : true,
      };
      const { data, error } = await supabase
        .from("bk_yl")
        .insert(insertRow)
        .select("yl_id, nama, area, aktif, created_at")
        .single();
      if (error) throw new Error("Gagal mendaftarkan YL: " + error.message);
      return { row: data, created: true };
    },

    async updateYlToken(ylId, tokenHash) {
      const { data, error } = await supabase
        .from("bk_yl")
        .update({ token_hash: tokenHash })
        .eq("yl_id", ylId)
        .select("yl_id, nama, area, aktif, created_at")
        .maybeSingle();
      if (error) throw new Error("Gagal mereset token YL: " + error.message);
      return data || null;
    },

    async updateYlAktif(ylId, aktif) {
      const { data, error } = await supabase
        .from("bk_yl")
        .update({ aktif: Boolean(aktif) })
        .eq("yl_id", ylId)
        .select("yl_id, nama, area, aktif, created_at")
        .maybeSingle();
      if (error) throw new Error("Gagal mengubah status YL: " + error.message);
      return data || null;
    },

    async getYlState(ylId) {
      const yl = await this.getYlById(ylId);
      if (!yl) return null;

      const { data: st, error: stErr } = await supabase
        .from("bk_state")
        .select("yl_id, data, rev, applied_op, updated_at")
        .eq("yl_id", ylId)
        .maybeSingle();
      if (stErr) throw new Error("Gagal membaca state BK: " + stErr.message);

      const appliedOp = Number(st?.applied_op || 0);
      const { data: pending, error: krErr } = await supabase
        .from("bk_koreksi")
        .select("id, yl_id, tgl, sesi, cust_id, field, value, old_value, oleh, created_at")
        .eq("yl_id", ylId)
        .gt("id", appliedOp)
        .order("id", { ascending: true });
      if (krErr) throw new Error("Gagal membaca koreksi menunggu: " + krErr.message);

      return {
        yl: { yl_id: yl.yl_id, nama: yl.nama, area: yl.area, aktif: Boolean(yl.aktif) },
        rev: Number(st?.rev || 0),
        applied_op: appliedOp,
        updated_at: st?.updated_at || null,
        data: st?.data || null,
        pending_koreksi: pending || [],
      };
    },

    async listAllStates({ aktif } = {}) {
      let ylQuery = supabase
        .from("bk_yl")
        .select("yl_id, nama, area, aktif, created_at")
        .order("area", { ascending: true })
        .order("nama", { ascending: true });
      if (typeof aktif === "boolean") {
        ylQuery = ylQuery.eq("aktif", aktif);
      }

      const [{ data: yls, error: ylErr }, { data: metas, error: metaErr }] = await Promise.all([
        ylQuery,
        supabase.from("bk_state").select("yl_id, rev, applied_op, updated_at"),
      ]);
      if (ylErr) throw new Error("Gagal membaca daftar YL: " + ylErr.message);
      if (metaErr) throw new Error("Gagal membaca metadata state BK: " + metaErr.message);

      const metaMap = new Map((metas || []).map((m) => [m.yl_id, m]));
      const staleIds = [];
      for (const yl of yls || []) {
        const meta = metaMap.get(yl.yl_id);
        if (!meta) {
          stateCache.delete(yl.yl_id);
          continue;
        }
        const cached = stateCache.get(yl.yl_id);
        if (
          !cached ||
          cached.rev !== Number(meta.rev || 0) ||
          cached.updated_at !== (meta.updated_at || null)
        ) {
          staleIds.push(yl.yl_id);
        }
      }

      if (staleIds.length > 0) {
        const { data: fullRows, error: stErr } = await supabase
          .from("bk_state")
          .select("yl_id, data, rev, applied_op, updated_at")
          .in("yl_id", staleIds);
        if (stErr) throw new Error("Gagal membaca state BK batch: " + stErr.message);
        for (const r of fullRows || []) {
          stateCache.set(r.yl_id, {
            rev: Number(r.rev || 0),
            applied_op: Number(r.applied_op || 0),
            updated_at: r.updated_at || null,
            data: r.data || null,
          });
        }
      }

      return (yls || []).map((yl) => {
        const cached = stateCache.get(yl.yl_id) || null;
        return {
          yl: { yl_id: yl.yl_id, nama: yl.nama, area: yl.area, aktif: Boolean(yl.aktif), created_at: yl.created_at || null },
          rev: cached ? cached.rev : 0,
          applied_op: cached ? cached.applied_op : 0,
          updated_at: cached ? cached.updated_at : null,
          data: cached ? cached.data : null,
        };
      });
    },

    async saveYlState(ylId, sanitizedData, rekapRows = []) {
      const yl = await this.getYlById(ylId);
      if (!yl) return null;

      const { data: cur, error: readErr } = await supabase
        .from("bk_state")
        .select("rev, applied_op")
        .eq("yl_id", ylId)
        .maybeSingle();
      if (readErr) throw new Error("Gagal membaca versi state BK: " + readErr.message);

      const nextRev = Number(cur?.rev || 0) + 1;
      const appliedOp = Number(cur?.applied_op || 0);
      const nowIso = new Date().toISOString();

      const { data: saved, error: saveErr } = await supabase
        .from("bk_state")
        .upsert(
          { yl_id: ylId, data: sanitizedData, rev: nextRev, applied_op: appliedOp, updated_at: nowIso },
          { onConflict: "yl_id" }
        )
        .select("yl_id, rev, applied_op, updated_at")
        .single();
      if (saveErr) throw new Error("Gagal menyimpan state BK: " + saveErr.message);

      stateCache.set(ylId, {
        rev: Number(saved?.rev || nextRev),
        applied_op: Number(saved?.applied_op || appliedOp),
        updated_at: saved?.updated_at || nowIso,
        data: sanitizedData,
      });

      if (Array.isArray(rekapRows) && rekapRows.length > 0) {
        const cleanRows = rekapRows.map((r) => ({ ...r, yl_id: ylId, updated_at: nowIso }));
        const { error: rkErr } = await supabase
          .from("bk_rekap")
          .upsert(cleanRows, { onConflict: "yl_id,ym" });
        if (rkErr) {
          console.warn("[bkAdminApi] Gagal memperbarui bk_rekap setelah edit state:", rkErr.message);
        }
      }

      return {
        yl_id: ylId,
        rev: Number(saved?.rev || nextRev),
        applied_op: Number(saved?.applied_op || appliedOp),
        updated_at: saved?.updated_at || nowIso,
      };
    },

    async listYlRekap(ylId, limit = 6) {
      const yl = await this.getYlById(ylId);
      if (!yl) return null;

      const { data, error } = await supabase
        .from("bk_rekap")
        .select("yl_id, ym, plg, rk, ra, rb, pjl, updated_at")
        .eq("yl_id", ylId)
        .order("ym", { ascending: false })
        .limit(limit);
      if (error) throw new Error("Gagal membaca rekap BK: " + error.message);
      return data || [];
    },

    async listAllRekap(ym, { aktif } = {}) {
      const targetYm = isValidYearMonth(ym) ? ym.trim() : currentYearMonth();
      let ylQuery = supabase
        .from("bk_yl")
        .select("yl_id, nama, area, aktif, created_at")
        .order("area", { ascending: true })
        .order("nama", { ascending: true });
      if (typeof aktif === "boolean") {
        ylQuery = ylQuery.eq("aktif", aktif);
      }

      const [
        { data: yls, error: ylErr },
        { data: states, error: stErr },
        { data: rekaps, error: rkErr },
        { data: monthRows, error: mErr },
      ] = await Promise.all([
        ylQuery,
        supabase.from("bk_state").select("yl_id, rev, updated_at"),
        supabase
          .from("bk_rekap")
          .select("yl_id, ym, plg, rk, ra, rb, pjl, updated_at")
          .eq("ym", targetYm),
        supabase
          .from("bk_rekap")
          .select("ym")
          .order("ym", { ascending: false })
          .limit(240),
      ]);

      if (ylErr) throw new Error("Gagal membaca daftar YL: " + ylErr.message);
      if (stErr) throw new Error("Gagal membaca status sinkron BK: " + stErr.message);
      if (rkErr) throw new Error("Gagal membaca rekap BK semua YL: " + rkErr.message);
      if (mErr) throw new Error("Gagal membaca daftar bulan rekap BK: " + mErr.message);

      const monthSet = new Set([currentYearMonth(), targetYm]);
      for (const mRow of monthRows || []) {
        if (isValidYearMonth(mRow?.ym)) monthSet.add(mRow.ym.trim());
      }
      const available_months = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

      const stMap = new Map((states || []).map((s) => [s.yl_id, s]));
      const rkMap = new Map((rekaps || []).map((r) => [r.yl_id, r]));

      const items = (yls || []).map((yl) =>
        buildCombinedRekapItem(yl, stMap.get(yl.yl_id) || null, rkMap.get(yl.yl_id) || null)
      );

      return {
        ym: targetYm,
        available_months,
        items,
        totals: buildRekapTotals(items),
      };
    },

    async listYlKoreksi(ylId, { limit = 50, offset = 0 } = {}) {
      const yl = await this.getYlById(ylId);
      if (!yl) return null;

      const { data: st } = await supabase
        .from("bk_state")
        .select("applied_op, data")
        .eq("yl_id", ylId)
        .maybeSingle();
      const appliedOp = Number(st?.applied_op || 0);

      const { data, error, count } = await supabase
        .from("bk_koreksi")
        .select("id, yl_id, tgl, sesi, cust_id, field, value, old_value, oleh, created_at", {
          count: "exact",
        })
        .eq("yl_id", ylId)
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) throw new Error("Gagal membaca riwayat koreksi: " + error.message);

      const items = (data || []).map((k) => ({
        ...k,
        status: resolveKoreksiStatus(k, appliedOp, st),
      }));
      return { items, total: Number(count || items.length), applied_op: appliedOp };
    },

    async createKoreksi({ yl_id, tgl, sesi, cust_id, field, value, old_value, oleh }) {
      const { data, error } = await supabase
        .from("bk_koreksi")
        .insert({
          yl_id,
          tgl,
          sesi,
          cust_id,
          field,
          value,
          old_value: old_value === undefined ? null : old_value,
          oleh: oleh || "manager",
          created_at: new Date().toISOString(),
        })
        .select("id, yl_id, tgl, sesi, cust_id, field, value, old_value, oleh, created_at")
        .single();
      if (error) throw new Error("Gagal menyimpan koreksi BK: " + error.message);
      return data;
    },

    async getYlMaster(ylId) {
      const yl = await this.getYlById(ylId);
      if (!yl) return null;
      const { data, error } = await supabase
        .from("bk_master")
        .select("yl_id, data, rev, updated_at")
        .eq("yl_id", ylId)
        .maybeSingle();
      if (error) throw new Error("Gagal membaca master BK: " + error.message);
      return {
        yl: { yl_id: yl.yl_id, nama: yl.nama, area: yl.area, aktif: Boolean(yl.aktif) },
        rev: Number(data?.rev || 0),
        updated_at: data?.updated_at || null,
        data: data?.data || null,
      };
    },

    async upsertYlMaster(ylId, sanitizedData) {
      const yl = await this.getYlById(ylId);
      if (!yl) return null;
      const { data: existing, error: readErr } = await supabase
        .from("bk_master")
        .select("yl_id, data, rev, updated_at")
        .eq("yl_id", ylId)
        .maybeSingle();
      if (readErr) throw new Error("Gagal membaca master BK: " + readErr.message);

      if (
        existing &&
        canonicalJson(stripVolatileMasterFields(existing.data)) ===
          canonicalJson(stripVolatileMasterFields(sanitizedData))
      ) {
        return {
          changed: false,
          master: {
            yl_id: existing.yl_id,
            rev: Number(existing.rev || 0),
            updated_at: existing.updated_at || null,
            data: existing.data,
          },
        };
      }

      const nextRev = Number(existing?.rev || 0) + 1;
      const nowIso = new Date().toISOString();
      const { data: saved, error: saveErr } = await supabase
        .from("bk_master")
        .upsert(
          { yl_id: ylId, data: sanitizedData, rev: nextRev, updated_at: nowIso },
          { onConflict: "yl_id" }
        )
        .select("yl_id, data, rev, updated_at")
        .single();
      if (saveErr) throw new Error("Gagal menyimpan master BK: " + saveErr.message);
      return {
        changed: true,
        master: {
          yl_id: saved.yl_id,
          rev: Number(saved.rev || nextRev),
          updated_at: saved.updated_at || nowIso,
          data: saved.data,
        },
      };
    },

    async getSeragam() {
      const { data, error } = await supabase
        .from("bk_seragam")
        .select("id, v, items, updated_at")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw new Error("Gagal membaca jadwal seragam BK: " + error.message);
      return {
        id: 1,
        v: Number(data?.v || 0),
        items: data?.items && typeof data.items === "object" ? data.items : {},
        updated_at: data?.updated_at || null,
      };
    },

    async saveSeragam(cleanItems) {
      const { data: existing, error: readErr } = await supabase
        .from("bk_seragam")
        .select("id, v")
        .eq("id", 1)
        .maybeSingle();
      if (readErr) throw new Error("Gagal membaca versi seragam BK: " + readErr.message);

      const nextV = Number(existing?.v || 0) + 1;
      const nowIso = new Date().toISOString();
      const { data: saved, error: saveErr } = await supabase
        .from("bk_seragam")
        .upsert(
          { id: 1, v: nextV, items: cleanItems, updated_at: nowIso },
          { onConflict: "id" }
        )
        .select("id, v, items, updated_at")
        .single();
      if (saveErr) throw new Error("Gagal menyimpan jadwal seragam BK: " + saveErr.message);
      return {
        id: 1,
        v: Number(saved.v || nextV),
        items: saved.items && typeof saved.items === "object" ? saved.items : cleanItems,
        updated_at: saved.updated_at || nowIso,
      };
    },

    async appendAdminLog({ aksi, yl_id = null, oleh = "manager", detail = null }) {
      try {
        const { data, error } = await supabase
          .from("bk_admin_log")
          .insert({ aksi, yl_id, oleh, detail })
          .select("id, aksi, yl_id, oleh, detail, created_at")
          .maybeSingle();
        if (error) {
          console.warn("[bkAdminApi] Gagal menulis bk_admin_log:", error.message);
          return null;
        }
        return data;
      } catch (e) {
        console.warn("[bkAdminApi] Exception menulis bk_admin_log:", e?.message || e);
        return null;
      }
    },
  };
}

/**
 * Bangun Express Router untuk /api/bk-admin dengan dependency injection (mudah dites).
 */
export function createBkAdminRouter(express, { repo, getManagerPin, getJossDb, rateLimiter, onYlStateSaved, onJadwalSaved } = {}) {
  if (!repo) throw new Error("repo wajib disediakan untuk createBkAdminRouter");
  if (typeof getManagerPin !== "function") {
    throw new Error("getManagerPin wajib disediakan untuk createBkAdminRouter");
  }

  const limiter = rateLimiter || createFailRateLimiter();
  const router = express.Router();

  // Realtime: setiap perubahan admin yang berhasil mengabari HP YL terkait (atau semua YL bila perubahan umum).
  router.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      res.on("finish", () => {
        try {
          if (res.statusCode >= 400) return;
          const m = /^\/(?:yl|master)\/([^/]+)/.exec(req.path || "");
          const b = req.body && typeof req.body === "object" ? req.body : {};
          const id = m ? decodeURIComponent(m[1]) : (typeof b.yl === "string" ? b.yl : typeof b.yl_id === "string" ? b.yl_id : "");
          if (id) { bkNotifyYl(id.trim(), "admin"); bkNotifyYl("admin:" + id.trim(), "admin"); bkNotifyYl("admin:*", "admin"); } else bkNotifyAll("admin");
        } catch (e) { /* sinyal gagal tidak boleh mengganggu respons */ }
      });
    }
    next();
  });

  let lastSyncedProfileSig = "";
  let profileSyncInFlight = null;

  async function ensureProfilesSynced({ force = false } = {}) {
    if (typeof getJossDb !== "function") return;
    const db = await getJossDb();
    const list = Array.isArray(db?.ylList) ? db.ylList : [];
    const sig = list
      .map((y) => `${y?.area || ""}|${y?.kodeYl || ""}|${y?.nama || ""}|${y?.status || ""}`)
      .join(";");
    if (!force && sig === lastSyncedProfileSig) return;
    if (profileSyncInFlight) {
      await profileSyncInFlight;
      return;
    }
    profileSyncInFlight = (async () => {
      try {
        await syncBkYlsFromJossDb(repo, db, { deactivateMissing: false });
        lastSyncedProfileSig = sig;
      } finally {
        profileSyncInFlight = null;
      }
    })();
    await profileSyncInFlight;
  }

  async function resolveYlIdInRepo(requestedYlId) {
    const direct = await repo.getYlById(requestedYlId);
    if (direct) return direct.yl_id;

    await ensureProfilesSynced({ force: true });
    const afterSync = await repo.getYlById(requestedYlId);
    if (afterSync) return afterSync.yl_id;

    const allYls = await repo.listYl({});
    const reqTrim = String(requestedYlId || "").trim();
    const reqLower = reqTrim.toLowerCase();
    const isAreaStyleId = /^(?:yl[-_]?)?\d{1,3}$/i.test(reqLower);
    const strippedArea = isAreaStyleId ? reqLower.replace(/^yl[-_]?/i, "") : "";
    const reqNameKey = cleanYlDisplayName(reqTrim.replace(/_/g, " ")).toUpperCase();
    const found =
      allYls.find((x) => String(x.yl_id || "").trim().toLowerCase() === reqLower) ||
      (strippedArea
        ? allYls.find((x) => sameAreaCode(x.area, strippedArea))
        : null) ||
      (reqNameKey
        ? allYls.find((x) => cleanYlDisplayName(x.nama || "").toUpperCase() === reqNameKey)
        : null);
    return found ? found.yl_id : requestedYlId;
  }

  // Middleware autentikasi admin (managerPin dari main_db)
  router.use(async (req, res, next) => {
    const ip = getClientIp(req);
    if (limiter.isBlocked(ip)) {
      return res.status(429).json({
        ok: false,
        code: "rate_limited",
        error: "Terlalu banyak percobaan PIN gagal. Coba lagi beberapa menit lagi.",
      });
    }

    const roleRaw = String(req.headers["x-joss-role"] || "").trim().toLowerCase();
    if (roleRaw === "yl" || roleRaw === "y") {
      return res.status(403).json({
        ok: false,
        code: "forbidden",
        error: "Akses ditolak. Akun YL tidak diizinkan mengakses menu admin BK.",
      });
    }
    if (roleRaw !== "manager" && roleRaw !== "a") {
      limiter.recordFailure(ip);
      return res.status(401).json({
        ok: false,
        code: "unauthorized",
        error: "Otentikasi admin diperlukan.",
      });
    }

    const pinHeader = String(req.headers["x-joss-pin"] || "").trim();
    if (!pinHeader) {
      limiter.recordFailure(ip);
      return res.status(401).json({
        ok: false,
        code: "unauthorized",
        error: "PIN admin diperlukan.",
      });
    }

    let expectedPin = "";
    try {
      expectedPin = String(await getManagerPin() || "").trim();
    } catch {
      return res.status(500).json({
        ok: false,
        code: "auth_unavailable",
        error: "Gagal memverifikasi PIN admin.",
      });
    }

    if (!constantTimePinEqual(pinHeader, expectedPin)) {
      limiter.recordFailure(ip);
      return res.status(401).json({
        ok: false,
        code: "invalid_pin",
        error: "PIN admin salah.",
      });
    }

    limiter.reset(ip);
    req.bkAdminRole = "manager";
    next();
  });

  // ---------------------------------------------------------------------------
  // Tahap 5: sesi kerja (Mulai/Berhenti oleh admin) dan jejak perjalanan
  // ---------------------------------------------------------------------------
  const sesiSvc = typeof repo.getSesi === "function" ? createSesiService(repo) : null;
  const sesiFail = (res, e, label) => {
    const msg = String(e?.message || e || "");
    const tabelHilang = e?.code === "42P01" || e?.code === "PGRST205" || /bk_sesi|bk_jejak/.test(msg);
    console.error(`[bkAdminApi] ${label}:`, msg);
    if (tabelHilang) {
      return res.status(500).json({
        ok: false,
        code: "sesi_table_missing",
        error: "Tabel sesi/jejak belum dibuat di Supabase. Jalankan sql/003_bk_sesi_jejak.sql terlebih dahulu.",
      });
    }
    return res.status(500).json({ ok: false, code: "server_error", error: "Gagal memproses sesi kerja." });
  };
  const needSesi = (res) => {
    if (sesiSvc) return false;
    res.status(501).json({ ok: false, code: "not_implemented", error: "Penyimpanan sesi belum tersedia." });
    return true;
  };

  // GET /api/bk-admin/sesi?tgl=YYYY-MM-DD — status semua YL aktif (default hari ini WIB)
  router.get("/sesi", async (req, res) => {
    if (needSesi(res)) return;
    const tgl = req.query.tgl ? String(req.query.tgl) : wibDate();
    if (!isValidTgl(tgl)) return res.status(400).json({ ok: false, code: "bad_date", error: "Tanggal tidak valid." });
    try {
      await ensureProfilesSynced();
      const list = await repo.listYl({ aktif: true });
      const items = await sesiSvc.statusList(list, tgl);
      res.json({ ok: true, tgl, hari_ini: wibDate(), server_ms: Date.now(), items });
    } catch (e) {
      sesiFail(res, e, "GET /sesi");
    }
  });

  // POST /api/bk-admin/sesi — body: { yl_id | yl_ids[], aksi: "mulai" | "berhenti", oleh? }  (selalu untuk hari ini)
  router.post("/sesi", async (req, res) => {
    if (needSesi(res)) return;
    const body = req.body || {};
    const aksi = String(body.aksi || "");
    if (aksi !== "mulai" && aksi !== "berhenti") {
      return res.status(400).json({ ok: false, code: "bad_aksi", error: "Aksi harus mulai atau berhenti." });
    }
    const raw = Array.isArray(body.yl_ids) ? body.yl_ids : body.yl_id ? [body.yl_id] : [];
    const ids = [...new Set(raw.map((x) => String(x || "").trim()).filter(Boolean))];
    if (!ids.length || ids.length > 60 || !ids.every(isValidYlId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Daftar YL tidak valid." });
    }
    const oleh = sanitizeText(body.oleh, 60) || "manager";
    try {
      await ensureProfilesSynced();
      const hasil = [];
      for (const requested of ids) {
        const ylId = await resolveYlIdInRepo(requested);
        const yl = await repo.getYlById(ylId);
        if (!yl) { hasil.push({ yl_id: requested, ok: false, code: "not_found" }); continue; }
        if (aksi === "mulai" && yl.aktif === false) { hasil.push({ yl_id: ylId, ok: false, code: "nonaktif" }); continue; }
        const r = await sesiSvc.setCommand(ylId, aksi, oleh);
        if (r.ok && r.changed) {
          await repo.appendAdminLog({
            aksi: aksi === "mulai" ? "sesi_mulai" : "sesi_berhenti",
            yl_id: ylId,
            oleh,
            detail: { tgl: r.sesi?.tgl, rev: r.sesi?.rev },
          });
        }
        hasil.push({ yl_id: ylId, ok: !!r.ok, changed: !!r.changed, status: r.sesi?.status || null, rev: r.sesi?.rev || 0 });
      }
      res.json({ ok: true, tgl: wibDate(), hasil });
    } catch (e) {
      sesiFail(res, e, "POST /sesi");
    }
  });

  // GET /api/bk-admin/yl/:id/sesi?hari=31 — riwayat sesi per tanggal
  router.get("/yl/:id/sesi", async (req, res) => {
    if (needSesi(res)) return;
    const requested = String(req.params.id || "").trim();
    if (!isValidYlId(requested)) return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    const hari = Math.min(90, Math.max(1, Number(req.query.hari) || 31));
    try {
      const ylId = await resolveYlIdInRepo(requested);
      const dari = wibDate(Date.now() - hari * 86400000);
      const rows = await repo.listSesiRiwayat(ylId, dari);
      res.json({
        ok: true,
        yl_id: ylId,
        items: rows.map((r) => ({
          tgl: r.tgl, status: r.status, rev: Number(r.rev) || 0,
          mulai_ms: r.mulai_ms == null ? null : Number(r.mulai_ms),
          berhenti_ms: r.berhenti_ms == null ? null : Number(r.berhenti_ms),
          titik_terakhir_ms: r.last_t == null ? null : Number(r.last_t),
        })),
      });
    } catch (e) {
      sesiFail(res, e, "GET /yl/:id/sesi");
    }
  });

  // GET /api/bk-admin/yl/:id/jejak?tgl=YYYY-MM-DD — titik jejak satu hari
  router.get("/yl/:id/jejak", async (req, res) => {
    if (needSesi(res)) return;
    const requested = String(req.params.id || "").trim();
    if (!isValidYlId(requested)) return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    const tgl = req.query.tgl ? String(req.query.tgl) : wibDate();
    if (!isValidTgl(tgl)) return res.status(400).json({ ok: false, code: "bad_date", error: "Tanggal tidak valid." });
    try {
      const ylId = await resolveYlIdInRepo(requested);
      const [sesi, points] = await Promise.all([repo.getSesi(ylId, tgl), repo.listJejak(ylId, tgl)]);
      res.json({
        ok: true, yl_id: ylId, tgl,
        sesi: sesi
          ? {
              status: sesi.status, rev: Number(sesi.rev) || 0,
              mulai_ms: sesi.mulai_ms == null ? null : Number(sesi.mulai_ms),
              berhenti_ms: sesi.berhenti_ms == null ? null : Number(sesi.berhenti_ms),
            }
          : null,
        jumlah: points.length,
        points,
      });
    } catch (e) {
      sesiFail(res, e, "GET /yl/:id/jejak");
    }
  });

  // ---------------------------------------------------------------------------
  // Tahap B: jadwal kunjungan YL (diatur admin di Joss, BK hanya membaca)
  // ---------------------------------------------------------------------------
  const jadwalSvc = typeof repo.getJadwal === "function" ? createJadwalService(repo) : null;
  const jadwalFail = (res, e, label) => {
    const msg = String(e?.message || "");
    const tabelHilang = e?.code === "42P01" || e?.code === "PGRST205" || /bk_jadwal/.test(msg);
    console.error(`[bkAdminApi] ${label} error:`, msg);
    if (tabelHilang) {
      return res.status(503).json({
        ok: false,
        code: "jadwal_table_missing",
        error: "Tabel jadwal kunjungan belum dibuat di Supabase. Jalankan sql/004_bk_jadwal.sql terlebih dahulu.",
      });
    }
    return res.status(500).json({ ok: false, code: "server_error", error: "Gagal memproses jadwal kunjungan." });
  };

  // GET /api/bk-admin/jadwal — jadwal global yang berlaku untuk semua YL
  router.get("/jadwal", async (req, res) => {
    if (!jadwalSvc) return res.status(501).json({ ok: false, code: "not_implemented", error: "Penyimpanan jadwal belum tersedia." });
    try {
      await ensureProfilesSynced();
      const aktifList = await repo.listYl({ aktif: true });
      const allList = aktifList.length ? aktifList : await repo.listYl({});
      const ylIds = allList.map((y) => y.yl_id);
      let stateData = null;
      if (ylIds[0]) {
        try {
          stateData = (await repo.getYlState(ylIds[0]))?.data || null;
        } catch {
          stateData = null;
        }
      }
      const jadwal = await jadwalSvc.getGlobal(ylIds, stateData);
      res.json({ ok: true, yl_count: aktifList.length || allList.length, jadwal });
    } catch (e) {
      jadwalFail(res, e, "GET /jadwal");
    }
  });

  // PUT /api/bk-admin/jadwal — simpan jadwal yang sama untuk semua YL
  router.put("/jadwal", async (req, res) => {
    if (!jadwalSvc) return res.status(501).json({ ok: false, code: "not_implemented", error: "Penyimpanan jadwal belum tersedia." });
    const body = req.body || {};
    try {
      await ensureProfilesSynced();
      const allList = await repo.listYl({});
      const aktifList = allList.filter((y) => y.aktif !== false);
      const ylIds = allList.map((y) => y.yl_id);
      const oleh = sanitizeText(body.oleh, 60) || "manager";
      const r = await jadwalSvc.saveAll(ylIds, { cfg: body.cfg, skip: body.skip, add: body.add }, oleh);
      if (!r.ok) return res.status(400).json({ ok: false, code: r.code, error: r.error });
      await repo.appendAdminLog({
        aksi: "edit_jadwal_global",
        yl_id: ylIds[0] || null,
        oleh,
        detail: {
          rev: r.jadwal.rev,
          count: r.count,
          mode: r.jadwal.cfg.mode,
          span: r.jadwal.cfg.span,
          skip: Object.keys(r.jadwal.skip).length,
          add: Object.keys(r.jadwal.add).length,
        },
      });
      if (typeof onJadwalSaved === "function") {
        try { await onJadwalSaved({ global: true, count: r.count, jadwal: r.jadwal }); } catch {}
      }
      res.json({ ok: true, yl_count: aktifList.length || allList.length, count: r.count, jadwal: r.jadwal });
    } catch (e) {
      jadwalFail(res, e, "PUT /jadwal");
    }
  });

  // GET /api/bk-admin/yl/:id/jadwal — jadwal tersimpan (bila belum ada: cadangan dari bdCfg/bdSkip/bdAdd di salinan BK YL)
  router.get("/yl/:id/jadwal", async (req, res) => {
    if (!jadwalSvc) return res.status(501).json({ ok: false, code: "not_implemented", error: "Penyimpanan jadwal belum tersedia." });
    const requested = String(req.params.id || "").trim();
    if (!isValidYlId(requested)) return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    try {
      await ensureProfilesSynced();
      const ylId = await resolveYlIdInRepo(requested);
      const yl = await repo.getYlById(ylId);
      if (!yl) return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      let stateData = null;
      try {
        stateData = (await repo.getYlState(ylId))?.data || null;
      } catch {
        stateData = null;
      }
      res.json({ ok: true, yl_id: ylId, jadwal: await jadwalSvc.getForAdmin(ylId, stateData) });
    } catch (e) {
      jadwalFail(res, e, "GET /yl/:id/jadwal");
    }
  });

  // PUT /api/bk-admin/yl/:id/jadwal — body: { cfg, skip, add, oleh? }
  router.put("/yl/:id/jadwal", async (req, res) => {
    if (!jadwalSvc) return res.status(501).json({ ok: false, code: "not_implemented", error: "Penyimpanan jadwal belum tersedia." });
    const requested = String(req.params.id || "").trim();
    if (!isValidYlId(requested)) return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    const body = req.body || {};
    try {
      await ensureProfilesSynced();
      const ylId = await resolveYlIdInRepo(requested);
      const yl = await repo.getYlById(ylId);
      if (!yl) return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      const oleh = sanitizeText(body.oleh, 60) || "manager";
      const r = await jadwalSvc.save(ylId, { cfg: body.cfg, skip: body.skip, add: body.add }, oleh);
      if (!r.ok) return res.status(400).json({ ok: false, code: r.code, error: r.error });
      await repo.appendAdminLog({
        aksi: "edit_jadwal",
        yl_id: ylId,
        oleh,
        detail: {
          rev: r.jadwal.rev,
          mode: r.jadwal.cfg.mode,
          span: r.jadwal.cfg.span,
          skip: Object.keys(r.jadwal.skip).length,
          add: Object.keys(r.jadwal.add).length,
        },
      });
      if (typeof onJadwalSaved === "function") {
        try { await onJadwalSaved({ global: false, yl_id: ylId, jadwal: r.jadwal }); } catch {}
      }
      res.json({ ok: true, yl_id: ylId, jadwal: r.jadwal });
    } catch (e) {
      jadwalFail(res, e, "PUT /yl/:id/jadwal");
    }
  });

  // ===== PK (Product Knowledge): dibaca dari data Joss (src/lib/productKnowledgeData.ts), tidak diisi terpisah =====
  const pkSvc = typeof repo.getPk === "function" ? createPkService(repo) : null;

  // GET /api/bk-admin/pk — isi PK yang sama dengan menu Product Knowledge Joss { v, items:[{judul,isi:[]}] }
  router.get("/pk", async (req, res) => {
    if (!pkSvc) return res.status(501).json({ ok: false, code: "not_implemented", error: "PK belum tersedia." });
    try {
      res.json({ ok: true, pk: await pkSvc.get() });
    } catch (e) {
      console.error("[bk-admin] GET /pk:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat PK." });
    }
  });

  // GET /api/bk-admin/yl
  router.get("/yl", async (req, res) => {
    try {
      await ensureProfilesSynced();
      let aktifFilter;
      if (req.query.aktif === "true") aktifFilter = true;
      else if (req.query.aktif === "false") aktifFilter = false;

      const list = await repo.listYl({ aktif: aktifFilter });
      res.json({
        ok: true,
        mode: repo.mode || "memory",
        warning: repo.warning || null,
        items: list,
      });
    } catch (e) {
      console.error("[bkAdminApi] GET /yl error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat daftar YL BK." });
    }
  });

  // GET /api/bk-admin/yl/:id/state
  // Sinyal realtime untuk layar admin umum (mis. Sesi Kerja): hanya sinyal, bukan data.
  router.get("/stream", (req, res) => {
    bkOpenStream(req, res, "admin:*");
  });

  // Sinyal realtime untuk layar admin yang sedang membuka satu YL (hanya sinyal, bukan data).
  router.get("/yl/:id/stream", async (req, res) => {
    const requestedYlId = String(req.params.id || "").trim();
    if (!isValidYlId(requestedYlId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    try {
      await ensureProfilesSynced();
      const ylId = await resolveYlIdInRepo(requestedYlId);
      bkOpenStream(req, res, "admin:" + ylId);
    } catch (e) {
      console.error("[bkAdminApi] GET /yl/:id/stream error:", e?.message || e);
      if (!res.headersSent) res.status(500).json({ ok: false, code: "server_error" });
    }
  });

  router.get("/yl/:id/state", async (req, res) => {
    const requestedYlId = String(req.params.id || "").trim();
    if (!isValidYlId(requestedYlId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    try {
      await ensureProfilesSynced();
      const ylId = await resolveYlIdInRepo(requestedYlId);
      const result = await repo.getYlState(ylId);
      if (!result) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }
      // Cek ringan untuk layar admin: hanya nomor revisi (tanpa data penuh)
      if (req.query.rev_only) return res.json({ ok: true, rev: Number(result.rev || 0) });
      res.json({ ok: true, mode: repo.mode || "memory", warning: repo.warning || null, ...result });
    } catch (e) {
      console.error("[bkAdminApi] GET /yl/:id/state error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat data BK YL." });
    }
  });

  // PUT /api/bk-admin/yl/:id/state — Simpan perubahan data BK YL oleh admin
  router.put("/yl/:id/state", async (req, res) => {
    const requestedYlId = String(req.params.id || "").trim();
    if (!isValidYlId(requestedYlId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    const body = req.body || {};
    const check = sanitizeAdminBkState(body.data);
    if (!check.ok) {
      return res.status(400).json({ ok: false, code: check.code, error: check.error });
    }

    try {
      await ensureProfilesSynced();
      const ylId = await resolveYlIdInRepo(requestedYlId);
      const nowIso = new Date().toISOString();
      const rekapRows = sanitizeAdminRekapRows(body.rekap, ylId, nowIso);
      const saved = await repo.saveYlState(ylId, check.data, rekapRows);
      if (!saved) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }
      await repo.appendAdminLog({
        aksi: "edit_state",
        yl_id: ylId,
        oleh: sanitizeText(body.oleh, 60) || "manager",
        detail: { rev: saved.rev, bytes: check.bytes, rekap_months: rekapRows.map((r) => r.ym) },
      });
      if (typeof onYlStateSaved === "function") {
        try {
          const ylRow = await repo.getYlById(ylId);
          await onYlStateSaved({ yl: ylId, row: ylRow, state: check.data });
        } catch (hookErr) {
          console.warn("[bkAdminApi] onYlStateSaved hook error:", hookErr?.message || hookErr);
        }
      }
      res.json({ ok: true, rev: saved.rev, applied_op: saved.applied_op, updated_at: saved.updated_at });
    } catch (e) {
      console.error("[bkAdminApi] PUT /yl/:id/state error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal menyimpan perubahan BK YL." });
    }
  });

  // GET /api/bk-admin/plg-pjl — Data lengkap BK YL (state + rekap) untuk Rekap, RRK, KP di Joss Admin
  router.get("/plg-pjl", async (req, res) => {
    const rawYm = typeof req.query.ym === "string" ? req.query.ym.trim() : "";
    if (rawYm && !isValidYearMonth(rawYm)) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Format bulan harus YYYY-MM." });
    }
    const targetYm = rawYm || currentYearMonth();
    try {
      await ensureProfilesSynced();
      const [states, rekapRes] = await Promise.all([
        repo.listAllStates({ aktif: true }),
        repo.listAllRekap(targetYm, { aktif: true }),
      ]);
      const rkMap = new Map((rekapRes?.items || []).map((r) => [r.yl_id, r]));
      // Master Joss (realisasi/LHP, breakdown, terjual asli, BB) TIDAK ikut tersimpan di
      // bk_state.data (dibuang saat sinkron). Tanpa master ini Rata2 LHP & angka turunannya
      // di Rekap admin kosong, padahal di BK YL ada. Sertakan master per YL untuk bulan ini.
      let jossDbForMaster = null;
      if (typeof getJossDb === "function") {
        try { jossDbForMaster = await getJossDb(); } catch { jossDbForMaster = null; }
      }
      const loadMasterForMonth = async (ylId) => {
        try {
          const cur = typeof repo.getYlMaster === "function" ? await repo.getYlMaster(ylId) : null;
          const curData = cur && cur.data && typeof cur.data === "object" ? cur.data : null;
          if (curData && curData.bulan === targetYm) return { rev: Number(cur.rev || 0), data: curData };
          if (jossDbForMaster && typeof repo.getYlById === "function") {
            const ylRow = await repo.getYlById(ylId);
            if (ylRow) {
              const jadwal = await resolveJadwalForRepoYl(repo, ylId);
              const built = buildBkMasterDataForYl(jossDbForMaster, ylRow, targetYm, { jadwal });
              if (built && built.ok) return { rev: Number(cur?.rev || 0), data: built.data };
            }
          }
          return curData ? { rev: Number(cur.rev || 0), data: curData } : null;
        } catch {
          return null;
        }
      };
      const masters = await Promise.all((states || []).map((s) => loadMasterForMonth(s.yl.yl_id)));
      const items = (states || []).map((s, idx) => {
        const rk = rkMap.get(s.yl.yl_id) || null;
        return {
          master: masters[idx] || null,
          yl_id: s.yl.yl_id,
          nama: s.yl.nama,
          area: s.yl.area,
          aktif: Boolean(s.yl.aktif),
          rev: s.rev,
          updated_at: s.updated_at,
          state_data: s.data,
          rekap: rk,
        };
      });
      res.json({
        ok: true,
        mode: repo.mode || "memory",
        warning: repo.warning || null,
        ym: targetYm,
        available_months: rekapRes?.available_months || [targetYm],
        items,
      });
    } catch (e) {
      console.error("[bkAdminApi] GET /plg-pjl error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat data PLG & PJL dari BK." });
    }
  });

  // GET /api/bk-admin/yl/:id/rekap
  router.get("/yl/:id/rekap", async (req, res) => {
    const ylId = String(req.params.id || "").trim();
    if (!isValidYlId(ylId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    const rawLimit = parseInt(String(req.query.limit || "6"), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 12) : 6;
    try {
      const rows = await repo.listYlRekap(ylId, limit);
      if (rows === null) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }
      res.json({ ok: true, items: rows });
    } catch (e) {
      console.error("[bkAdminApi] GET /yl/:id/rekap error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat rekap BK YL." });
    }
  });

  // GET /api/bk-admin/yl/:id/koreksi
  router.get("/yl/:id/koreksi", async (req, res) => {
    const ylId = String(req.params.id || "").trim();
    if (!isValidYlId(ylId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    const rawLimit = parseInt(String(req.query.limit || "50"), 10);
    const rawOffset = parseInt(String(req.query.offset || "0"), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;
    try {
      const result = await repo.listYlKoreksi(ylId, { limit, offset });
      if (result === null) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }
      res.json({ ok: true, ...result, limit, offset });
    } catch (e) {
      console.error("[bkAdminApi] GET /yl/:id/koreksi error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat riwayat koreksi." });
    }
  });

  // POST /api/bk-admin/yl — Daftarkan YL baru atau ubah nama/area YL yang ada
  router.post("/yl", async (req, res) => {
    const body = req.body || {};
    const ylId = sanitizeText(body.yl_id, 40);
    const nama = sanitizeText(body.nama, 100);
    const area = sanitizeText(body.area, 40);
    const aktif = typeof body.aktif === "boolean" ? body.aktif : undefined;

    if (!isValidYlId(ylId)) {
      return res.status(400).json({
        ok: false,
        code: "invalid_input",
        error: "Kode YL wajib 2-40 karakter (huruf, angka, tanda hubung, atau garis bawah).",
      });
    }
    if (!nama || nama.length < 2) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Nama YL wajib diisi." });
    }
    if (!area) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Area YL wajib diisi." });
    }

    try {
      const existing = await repo.getYlById(ylId);
      const plainToken = existing ? null : generateYlToken();
      const tokenHash = plainToken ? hashToken(plainToken) : undefined;

      const { row, created } = await repo.upsertYl({
        yl_id: ylId,
        nama,
        area,
        token_hash: tokenHash,
        aktif,
      });

      if (created && jadwalSvc && typeof repo.getAnyJadwal === "function") {
        try {
          const globalJadwal = await repo.getAnyJadwal();
          if (globalJadwal) {
            await jadwalSvc.save(ylId, { cfg: globalJadwal.cfg, skip: globalJadwal.skip, add: globalJadwal.add }, "manager");
          }
        } catch {
          /* abaikan bila tabel bk_jadwal belum dibuat */
        }
      }

      await repo.appendAdminLog({
        aksi: created ? "daftar_yl" : "ubah_yl",
        yl_id: ylId,
        oleh: "manager",
        detail: { nama, area, ...(typeof aktif === "boolean" ? { aktif } : {}) },
      });

      res.status(created ? 201 : 200).json({
        ok: true,
        created,
        yl: {
          yl_id: row.yl_id,
          nama: row.nama,
          area: row.area,
          aktif: Boolean(row.aktif),
          created_at: row.created_at || null,
        },
        ...(plainToken ? { token: plainToken } : {}),
      });
    } catch (e) {
      console.error("[bkAdminApi] POST /yl error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal menyimpan data YL." });
    }
  });

  // POST /api/bk-admin/yl/:id/token — Reset token YL (token tampil sekali saja)
  router.post("/yl/:id/token", async (req, res) => {
    const ylId = String(req.params.id || "").trim();
    if (!isValidYlId(ylId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    try {
      const existing = await repo.getYlById(ylId);
      if (!existing) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }
      const plainToken = generateYlToken();
      const tokenHash = hashToken(plainToken);
      const updated = await repo.updateYlToken(ylId, tokenHash);
      if (!updated) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }

      await repo.appendAdminLog({
        aksi: "reset_token",
        yl_id: ylId,
        oleh: "manager",
        detail: { nama: updated.nama, area: updated.area },
      });

      res.json({
        ok: true,
        yl_id: updated.yl_id,
        token: plainToken,
      });
    } catch (e) {
      console.error("[bkAdminApi] POST /yl/:id/token error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal mereset token YL." });
    }
  });

  // POST /api/bk-admin/yl/:id/aktif — Aktifkan / nonaktifkan YL
  router.post("/yl/:id/aktif", async (req, res) => {
    const ylId = String(req.params.id || "").trim();
    if (!isValidYlId(ylId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    const { aktif } = req.body || {};
    if (typeof aktif !== "boolean") {
      return res.status(400).json({
        ok: false,
        code: "invalid_input",
        error: "Field 'aktif' wajib berupa boolean (true/false).",
      });
    }
    try {
      const updated = await repo.updateYlAktif(ylId, aktif);
      if (!updated) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }

      await repo.appendAdminLog({
        aksi: aktif ? "aktifkan_yl" : "nonaktifkan_yl",
        yl_id: ylId,
        oleh: "manager",
        detail: { aktif },
      });

      res.json({
        ok: true,
        yl_id: updated.yl_id,
        aktif: Boolean(updated.aktif),
      });
    } catch (e) {
      console.error("[bkAdminApi] POST /yl/:id/aktif error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal mengubah status aktif YL." });
    }
  });

  // POST /api/bk-admin/koreksi — Antrekan koreksi transaksi BK (admin saja)
  router.post("/koreksi", async (req, res) => {
    const body = req.body || {};
    const ylId = sanitizeText(body.yl ?? body.yl_id, 40);
    const tgl = typeof body.tgl === "string" ? body.tgl.trim() : "";
    const sesi = typeof body.sesi === "string" ? body.sesi.trim() : "";
    const custId = sanitizeText(body.cust_id, 80);
    const field = typeof body.field === "string" ? body.field.trim() : "";
    const oleh = sanitizeText(body.oleh, 60) || "manager";

    if (!isValidYlId(ylId)) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Kode YL tidak valid." });
    }
    if (!isValidIsoDate(tgl)) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Tanggal tidak valid (gunakan YYYY-MM-DD)." });
    }
    if (sesi !== "Pagi" && sesi !== "Sore") {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Sesi harus 'Pagi' atau 'Sore'." });
    }
    if (!custId) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "cust_id wajib diisi." });
    }
    if (!ALLOWED_KOREKSI_FIELDS.has(field)) {
      return res.status(400).json({
        ok: false,
        code: "invalid_field",
        error: "Field koreksi hanya mendukung tx.OM, tx.OS, tx.YO, tx.YT, atau st.",
      });
    }

    const parsedVal = parseKoreksiValue(field, body.value);
    if (!parsedVal.ok) {
      return res.status(400).json({ ok: false, code: "invalid_value", error: parsedVal.error });
    }

    try {
      const stateRow = await repo.getYlState(ylId);
      if (!stateRow) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }

      const targetCheck = validateKoreksiTargetInState(stateRow, {
        tgl,
        sesi,
        cust_id: custId,
        field,
      });
      if (!targetCheck.ok) {
        return res.status(400).json({ ok: false, code: targetCheck.code, error: targetCheck.error });
      }

      const oldValue = sanitizeOldValue(field, body.old_value, targetCheck.currentValue);

      const koreksi = await repo.createKoreksi({
        yl_id: ylId,
        tgl,
        sesi,
        cust_id: custId,
        field,
        value: parsedVal.value,
        old_value: oldValue,
        oleh,
      });

      await repo.appendAdminLog({
        aksi: "koreksi",
        yl_id: ylId,
        oleh,
        detail: {
          koreksi_id: koreksi.id,
          tgl,
          sesi,
          cust_id: custId,
          field,
          old_value: oldValue,
          value: parsedVal.value,
        },
      });

      res.status(201).json({
        ok: true,
        koreksi: {
          ...koreksi,
          status: "menunggu",
        },
      });
    } catch (e) {
      console.error("[bkAdminApi] POST /koreksi error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal menyimpan koreksi transaksi BK." });
    }
  });

  // GET /api/bk-admin/yl/:id/master — Baca data master BK terakhir untuk YL ini (atau bangun langsung untuk ?bulan=YYYY-MM)
  router.get("/yl/:id/master", async (req, res) => {
    const requestedYlId = String(req.params.id || "").trim();
    if (!isValidYlId(requestedYlId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    const reqBulan = typeof req.query.bulan === "string" && isValidYearMonth(req.query.bulan)
      ? req.query.bulan.trim()
      : null;
    try {
      await ensureProfilesSynced();
      const ylId = await resolveYlIdInRepo(requestedYlId);
      let result = await repo.getYlMaster(ylId);
      if (!result) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }
      if (typeof getJossDb === "function") {
        const hasMasterContent = (d) =>
          Boolean(
            d &&
              ((Number(d?.breakdown?.total?.sum) || 0) > 0 ||
                (Number(d?.realisasi?.total?.sum) || 0) > 0 ||
                (Number(d?.terjual_asli?.total?.sum) || 0) > 0 ||
                (Number(d?.bb?.total?.sum) || 0) > 0 ||
                (Number(d?.target?.target) || 0) > 0 ||
                (d?.pdm_hari_ini?.days && Object.keys(d.pdm_hari_ini.days).length > 0))
          );
        const curData = result.data && typeof result.data === "object" ? result.data : null;
        const curEmpty = !curData || Number(result.rev || 0) === 0 || !hasMasterContent(curData);
        const needForMonth = Boolean(reqBulan && curData?.bulan !== reqBulan);
        if (needForMonth || curEmpty) {
          const [db, ylRow, jadwal] = await Promise.all([getJossDb(), repo.getYlById(ylId), resolveJadwalForRepoYl(repo, ylId)]);
          if (db && ylRow) {
            const targetMonth = reqBulan || curData?.bulan || currentYearMonth();
            const built = buildBkMasterDataForYl(db, ylRow, targetMonth, { jadwal });
            if (built.ok) {
              if (!needForMonth && hasMasterContent(built.data)) {
                const saved = await repo.upsertYlMaster(ylId, built.data);
                if (saved?.master) {
                  result = {
                    yl_id: ylId,
                    rev: Number(saved.master.rev || 0),
                    updated_at: saved.master.updated_at || null,
                    data: saved.master.data,
                  };
                }
              } else if (needForMonth) {
                result = {
                  yl_id: ylId,
                  rev: Number(result.rev || 0),
                  updated_at: result.updated_at || null,
                  data: built.data,
                };
              }
            }
          }
        }
      }
      res.json({ ok: true, mode: repo.mode || "memory", warning: repo.warning || null, ...result });
    } catch (e) {
      console.error("[bkAdminApi] GET /yl/:id/master error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat master BK YL." });
    }
  });

  // GET /api/bk-admin/rekap?ym=YYYY-MM — Perbandingan rekap semua YL per bulan (ringan, tanpa bk_state.data)
  router.get("/rekap", async (req, res) => {
    const rawYm = req.query.ym ?? req.query.bulan;
    const ym = rawYm !== undefined ? String(rawYm).trim() : currentYearMonth();
    if (!isValidYearMonth(ym)) {
      return res.status(400).json({
        ok: false,
        code: "invalid_input",
        error: "Format bulan rekap harus YYYY-MM.",
      });
    }

    let aktifFilter;
    if (req.query.aktif === "true") aktifFilter = true;
    else if (req.query.aktif === "false") aktifFilter = false;

    try {
      await ensureProfilesSynced();
      const result = await repo.listAllRekap(ym, { aktif: aktifFilter });
      res.json({
        ok: true,
        mode: repo.mode || "memory",
        warning: repo.warning || null,
        ...result,
      });
    } catch (e) {
      console.error("[bkAdminApi] GET /rekap error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat perbandingan rekap semua YL." });
    }
  });

  // GET /api/bk-admin/seragam — Baca jadwal seragam global (teks per tanggal)
  router.get("/seragam", async (_req, res) => {
    try {
      const seragam = await repo.getSeragam();
      res.json({
        ok: true,
        mode: repo.mode || "memory",
        warning: repo.warning || null,
        seragam,
      });
    } catch (e) {
      console.error("[bkAdminApi] GET /seragam error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal memuat jadwal seragam BK." });
    }
  });

  // PUT /api/bk-admin/seragam — Simpan jadwal seragam global (v naik +1 tiap simpan, items diganti utuh, tanpa foto)
  router.put("/seragam", async (req, res) => {
    const body = req.body || {};
    const rawItems = body.items;
    const oleh = sanitizeText(body.oleh, 60) || "manager";

    if (!rawItems || typeof rawItems !== "object" || Array.isArray(rawItems)) {
      return res.status(400).json({
        ok: false,
        code: "invalid_input",
        error: "Field 'items' wajib berupa objek pasangan tanggal (YYYY-MM-DD) dan nama seragam.",
      });
    }

    const keys = Object.keys(rawItems);
    if (keys.length > 180) {
      return res.status(400).json({
        ok: false,
        code: "invalid_input",
        error: "Maksimal 180 tanggal per simpan jadwal seragam.",
      });
    }

    const cleanItems = {};
    for (const rawDate of keys.sort()) {
      const dateStr = String(rawDate || "").trim();
      if (!isValidIsoDate(dateStr)) {
        return res.status(400).json({
          ok: false,
          code: "invalid_date",
          error: `Tanggal '${dateStr}' tidak valid (gunakan YYYY-MM-DD).`,
        });
      }
      const rawVal = rawItems[rawDate];
      if (typeof rawVal !== "string") {
        return res.status(400).json({
          ok: false,
          code: "invalid_input",
          error: `Nilai seragam pada tanggal ${dateStr} harus berupa teks.`,
        });
      }
      if (/^\s*(?:data:|https?:\/\/)/i.test(rawVal)) {
        return res.status(400).json({
          ok: false,
          code: "invalid_input",
          error: "Jadwal seragam BK hanya berupa teks singkat per tanggal, tanpa foto atau URL.",
        });
      }
      const label = sanitizeText(rawVal, 60);
      if (label) {
        cleanItems[dateStr] = label;
      }
    }

    try {
      const saved = await repo.saveSeragam(cleanItems);
      await repo.appendAdminLog({
        aksi: "update_seragam",
        yl_id: null,
        oleh,
        detail: {
          v: saved.v,
          count: Object.keys(cleanItems).length,
        },
      });
      res.json({
        ok: true,
        seragam: saved,
      });
    } catch (e) {
      console.error("[bkAdminApi] PUT /seragam error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal menyimpan jadwal seragam BK." });
    }
  });

  // PUT /api/bk-admin/master/:id — Perbarui bk_master.data (rev hanya naik bila isi berubah)
  router.put("/master/:id", async (req, res) => {
    const ylId = String(req.params.id || "").trim();
    if (!isValidYlId(ylId)) {
      return res.status(400).json({ ok: false, code: "invalid_id", error: "Kode YL tidak valid." });
    }
    const body = req.body || {};
    const oleh = sanitizeText(body.oleh, 60) || "manager";
    const bulan = isValidYearMonth(body.bulan) ? body.bulan.trim() : currentYearMonth();
    if (body.bulan !== undefined && !isValidYearMonth(body.bulan)) {
      return res.status(400).json({ ok: false, code: "invalid_input", error: "Format bulan harus YYYY-MM." });
    }

    try {
      const yl = await repo.getYlById(ylId);
      if (!yl) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }

      let candidate = null;
      if (body.data !== undefined) {
        candidate = sanitizeBkMasterData(body.data, bulan);
      } else if (typeof getJossDb === "function") {
        const [jossDb, jadwal] = await Promise.all([getJossDb(), resolveJadwalForRepoYl(repo, ylId)]);
        candidate = buildBkMasterDataForYl(jossDb || {}, yl, bulan, { jadwal });
      } else {
        return res.status(400).json({
          ok: false,
          code: "invalid_input",
          error: "Payload 'data' master wajib disertakan.",
        });
      }

      if (!candidate.ok) {
        return res.status(400).json({ ok: false, code: candidate.code, error: candidate.error });
      }

      const saved = await repo.upsertYlMaster(ylId, candidate.data);
      if (!saved) {
        return res.status(404).json({ ok: false, code: "not_found", error: "YL tidak ditemukan." });
      }

      if (saved.changed) {
        await repo.appendAdminLog({
          aksi: "update_master",
          yl_id: ylId,
          oleh,
          detail: {
            rev: saved.master.rev,
            bulan: candidate.data.bulan,
            bytes: candidate.bytes,
          },
        });
      }

      res.json({
        ok: true,
        changed: saved.changed,
        rev: saved.master.rev,
        updated_at: saved.master.updated_at,
        data: saved.master.data,
      });
    } catch (e) {
      console.error("[bkAdminApi] PUT /master/:id error:", e?.message || e);
      res.status(500).json({ ok: false, code: "server_error", error: "Gagal menyimpan data master BK." });
    }
  });

  return router;
}

export async function syncBkYlsFromJossDb(
  repo,
  db,
  { deactivateMissing = false } = {}
) {
  if (!repo || !db) return { total: 0, created: 0, updated: 0 };
  const ylList = Array.isArray(db.ylList) ? db.ylList : [];
  if (ylList.length === 0) return { total: 0, created: 0, updated: 0 };

  const existingList = await repo.listYl({});
  const matchedIds = new Set();
  let created = 0;
  let updated = 0;

  for (const y of ylList) {
    if (!y) continue;
    const rawArea = sanitizeText(y.area || areaPrefixFromName(y.nama || "") || "", 40);
    const cleanNama = sanitizeText(cleanYlDisplayName(y.nama || "") || y.nama || "", 100);
    if (!cleanNama && !rawArea) continue;

    const rawKode = sanitizeText(y.kodeYl || "", 40);
    const statusStr = String(y.status || "").trim().toLowerCase();
    const isAktif = statusStr !== "resign" && statusStr !== "off";

    const match =
      (isValidYlId(rawKode)
        ? existingList.find(
            (x) =>
              !matchedIds.has(x.yl_id) &&
              String(x.yl_id || "").trim().toLowerCase() === rawKode.toLowerCase()
          )
        : null) ||
      (rawArea
        ? existingList.find(
            (x) =>
              !matchedIds.has(x.yl_id) &&
              (sameAreaCode(x.area, rawArea) ||
                String(x.yl_id || "").trim().toLowerCase() === rawArea.toLowerCase() ||
                String(x.yl_id || "").trim().toLowerCase() === `yl_${rawArea.toLowerCase()}` ||
                String(x.yl_id || "").trim().toLowerCase() === `yl-${rawArea.toLowerCase()}`)
          )
        : null) ||
      (cleanNama
        ? existingList.find(
            (x) =>
              !matchedIds.has(x.yl_id) &&
              cleanYlDisplayName(x.nama || "").toLowerCase() === cleanNama.toLowerCase()
          )
        : null);

    if (match) {
      matchedIds.add(match.yl_id);
      const nextNama = cleanNama || match.nama;
      const nextArea = rawArea || match.area || match.yl_id;
      if (
        match.nama !== nextNama ||
        match.area !== nextArea ||
        Boolean(match.aktif) !== isAktif
      ) {
        await repo.upsertYl({
          yl_id: match.yl_id,
          nama: nextNama,
          area: nextArea,
          aktif: isAktif,
        });
        match.nama = nextNama;
        match.area = nextArea;
        match.aktif = isAktif;
        updated += 1;
      }
      continue;
    }

    if (!isAktif) continue;

    let targetYlId = "";
    if (isValidYlId(rawKode)) {
      targetYlId = rawKode;
    } else if (rawArea && isValidYlId(`YL_${rawArea}`)) {
      targetYlId = `YL_${rawArea}`;
    } else {
      const slug = cleanNama
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 32);
      targetYlId = slug && isValidYlId(slug) ? slug : `YL_${Date.now()}`;
    }

    if (existingList.some((x) => String(x.yl_id || "").toLowerCase() === targetYlId.toLowerCase())) {
      const suffix = rawArea && isValidYlId(`${targetYlId}_${rawArea}`) ? `_${rawArea}` : `_${created + 1}`;
      targetYlId = `${targetYlId.slice(0, 32)}${suffix}`;
    }

    const tokenHash = hashToken(generateYlToken());
    const { row } = await repo.upsertYl({
      yl_id: targetYlId,
      nama: cleanNama || targetYlId,
      area: rawArea || targetYlId,
      token_hash: tokenHash,
      aktif: true,
    });
    existingList.push({
      yl_id: row.yl_id,
      nama: row.nama,
      area: row.area,
      aktif: true,
    });
    matchedIds.add(row.yl_id);
    created += 1;
  }

  if (deactivateMissing && ylList.length > 0) {
    for (const ex of existingList) {
      if (!matchedIds.has(ex.yl_id) && ex.aktif) {
        await repo.updateYlAktif(ex.yl_id, false);
        updated += 1;
      }
    }
  }

  return { total: ylList.length, created, updated };
}

export async function syncBkMastersForDb(
  repo,
  db,
  { bulan = currentYearMonth(), areas = null, oleh = "auto_joss" } = {}
) {
  if (!repo || !db) return { synced: 0, changed: 0 };
  const month = isValidYearMonth(bulan) ? bulan.trim() : currentYearMonth();
  const yls = await repo.listYl({ aktif: true });
  if (!Array.isArray(yls) || yls.length === 0) return { synced: 0, changed: 0 };

  const areaFilters = Array.isArray(areas) && areas.length > 0 ? areas : null;
  let synced = 0;
  let changed = 0;

  for (const yl of yls) {
    if (areaFilters) {
      const jossYl = matchJossYlRow(db, yl);
      const effArea = jossYl?.area || yl.area || yl.yl_id;
      const matches = areaFilters.some(
        (a) => sameAreaCode(a, effArea) || sameAreaCode(a, yl.area) || sameAreaCode(a, yl.yl_id)
      );
      if (!matches) continue;
    }

    const jadwal = await resolveJadwalForRepoYl(repo, yl.yl_id);
    const built = buildBkMasterDataForYl(db, yl, month, { jadwal });
    if (!built.ok) continue;
    const saved = await repo.upsertYlMaster(yl.yl_id, built.data);
    if (!saved) continue;
    synced += 1;
    if (saved.changed) {
      changed += 1;
      await repo.appendAdminLog({
        aksi: "update_master",
        yl_id: yl.yl_id,
        oleh: sanitizeText(oleh, 60) || "auto_joss",
        detail: {
          rev: saved.master.rev,
          bulan: built.data.bulan,
          bytes: built.bytes,
        },
      });
    }
  }
  return { synced, changed };
}

const CORE_BK_TABLE_PROBES = [
  { table: "bk_yl", col: "yl_id" },
  { table: "bk_state", col: "yl_id" },
  { table: "bk_rekap", col: "yl_id" },
  { table: "bk_koreksi", col: "id" },
  { table: "bk_master", col: "yl_id" },
  { table: "bk_seragam", col: "id" },
];

export function isMissingTableError(err) {
  if (!err) return false;
  const code = String(err.code || "").trim();
  if (code === "42P01" || code === "PGRST205") return true;
  const msg = String(err.message || "");
  return /schema cache/i.test(msg) || /does not exist/i.test(msg);
}

/**
 * Pasang /api/bk-admin di server Express.
 * Otomatis memakai Supabase bila SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SERVICE_KEY terisi
 * serta tabel inti BK (bk_yl, dll) sudah tersedia; bila belum, memakai mode memori dengan peringatan jelas.
 */
export async function mountBkAdminApi(app, express, options = {}) {
  let repo = options.repo || null;
  const makeMemoryRepo = async () => {
    const r = createMemoryBkAdminRepo();
    const ps = typeof options.persistStore === "function" ? options.persistStore() : options.persistStore;
    if (ps) {
      try {
        await attachBkPersistence(r, ps);
      } catch (e) {
        console.error("[bkAdminApi] Gagal memakai penyimpanan permanen app_store, tetap mode memori:", e?.message || e);
      }
    }
    return r;
  };
  _tbDbGetter = typeof options.getJossDb === "function" ? options.getJossDb : null;

  if (!repo) {
    let sbClient = options.supabaseClient || null;
    if (!sbClient) {
      const sbUrl = formatSupabaseUrl(process.env.SUPABASE_URL || "");
      const sbServiceKey = String(
        process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || ""
      ).trim();

      if (isValidHttpUrl(sbUrl) && sbServiceKey) {
        sbClient = createClient(sbUrl, sbServiceKey, {
          auth: { persistSession: false },
        });
      }
    }

    if (sbClient) {
      const missingTables = [];
      if (!options.skipTableCheck) {
        try {
          const checks = await Promise.all(
            CORE_BK_TABLE_PROBES.map(async ({ table, col }) => {
              const { error } = await sbClient.from(table).select(col).limit(1);
              return { table, error };
            })
          );
          for (const check of checks) {
            if (check.error && isMissingTableError(check.error)) {
              missingTables.push(check.table);
            }
          }
        } catch (probeErr) {
          console.warn("[bkAdminApi] Gagal memeriksa tabel Supabase BK:", probeErr?.message || probeErr);
        }
      }

      if (missingTables.length > 0) {
        const warningMsg = `Tabel Supabase (${missingTables.join(", ")}) belum dibuat — memakai mode memori sementara. Jalankan sql/001_bk_schema.sql di SQL Editor Supabase.`;
        repo = await makeMemoryRepo();
        if (!repo.persisted) repo.warning = warningMsg;
        console.warn(`[bkAdminApi] ${warningMsg}`);
      } else {
        repo = createSupabaseBkAdminRepo(sbClient);
        console.log("[bkAdminApi] Menggunakan database Supabase (service key).");
      }
    } else {
      repo = await makeMemoryRepo();
      if (!repo.persisted) console.warn(`[bkAdminApi] ${MEMORY_MODE_WARNING} (SUPABASE_URL / SUPABASE_SERVICE_KEY belum diisi).`);
    }
  }

  const getManagerPin =
    options.getManagerPin ||
    (() => String(process.env.MANAGER_PIN || "1111"));

  const router = createBkAdminRouter(express, {
    repo,
    getManagerPin,
    getJossDb: options.getJossDb,
    rateLimiter: options.rateLimiter,
    onYlStateSaved: options.onYlStateSaved,
    onJadwalSaved: options.onJadwalSaved,
  });

  app.use("/api/bk-admin", express.json({ limit: "3mb" }), router);

  // Retensi jejak: hapus titik lebih lama dari N hari (default 60; 0 = simpan selamanya). Hanya tabel bk_jejak.
  const retensiHari = Number(process.env.BK_JEJAK_RETENSI_HARI ?? 60);
  if (retensiHari > 0 && typeof repo.purgeJejakLama === "function" && repo.mode !== "memory") {
    const purge = async () => {
      try {
        const n = await repo.purgeJejakLama(wibDate(Date.now() - retensiHari * 86400000));
        if (n > 0) console.log(`[bkAdminApi] Jejak lebih dari ${retensiHari} hari dibersihkan: ${n} titik.`);
      } catch (e) {
        console.warn("[bkAdminApi] Pembersihan jejak dilewati:", e?.message || e);
      }
    };
    const t0 = setTimeout(purge, 60_000);
    const t1 = setInterval(purge, 24 * 3600 * 1000);
    t0.unref?.();
    t1.unref?.();
  }
  return {
    repo,
    bkApiRepo: typeof repo.asBkApiRepo === "function" ? repo.asBkApiRepo() : null,
    router,
    syncYlsFromDb: (db, opts) => syncBkYlsFromJossDb(repo, db, opts),
    syncMastersForDb: (db, opts) => syncBkMastersForDb(repo, db, opts),
    computeMetricsForMonth: (ym, opts) => computeBkMetricsForMonth(repo, ym, opts),
    computeDailyEvalForYl: (ym, opts) => computeBkDailyEvalForYl(repo, ym, opts),
    computeDailyEvalAll: (ym) => computeBkDailyEvalAll(repo, ym),
    computeTeamEval: (ym) => computeBkTeamEval(repo, ym),
  };
}
