// Breakdown (rencana) bersama antara admin (Joss) dan YL (BK): yang TERAKHIR disimpan menang.
// Modul murni tanpa dependensi supaya bisa dites tanpa server.

function normAreaDigits(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return '';
  return d.slice(-2).padStart(2, '0');
}

function toNonNegInt(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(10_000_000, Math.round(n));
}

/**
 * Memasukkan rencana yang diisi YL di BK (state.bd + state.bdAt) ke data Joss (db.breakdownPlan)
 * hanya untuk tanggal yang waktu simpannya LEBIH BARU dari waktu simpan admin (db.breakdownPlanAt).
 * Rencana kosong dari BK tidak pernah menghapus rencana admin. Mengubah `db` langsung; tidak menyimpan.
 * @param {object} db data Joss
 * @param {string} area kode area YL (kunci breakdown di Joss)
 * @param {object} bkState state BK dari HP
 * @returns {{changed:boolean, months:string[], dates:string[]}}
 */
export function foldBkPlanIntoJossDb(db, area, bkState) {
  const out = { changed: false, months: [], dates: [] };
  const bd = bkState && typeof bkState.bd === 'object' && bkState.bd ? bkState.bd : null;
  const bdAt = bkState && typeof bkState.bdAt === 'object' && bkState.bdAt ? bkState.bdAt : null;
  const ar = String(area ?? '').trim();
  if (!db || !bd || !bdAt || !ar) return out;
  const months = new Set();
  const n = normAreaDigits(ar);
  const findAreaKey = (bucket) => {
    if (!bucket || typeof bucket !== 'object') return null;
    for (const k of Object.keys(bucket)) {
      if (k === ar || (n && normAreaDigits(k) === n)) return k;
    }
    return null;
  };
  for (const dateKey of Object.keys(bdAt).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const at = Math.round(Number(bdAt[dateKey]));
    if (!Number.isFinite(at) || at <= 0) continue;
    const q = bd[dateKey];
    if (!q || typeof q !== 'object') continue;
    const nv = { yo: toNonNegInt(q.YO), om: toNonNegInt(q.OM), os: toNonNegInt(q.OS), yt: toNonNegInt(q.YT) };
    if (nv.yo + nv.om + nv.os + nv.yt <= 0) continue;
    const month = dateKey.slice(0, 7);
    const day = String(parseInt(dateKey.slice(8), 10));
    const areaKey = findAreaKey(db.breakdownPlan?.[month]) || findAreaKey(db.breakdownPlanAtArea?.[month]) || ar;
    const areaAtMap = db.breakdownPlanAtArea?.[month]?.[areaKey];
    const hasAreaAt = areaAtMap && typeof areaAtMap === 'object' && Object.prototype.hasOwnProperty.call(areaAtMap, day);
    const admAt = hasAreaAt
      ? (Number(areaAtMap[day]) || 0)
      : (db.breakdownPlanAtArea?.[month] && Object.keys(db.breakdownPlanAtArea[month]).length > 0 && areaAtMap
          ? 0
          : (Number(db.breakdownPlanAt?.[month]?.[day]) || 0));
    if (at <= admAt) continue; // admin lebih baru (atau sama): admin menang
    if (!db.breakdownPlan || typeof db.breakdownPlan !== 'object') db.breakdownPlan = {};
    if (!db.breakdownPlan[month] || typeof db.breakdownPlan[month] !== 'object') db.breakdownPlan[month] = {};
    const slot = db.breakdownPlan[month][areaKey] || { pembagiTanggal: 25, days: {} };
    if (!slot.days || typeof slot.days !== 'object') slot.days = {};
    const cur = slot.days[day] || {};
    const same = toNonNegInt(cur.yo) === nv.yo && toNonNegInt(cur.om) === nv.om && toNonNegInt(cur.os) === nv.os && toNonNegInt(cur.yt) === nv.yt;
    if (same) continue; // isi sama: tidak perlu menulis ulang (mencegah putaran sinkron)
    slot.days[day] = nv;
    db.breakdownPlan[month][areaKey] = slot;
    if (!db.breakdownPlanAt || typeof db.breakdownPlanAt !== 'object') db.breakdownPlanAt = {};
    if (!db.breakdownPlanAt[month] || typeof db.breakdownPlanAt[month] !== 'object') db.breakdownPlanAt[month] = {};
    db.breakdownPlanAt[month][day] = at;
    if (!db.breakdownPlanAtArea || typeof db.breakdownPlanAtArea !== 'object') db.breakdownPlanAtArea = {};
    if (!db.breakdownPlanAtArea[month] || typeof db.breakdownPlanAtArea[month] !== 'object') db.breakdownPlanAtArea[month] = {};
    if (!db.breakdownPlanAtArea[month][areaKey] || typeof db.breakdownPlanAtArea[month][areaKey] !== 'object') db.breakdownPlanAtArea[month][areaKey] = {};
    db.breakdownPlanAtArea[month][areaKey][day] = at;
    months.add(month);
    out.dates.push(dateKey);
  }
  out.months = [...months];
  out.changed = out.dates.length > 0;
  return out;
}

const PROD_KEYS = ['YO', 'OM', 'OS', 'YT'];
const prodVal = (o, k) => toNonNegInt(o && (o[k] ?? o[k.toLowerCase()]));
const prodSum = (o) => PROD_KEYS.reduce((s, k) => s + prodVal(o, k), 0);
const prodCopy = (o) => ({ YO: prodVal(o, 'YO'), OM: prodVal(o, 'OM'), OS: prodVal(o, 'OS'), YT: prodVal(o, 'YT') });

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SCHEDULE_PRESET_DAYS = {
  center: [1, 2, 3, 4, 5, 6],
  ganjil: [1, 3, 5],
  genap: [2, 4, 6],
};

function addDaysIsoUtc(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function dowUtc(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Mencari tanggal kunjungan berikutnya setelah `dateStr` (YYYY-MM-DD) berdasarkan jadwal YL
 * ({ cfg: { mode, span, days }, skip, add }), termasuk melintasi batas bulan (maks 31 hari).
 */
export function nextScheduledVisitDate(dateStr, jadwal = null, extraFutureDates = null) {
  if (typeof dateStr !== 'string' || !ISO_DATE_RE.test(dateStr)) return null;
  const rawCfg = (jadwal && typeof jadwal === 'object' && jadwal.cfg && typeof jadwal.cfg === 'object')
    ? jadwal.cfg
    : (jadwal && typeof jadwal === 'object' && typeof jadwal.mode === 'string' ? jadwal : {});
  const mode = typeof rawCfg.mode === 'string' && rawCfg.mode ? rawCfg.mode : 'ganjil';
  const skip = (jadwal && typeof jadwal.skip === 'object' && jadwal.skip) ? jadwal.skip : {};
  const add = (jadwal && typeof jadwal.add === 'object' && jadwal.add) ? jadwal.add : {};

  if (mode === 'manual') {
    if (Array.isArray(rawCfg.days) && rawCfg.days.length > 0) {
      for (let k = 1; k <= 31; k++) {
        const d = addDaysIsoUtc(dateStr, k);
        if (add[d]) return d;
        if (skip[d]) continue;
        if (rawCfg.days.includes(dowUtc(d))) return d;
      }
    }
    const candidates = new Set();
    for (const k of Object.keys(add)) {
      if (add[k] && ISO_DATE_RE.test(k) && k > dateStr) candidates.add(k);
    }
    if (extraFutureDates) {
      for (const k of extraFutureDates) {
        if (typeof k === 'string' && ISO_DATE_RE.test(k) && k > dateStr && !skip[k]) candidates.add(k);
      }
    }
    const sorted = [...candidates].sort();
    const limit = addDaysIsoUtc(dateStr, 31);
    return sorted.find((d) => d <= limit) || null;
  }

  const effDays = (Array.isArray(rawCfg.days) && rawCfg.days.length > 0)
    ? rawCfg.days
    : (SCHEDULE_PRESET_DAYS[mode] || SCHEDULE_PRESET_DAYS.ganjil);

  for (let k = 1; k <= 31; k++) {
    const d = addDaysIsoUtc(dateStr, k);
    if (add[d]) return d;
    if (skip[d]) continue;
    if (effDays.includes(dowUtc(d))) return d;
  }
  return null;
}

/**
 * Prioritas per tanggal: Realisasi > PDM > Breakdown.
 * - PDM Sebelum tanggal D mengganti rencana breakdown tanggal D (bila D belum terealisasi).
 * - PDM Hari Ini tanggal D (termasuk `pdmPrev` dari akhir bulan lalu) mengganti rencana
 *   breakdown pada tanggal kunjungan berikutnya setelah D (bila belum terealisasi, belum ada
 *   PDM Sebelum di tanggal target, dan tidak ada edit breakdown manual yang lebih baru).
 * Peta berkunci tanggal ISO (YYYY-MM-DD), nilai {YO,OM,OS,YT} (huruf besar/kecil boleh).
 */
export function pdmPlanOverride({ pdmSebelum, pdmHariIni, pdmPrev, realisasi, nextVisitFn, breakdownAt, pdmAt } = {}) {
  const out = {};

  if (typeof nextVisitFn === 'function') {
    const entries = [];
    if (pdmPrev && typeof pdmPrev.date === 'string' && ISO_DATE_RE.test(pdmPrev.date) && prodSum(pdmPrev) > 0) {
      entries.push({ srcDate: pdmPrev.date, val: pdmPrev });
    }
    for (const d of Object.keys(pdmHariIni || {}).sort()) {
      if (ISO_DATE_RE.test(d) && prodSum(pdmHariIni[d]) > 0) {
        entries.push({ srcDate: d, val: pdmHariIni[d] });
      }
    }
    for (const { srcDate, val } of entries) {
      const targetDate = nextVisitFn(srcDate);
      if (!targetDate || !ISO_DATE_RE.test(targetDate)) continue;
      if (realisasi && prodSum(realisasi[targetDate]) > 0) continue;
      if (pdmSebelum && prodSum(pdmSebelum[targetDate]) > 0) continue;
      if (breakdownAt && pdmAt) {
        const pAt = Number(pdmAt[srcDate]) || 0;
        const bAt = Number(breakdownAt[targetDate]) || 0;
        if (pAt > 0 && bAt > pAt) continue;
      }
      out[targetDate] = prodCopy(val);
    }
  }

  for (const d of Object.keys(pdmSebelum || {}).sort()) {
    if (prodSum(pdmSebelum[d]) > 0 && !(realisasi && prodSum(realisasi[d]) > 0)) {
      out[d] = prodCopy(pdmSebelum[d]);
    }
  }
  return out;
}
