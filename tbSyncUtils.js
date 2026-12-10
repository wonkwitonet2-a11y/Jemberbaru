// tbSyncUtils.js — Logika deduplikasi, pencocokan pemilik YL, dan rekonsiliasi Tukar Botol (server & BK).

export const TB_WIB_MS = 7 * 3600 * 1000;
const DOUBLE_TAP_WINDOW_MS = 5 * 60 * 1000;

export function tbNormNama(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export function tbWibDate(ts = Date.now()) {
  const ms = Number(ts);
  const safe = Number.isFinite(ms) && ms > 0 ? ms : Date.now();
  return new Date(safe + TB_WIB_MS).toISOString().slice(0, 10);
}

export function tbMatchYl(list, teks) {
  const raw = String(teks || "").trim();
  if (!raw || !Array.isArray(list)) return null;
  const rawUpper = raw.toUpperCase();
  const byId = list.find((y) => y && y.yl_id && String(y.yl_id).trim().toUpperCase() === rawUpper);
  if (byId) return byId;

  const clean = (s) =>
    String(s || "")
      .replace(/^Area\s+\d+\s*[-_:]?\s*/i, "")
      .replace(/^\d+\s*[-_:]?\s*/, "")
      .trim()
      .toUpperCase();
  const t = clean(raw);
  if (!t) return null;

  const ex = list.find((y) => y && clean(y.nama) === t);
  if (ex) return ex;

  const pre = list.filter((y) => {
    if (!y) return false;
    const n = clean(y.nama);
    if (!n) return false;
    const first = n.split(/\s+/)[0];
    return n.startsWith(t) || t.startsWith(first + " ") || t === first;
  });
  return pre.length === 1 ? pre[0] : null;
}

export function scanBatchPrefix(id) {
  const m = /^(scan[a-z0-9]+)_/i.exec(String(id || ""));
  return m ? m[1] : "";
}

export function isSameScanBatch(idA, idB) {
  const a = scanBatchPrefix(idA);
  const b = scanBatchPrefix(idB);
  return Boolean(a && b && a === b);
}

function ownerIdentity(entry, yls) {
  if (!entry || typeof entry !== "object") return { yl_id: "", yl_nama: "" };
  let yl_id = String(entry.yl_id || "").trim();
  let yl_nama = String(entry.yl_nama || "").trim();
  if ((!yl_id || !yl_nama) && Array.isArray(yls) && yls.length) {
    const matched =
      (yl_id && yls.find((y) => y && String(y.yl_id || "").trim() === yl_id)) ||
      (yl_nama && tbMatchYl(yls, yl_nama)) ||
      null;
    if (matched) {
      if (!yl_id && matched.yl_id) yl_id = String(matched.yl_id).trim();
      if (!yl_nama && matched.nama) yl_nama = String(matched.nama).trim();
    }
  }
  return { yl_id, yl_nama };
}

function sameOwner(a, b, yls) {
  const oa = ownerIdentity(a, yls);
  const ob = ownerIdentity(b, yls);
  if (oa.yl_id && ob.yl_id) return oa.yl_id === ob.yl_id;
  if (oa.yl_nama && ob.yl_nama) return oa.yl_nama.toLowerCase() === ob.yl_nama.toLowerCase();
  return false;
}

function isCrossSourceOrRapidDup(a, b) {
  if (isSameScanBatch(a.id, b.id)) return false;
  const aImported = Boolean(a.scan || a.impor);
  const bImported = Boolean(b.scan || b.impor);
  if (aImported || bImported) return true;
  const tsA = Number(a.ts || 0);
  const tsB = Number(b.ts || 0);
  if (tsA > 0 && tsB > 0 && Math.abs(tsA - tsB) <= DOUBLE_TAP_WINDOW_MS) return true;
  return false;
}

export function findDuplicateTbEntry(list, candidate, yls = []) {
  if (!Array.isArray(list) || !candidate) return null;
  const candId = String(candidate.id || "");
  if (candId) {
    const idx = list.findIndex((x) => x && String(x.id || "") === candId);
    if (idx >= 0) return { kind: "id", index: idx, entry: list[idx] };
  }

  const normNama = tbNormNama(candidate.nama);
  const tgl = String(candidate.tgl || "").slice(0, 10);
  const jml = Math.round(Number(candidate.jml) || 0);
  if (!normNama || !tgl || !(jml > 0)) return null;

  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (!x) continue;
    if (String(x.tgl || "").slice(0, 10) !== tgl) continue;
    if (Math.round(Number(x.jml) || 0) !== jml) continue;
    if (tbNormNama(x.nama) !== normNama) continue;
    if (!sameOwner(x, candidate, yls)) continue;
    if (isCrossSourceOrRapidDup(x, candidate)) {
      return { kind: "semantic", index: i, entry: x };
    }
  }
  return null;
}

function entryScore(x) {
  let s = 0;
  if (!x.scan && !x.impor) s += 100;
  if (x.yl_id) s += 20;
  if (x.yl_nama) s += 10;
  if (x.telp) s += 5;
  if (x.jenis) s += 3;
  if (x.alamat) s += 2;
  return s;
}

function mergeFieldsInto(keeper, donor) {
  let changed = false;
  for (const field of ["yl_id", "yl_nama", "telp", "alamat", "jenis", "telp4"]) {
    if (!keeper[field] && donor[field]) {
      keeper[field] = donor[field];
      changed = true;
    }
  }
  // Jika sumber app menggantikan scan/impor, pakai ts & metadata app yang lebih presisi
  if ((keeper.scan || keeper.impor) && !donor.scan && !donor.impor) {
    if (donor.ts) keeper.ts = donor.ts;
    delete keeper.scan;
    delete keeper.impor;
    changed = true;
  }
  return changed;
}

/**
 * Bersihkan inkonsistensi Tukar Botol di database server:
 * 1) Lengkapi yl_id / yl_nama yang kosong dari lookup YL.
 * 2) Gabungkan duplikat lintas-jalur (mis. Scan Foto/Impor + App, atau double-submit dalam 5 menit)
 *    sambil tetap mempertahankan baris kembar yang berasal dari satu batch scan yang sama.
 */
export function cleanTbServerData(db, yls = []) {
  if (!db || typeof db !== "object") return { changed: false, backfilledOwners: 0, removedDupes: 0 };
  let changed = false;
  let backfilledOwners = 0;
  let removedDupes = 0;

  const backfillArr = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const x of arr) {
      if (!x || typeof x !== "object") continue;
      const o = ownerIdentity(x, yls);
      if (!x.yl_id && o.yl_id) {
        x.yl_id = o.yl_id;
        changed = true;
        backfilledOwners++;
      }
      if (!x.yl_nama && o.yl_nama) {
        x.yl_nama = o.yl_nama;
        changed = true;
        backfilledOwners++;
      }
    }
  };

  backfillArr(db.tukarBotol);
  backfillArr(db.tbPlgBaru);
  backfillArr(db.tbPlgDaftar);
  if (db.tukarBotolArsip && typeof db.tukarBotolArsip === "object") {
    for (const m of Object.keys(db.tukarBotolArsip)) {
      const arc = db.tukarBotolArsip[m];
      if (!arc || typeof arc !== "object") continue;
      backfillArr(arc.entries);
      backfillArr(arc.plgBaru);
    }
  }

  if (Array.isArray(db.tukarBotol) && db.tukarBotol.length > 1) {
    const kept = [];
    for (const item of db.tukarBotol) {
      if (!item || typeof item !== "object") continue;
      const dup = findDuplicateTbEntry(kept, item, yls);
      if (!dup) {
        kept.push(item);
        continue;
      }
      const existing = dup.entry;
      if (entryScore(item) > entryScore(existing)) {
        mergeFieldsInto(item, existing);
        kept[dup.index] = item;
      } else {
        mergeFieldsInto(existing, item);
      }
      changed = true;
      removedDupes++;
    }
    if (removedDupes > 0) {
      db.tukarBotol = kept;
    }
  }

  return { changed, backfilledOwners, removedDupes };
}

function sameTbItem(a, b) {
  if (!a || !b) return false;
  return (
    String(a.id || "") === String(b.id || "") &&
    Number(a.ts || 0) === Number(b.ts || 0) &&
    String(a.tgl || "") === String(b.tgl || "") &&
    String(a.nama || "") === String(b.nama || "") &&
    String(a.telp || "") === String(b.telp || "") &&
    String(a.alamat || "") === String(b.alamat || "") &&
    String(a.jenis || "") === String(b.jenis || "") &&
    Math.round(Number(a.jml) || 0) === Math.round(Number(b.jml) || 0)
  );
}

function sameRegItem(a, b) {
  if (!a || !b) return false;
  return (
    String(a.id || "") === String(b.id || "") &&
    Number(a.ts || 0) === Number(b.ts || 0) &&
    String(a.tgl || "") === String(b.tgl || "") &&
    String(a.nama || "") === String(b.nama || "") &&
    String(a.telp || "") === String(b.telp || "") &&
    String(a.jenis || "") === String(b.jenis || "")
  );
}

/**
 * Rekonsiliasi state BK (`S.tb` & `S.tbReg`) terhadap snapshot mirror dari server untuk bulan-bulan yang sudah disinkronkan.
 * - Bulan yang ada di `syncedMonths` diganti penuh dengan data mirror (menghapus entri nyasar lintas-YL & data terhapus di server).
 * - Bulan di luar `syncedMonths` hanya mempertahankan entri milik `ylId` (atau tanpa `yl_id` hanya bila `ylId` kosong).
 */
export function reconcileBkTbState({
  currentTb = [],
  currentTbReg = [],
  mirrorEntries = [],
  syncedMonths = [],
  pendingDeleteIds = [],
  ylId = "",
  cutDate = "",
}) {
  const syncedSet = new Set(Array.isArray(syncedMonths) ? syncedMonths.filter(Boolean) : []);
  const delSet = new Set(Array.isArray(pendingDeleteIds) ? pendingDeleteIds.map(String) : []);
  const wantYl = String(ylId || "").trim();

  const belongsToYl = (e) => {
    if (!e || !e.id) return false;
    if (delSet.has(String(e.id))) return false;
    if (!wantYl) return true;
    return String(e.yl_id || "").trim() === wantYl;
  };

  const toTbRow = (e) => {
    const ts = Number(e.ts) > 0 ? Number(e.ts) : Date.now();
    const tgl = /^\d{4}-\d{2}-\d{2}$/.test(String(e.tgl || "")) ? String(e.tgl).slice(0, 10) : tbWibDate(ts);
    return {
      id: String(e.id).slice(0, 40),
      ts,
      tgl,
      ...(wantYl || e.yl_id ? { yl_id: String(e.yl_id || wantYl) } : {}),
      telp: String(e.telp || "").slice(0, 30),
      nama: String(e.nama || "").slice(0, 120),
      alamat: String(e.alamat || "").slice(0, 120),
      jenis: String(e.jenis || "").slice(0, 10),
      jml: Math.round(Number(e.jml) || 0),
    };
  };

  const toRegRow = (e) => {
    const ts = Number(e.ts) > 0 ? Number(e.ts) : Date.now();
    const tgl = /^\d{4}-\d{2}-\d{2}$/.test(String(e.tgl || "")) ? String(e.tgl).slice(0, 10) : tbWibDate(ts);
    return {
      id: String(e.id).slice(0, 40),
      ts,
      tgl,
      ...(wantYl || e.yl_id ? { yl_id: String(e.yl_id || wantYl) } : {}),
      telp: String(e.telp || "").slice(0, 30),
      nama: String(e.nama || "").slice(0, 120),
      jenis: e.jenis === "FS" ? "FS" : e.impor ? "" : "Biasa",
    };
  };

  const validMirror = (Array.isArray(mirrorEntries) ? mirrorEntries : []).filter(belongsToYl);
  const mirrorTb = validMirror.filter((e) => e.type !== "reg" && Number(e.jml) > 0).map(toTbRow);
  const mirrorReg = validMirror.filter((e) => e.type === "reg").map(toRegRow);

  const mergeList = (existingList, incomingList, sameFn, maxLen) => {
    const cur = Array.isArray(existingList) ? existingList : [];
    const out = [];
    const seen = new Set();

    // Pertahankan data bulan yang belum disinkronkan dari server (asal milik YL ini dan tidak sedang dihapus)
    for (const x of cur) {
      if (!x || !x.id) continue;
      const id = String(x.id);
      if (delSet.has(id)) continue;
      const xYl = String(x.yl_id || "").trim();
      if (wantYl && xYl && xYl !== wantYl) continue;
      const ym = String(x.tgl || "").slice(0, 7);
      if (syncedSet.has(ym)) continue;
      if (cutDate && String(x.tgl || "") < cutDate) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(x);
    }

    // Tambahkan / ganti penuh bulan tersinkron dari server
    for (const x of incomingList) {
      const id = String(x.id);
      if (cutDate && String(x.tgl || "") < cutDate) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(x);
    }

    const sliced = out.slice(-maxLen);
    const changed =
      sliced.length !== cur.length || sliced.some((item, idx) => !sameFn(item, cur[idx]));
    return { list: sliced, changed };
  };

  const tbRes = mergeList(currentTb, mirrorTb, sameTbItem, 1500);
  const regRes = mergeList(currentTbReg, mirrorReg, sameRegItem, 500);

  return {
    tb: tbRes.list,
    tbReg: regRes.list,
    tbChanged: tbRes.changed,
    tbRegChanged: regRes.changed,
    changed: tbRes.changed || regRes.changed,
  };
}
