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
