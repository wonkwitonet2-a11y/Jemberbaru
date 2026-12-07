import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { RefreshCw, Download, Users, FileSpreadsheet, Info } from "lucide-react";
import {
  P,
  BLN,
  KPDEF,
  lhpOf,
  kpBuild,
  KPGrid,
  KPViewer,
  kpXlsx,
  rkBuild,
  rkMet,
  rkSheet,
  rrkDay,
  rrkWeeks,
  rrkSheet,
  SheetView,
  normalizeViewerState,
} from "../bk/App.jsx";
import { applyMasterToBkState } from "../bk/jossSync.js";
import { YLLady, MotivasiConfig, Transaction, cleanYlName } from "../types";
import { getStoredManagerPin } from "../lib/storage";
import { downloadBlob } from "../utils/fileDownloader";

const TypedKPViewer = KPViewer as React.ComponentType<{
  M: any;
  lock?: boolean;
  ctl?: any;
  onZoom?: (z: number) => void;
}>;

export interface PlgPjlViewProps {
  ylList?: any[];
  pembagiManager?: number;
  motivasiConfig?: MotivasiConfig;
  theme?: "light" | "dark";
  managerPin?: string;
  historicalMonth?: string | null;
  // Data BK (PLG & PJL) yang sudah diarsipkan untuk bulan BK (Des 2026 dst). Bila ada, dipakai
  // sebagai ganti ambil langsung dari server, sehingga tampilan arsip sama dengan menu PLG & PJL baru.
  historicalBkItems?: any[] | null;
  historicalData?: {
    transactions: Transaction[];
    editableAkm?: boolean;
    onAkmChange?: (ylKey: string, secKey: string, prodCode: string, val: number) => void;
    onAkmPaste?: (e: React.ClipboardEvent, ylKey: string, startIndex: number) => void;
    onTxFieldChange?: (ylKey: string, field: string, val: number) => void;
    onPotensiChange?: (ylKey: string, field: string, val: number) => void;
    potensiTembus?: any;
    breakdownRealisasiMap?: Record<string, any>;
  } | null;
}

interface BkPlgPjlApiItem {
  yl_id: string;
  nama: string;
  area: string;
  aktif: boolean;
  rev: number;
  updated_at: string | null;
  state_data: Record<string, any> | null;
  rekap: Record<string, any> | null;
}

type BkSubTab = "rekap" | "rrk" | "kp";

const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const RRK_CAT_ORDER = [
  "RUMAH",
  "PASAR",
  "SEKOLAH",
  "KANTOR",
  "RUKO",
  "TOKO",
  "LAIN-LAIN",
  "INSTANT BUYER",
];
const BK_CUTOFF_MONTH = "2026-12";

function localIsoToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatMonthLabel(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split("-").map(Number);
  return `${BLN[m - 1] || m} ${y}`;
}

function fmtInt(n: number): string {
  return Math.round(Number(n || 0)).toLocaleString("id-ID");
}

function fmt1(n: number): string {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(Number(n || 0));
}

function fmt2(n: number): string {
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(n || 0));
}

function shortArea(area: string, fallback: string): string {
  const s = String(area || "").trim();
  if (!s) return fallback;
  const parts = s.split(" - ");
  return parts.length > 1 ? parts.slice(1).join(" - ") : s;
}

function shortYlLabel(nama: string, ylId: string): string {
  const clean = String(nama || "")
    .replace(/^\d+\s+/, "")
    .trim();
  return clean || ylId;
}

interface ComputedYlEntry {
  item: BkPlgPjlApiItem;
  state: Record<string, any>;
  kc: Record<string, any>;
  rk: any;
  met: any;
}

function buildTeamRekapSheet(entries: ComputedYlEntry[], ym: string) {
  const [y, mo] = ym.split("-").map(Number);
  const cells: Record<number, { v?: any; s: Record<string, any> }> = {};
  const mg: number[][] = [];
  const cl = (r: number, c: number) => cells[r * 512 + c] || (cells[r * 512 + c] = { s: {} });
  const put = (r: number, c: number, v: any, s?: Record<string, any>) => {
    const x = cl(r, c);
    if (v !== undefined && v !== null && v !== "") x.v = v;
    if (s) Object.assign(x.s, s);
  };

  // Ambil template header 9 baris dari rkSheet entry pertama
  const firstSheet = rkSheet(entries[0].rk, entries[0].kc, ym);
  Object.entries(firstSheet.cells).forEach(([kStr, cell]: [string, any]) => {
    const k = Number(kStr);
    const r = Math.floor(k / 512);
    if (r <= 9) {
      cells[k] = {
        ...(cell.v !== undefined ? { v: cell.v } : {}),
        s: { ...(cell.s || {}) },
      };
    }
  });
  firstSheet.mg.forEach((m: number[]) => {
    if (m[0] <= 9 && m[2] <= 9) mg.push([...m]);
  });

  // Override baris judul periode/branch untuk Tim
  put(1, 1, "REPORT KONDISI PLG DAN PJL (TOTAL TIM)", { b: 1, h: "c" });
  put(3, 3, entries[0].kc.cabang || KPDEF.cabang);
  put(4, 3, entries[0].kc.tku || KPDEF.tku);
  put(5, 3, `${BLN[mo - 1]} ${y}`);

  const totalRow = 10 + entries.length;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const r2 = (x: number) => Math.round(x * 100) / 100;

  let sumPop = 0;
  let sumPlg = 0;
  let sumJad = 0;
  let sumRk = 0;
  let sumRa = 0;
  let sumRb = 0;
  let sumPbv = 0;
  let sumGe3 = 0;
  let sumLhp = 0;
  let sumPj = 0;
  const sumCatPj: Record<string, number> = {
    Rumah: 0,
    Pasar: 0,
    Sekolah: 0,
    Kantor: 0,
    Ruko: 0,
    Toko: 0,
    Lain: 0,
  };
  const colSums: Record<number, number> = {};

  entries.forEach((ent, idx) => {
    const rowNum = 10 + idx;
    const sh = rkSheet(ent.rk, ent.kc, ym);
    for (let c = 1; c <= 92; c++) {
      const src = sh.cells[10 * 512 + c];
      const val = c === 1 ? idx + 1 : src?.v;
      const st = {
        bl: 1,
        br: 1,
        bt: 1,
        bb: 1,
        h: c === 4 ? "l" : "c",
        ...(typeof val === "number" && c > 1 ? { nf: 4 } : {}),
      };
      if (val !== undefined && val !== null && val !== "") {
        put(rowNum, c, val, st);
      } else {
        put(rowNum, c, undefined, st);
      }
      if (typeof val === "number" && c >= 8) {
        colSums[c] = (colSums[c] || 0) + val;
      }
    }

    const kc = ent.kc;
    const rk = ent.rk;
    const m = ent.met;
    sumPop += Number(kc.est || 0) || Number(kc.kk || 0);
    sumPlg += Number(m.rumah?.plg || 0);
    sumJad += Number(rk.rm?.jad || 0);
    sumRk += Number(rk.rm?.rk || 0);
    sumRa += Number(rk.rm?.ra || 0);
    sumRb += Number(rk.rm?.rb || 0);
    sumPbv += Number(rk.rm?.pbv || 0);
    sumGe3 += Number(m.rumah?.ge3 || 0);
    sumLhp += Number(m.lhp || 0);
    sumPj += Number(m.pj || 0);
    Object.keys(sumCatPj).forEach((k) => {
      sumCatPj[k] += Number(m.cat?.[k]?.pj || 0);
    });
  });

  // Grand Total row
  for (let c = 1; c <= 92; c++) {
    cl(totalRow, c).s = { bl: 1, br: 1, bt: 1, bb: 1, b: 1, h: "c" };
  }
  put(totalRow, 1, "Grand Total", { b: 1, h: "c" });
  mg.push([totalRow, 1, totalRow, 7]);

  const pctCols: Record<number, number> = {
    10: sumPop ? r2((sumPlg / sumPop) * 100) : 0,
    20: sumJad ? r2(Math.min(100, (sumRk / sumJad) * 100)) : 0,
    21: sumRk ? r2((sumRa / sumRk) * 100) : 0,
    22: sumRk ? r2((sumRb / sumRk) * 100) : 0,
    28: sumPlg ? r1((sumRb - sumPbv) / sumPlg) : 0,
    30: sumPlg ? r1((sumGe3 / sumPlg) * 100) : 0,
    36: sumPj ? r1((sumCatPj.Rumah / sumPj) * 100) : 0,
    46: sumPj ? r1((sumCatPj.Pasar / sumPj) * 100) : 0,
    54: sumPj ? r1((sumCatPj.Sekolah / sumPj) * 100) : 0,
    62: sumPj ? r1((sumCatPj.Kantor / sumPj) * 100) : 0,
    72: sumPj ? r1((sumCatPj.Ruko / sumPj) * 100) : 0,
    80: sumPj ? r1((sumCatPj.Toko / sumPj) * 100) : 0,
    86: sumPj ? r1((sumCatPj.Lain / sumPj) * 100) : 0,
    92: sumLhp ? r1(sumPj - sumLhp) : 0,
  };

  for (let c = 8; c <= 92; c++) {
    const val = c in pctCols ? pctCols[c] : r1(colSums[c] || 0);
    if (c === 92 && !sumLhp) continue;
    put(totalRow, c, val, { b: 1, h: "c", nf: 4 });
  }

  const W: Record<number, number> = {};
  for (let c = 1; c <= 92; c++) W[c] = c === 1 ? 7 : 20;
  return { cells, mg, nr: totalRow, nc: 92, W, fr: 9 };
}

const VAR_FC: Record<string, string> = {
  YO: "var(--variant-yo)",
  OM: "var(--variant-om)",
  OS: "var(--variant-os)",
  YT: "var(--variant-yt)",
};

function buildTeamRrkSheet(entries: ComputedYlEntry[], weeks: Array<{ no: number; days: string[] }>, pEnd: string) {
  const cells: Record<number, { v?: any; s: Record<string, any> }> = {};
  const mg: number[][] = [];
  const cl = (r: number, c: number) => cells[r * 512 + c] || (cells[r * 512 + c] = { s: {} });
  const box = (
    r1: number,
    c1: number,
    r2: number,
    c2: number,
    v?: any,
    st0?: Record<string, any>,
    bd?: number
  ) => {
    const st = { ...(bd ? { bl: 1, br: 1, bt: 1, bb: 1, h: "l", v: "t" } : {}), ...(st0 || {}) };
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) Object.assign(cl(r, c).s, st);
    }
    if (v !== undefined && v !== null && v !== "") cl(r1, c1).v = v;
    if (r1 !== r2 || c1 !== c2) mg.push([r1, c1, r2, c2]);
  };

  const maxD = Math.max(1, ...weeks.map((w) => w.days.length));
  const nc = 6 * maxD;
  const hdl = (d: string) =>
    `${HARI_ID[new Date(`${d}T00:00:00`).getDay()]} - ${d.slice(8)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;

  box(1, 1, 1, Math.min(nc, 12), "REALISASI KUNJUNGAN KE PELANGGAN (TOTAL TIM)", { b: 1, h: "c" });
  [
    ["TKU", KPDEF.tku],
    ["Area", "SEMUA YL (TOTAL TIM)"],
    ["Nama YL", `TOTAL TIM (${entries.length} YL)`],
    ["Periode", `01 - ${pEnd.slice(8)}.${pEnd.slice(5, 7)}.${pEnd.slice(0, 4)}`],
    ["Minggu ke", weeks.length ? weeks[0].no : 1],
  ].forEach(([l, v], i) => {
    box(2 + i, 1, 2 + i, 2, l, { b: 1 });
    box(2 + i, 3, 2 + i, Math.min(nc, 8), v, { h: "l" });
  });
  box(7, 1, 7, 6);

  const mergedDay = (d: string) => {
    const bucket = new Map<
      string,
      { se: string; kun: string; v: Record<string, number> }
    >();
    let tot = 0;

    entries.forEach((ent) => {
      const res = rrkDay(ent.state, d);
      tot += Number(res?.tot || 0);
      (res?.rows || []).forEach((row: any) => {
        const se = String(row.se || "Pagi");
        const kun = String(row.kun || "LAIN-LAIN");
        const key = `${se}|${kun}`;
        let item = bucket.get(key);
        if (!item) {
          item = { se, kun, v: { OM: 0, OS: 0, YO: 0, YT: 0 } };
          bucket.set(key, item);
        }
        P.forEach((p: string) => {
          item!.v[p] += Number(row.v?.[p] || 0);
        });
      });
    });

    const rows = Array.from(bucket.values()).sort((a, b) => {
      if (a.se !== b.se) return a.se === "Pagi" ? -1 : 1;
      const ia = RRK_CAT_ORDER.indexOf(a.kun);
      const ib = RRK_CAT_ORDER.indexOf(b.kun);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return {
      rows: rows.map((r) => ({ jam: r.se, kun: r.kun, v: r.v })),
      tot,
    };
  };

  let r = 8;
  weeks.forEach((w) => {
    box(r, 1, r, 6, "REALISASI KUNJUNGAN", { b: 1 }, 1);
    r++;
    const dd = w.days.map((d) => mergedDay(d));
    const mr = Math.max(0, ...dd.map((x) => x.rows.length));
    w.days.forEach((d, i) => box(r, 1 + 6 * i, r, 6 + 6 * i, hdl(d), {}, 1));
    r++;
    w.days.forEach((_, i) =>
      ["Sesi", "Kunjungan", "OM05", "OS05", "YO05", "YT05"].forEach((t, j) =>
        box(r, 1 + 6 * i + j, r, 1 + 6 * i + j, t, { fc: VAR_FC[t.slice(0, 2)] }, 1)
      )
    );
    r++;
    for (let k = 0; k < mr; k++) {
      w.days.forEach((_, i) => {
        const x = dd[i].rows[k];
        const c0 = 1 + 6 * i;
        box(r, c0, r, c0, x ? x.jam : "", {}, 1);
        box(r, c0 + 1, r, c0 + 1, x ? x.kun : "", {}, 1);
        P.forEach((p: string, j: number) =>
          box(r, c0 + 2 + j, r, c0 + 2 + j, x ? x.v[p] : "", { fc: VAR_FC[p] }, 1)
        );
      });
      r++;
    }
    w.days.forEach((_, i) => {
      const c0 = 1 + 6 * i;
      box(r, c0, r, c0 + 1, "Total", { b: 1 }, 1);
      box(r, c0 + 2, r, c0 + 5, dd[i].tot, { b: 1 }, 1);
    });
    r++;
    box(r, 1, r, 6, "", {}, 1);
    r++;
  });

  for (let rr = 8; rr < r; rr++) {
    for (let c = 1; c <= nc; c++) {
      const x = cl(rr, c);
      if (!x.s.bl) Object.assign(x.s, { bl: 1, br: 1, bt: 1, bb: 1, h: "l", v: "t" });
    }
  }
  const W: Record<number, number> = {};
  for (let c = 1; c <= nc; c++) W[c] = 12;
  return { cells, mg, nr: r - 1, nc, W, fr: 0 };
}

function buildTeamKpState(entries: ComputedYlEntry[], ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const cut = new Date(y, m, 0).getDate();
  const mergedCustomers: any[] = [];
  const mergedDays: Record<string, any> = {};
  const mergedLhpd: Record<string, Record<string, number>> = {};

  entries.forEach((ent) => {
    const ylId = ent.item.yl_id;
    const tag = shortYlLabel(ent.item.nama, ylId);
    const s = ent.state;

    (s.customers || []).forEach((c: any) => {
      const cat0 = c.cats?.[0] || "Rumah";
      const prefId = `${ylId}::${c.id}`;
      const prefGrp = c.grp ? `${ylId}::${c.grp}` : "";
      const displayGrp =
        cat0 !== "Rumah" && c.grp ? `[${tag}] ${c.grp}` : prefGrp;
      const displayName =
        cat0 !== "Rumah" && !c.grp ? `[${tag}] ${c.name}` : c.name;

      mergedCustomers.push({
        ...c,
        id: prefId,
        grp: cat0 !== "Rumah" ? displayGrp || `[${tag}] ${c.name}` : prefGrp,
        name: displayName,
      });
    });

    for (let i = 1; i <= cut; i++) {
      const d = `${ym}-${String(i).padStart(2, "0")}`;
      const srcDay = (s.days || {})[d];
      if (srcDay && typeof srcDay === "object") {
        if (!mergedDays[d]) {
          mergedDays[d] = { tx: {}, ib: [], det: {}, sv: {}, track: [] };
        }
        const dstDay = mergedDays[d];
        ["Pagi", "Sore"].forEach((se) => {
          const sv = (srcDay.sv || {})[se];
          if (!sv || !sv.data) return;
          if (!dstDay.sv[se]) {
            dstDay.sv[se] = { at: sv.at || Date.now(), data: { tx: {}, ib: [] } };
          }
          const dstSv = dstDay.sv[se].data;
          Object.entries(sv.data.tx || {}).forEach(([cid, tx]) => {
            dstSv.tx[`${ylId}::${cid}`] = tx;
          });
          (sv.data.ib || []).forEach((ib: any) => {
            dstSv.ib.push({
              ...ib,
              src: `[${tag}] ${ib.src || "IB"}`,
            });
          });
        });
      }

      const lhp = lhpOf(s, d, Boolean(s.master && s.master.data));
      const lhpSum = P.reduce((acc: number, p: string) => acc + Number(lhp?.[p] || 0), 0);
      if (lhpSum > 0) {
        if (!mergedLhpd[d]) mergedLhpd[d] = { OM: 0, OS: 0, YO: 0, YT: 0 };
        P.forEach((p: string) => {
          mergedLhpd[d][p] += Number(lhp[p] || 0);
        });
      }
    }
  });

  return normalizeViewerState({
    customers: mergedCustomers,
    days: mergedDays,
    lhpd: mergedLhpd,
    kp: {
      ...KPDEF,
      tku: "YL0171 - DP JEMBER 1",
      area: "SEMUA YL (TOTAL TIM)",
      nama: `TOTAL TIM (${entries.length} YL)`,
      cabang: "YLB021 - YL BRANCH JEMBER",
    },
  });
}

const ARC_SECTORS = [
  { key: "rmh", label: "Rumah" },
  { key: "psr", label: "Pasar" },
  { key: "skh", label: "Sekolah" },
  { key: "ktr", label: "Kantor" },
  { key: "tk", label: "Toko" },
  { key: "ib", label: "IB" },
] as const;
const ARC_PRODS = ["yo", "om", "os", "yt"] as const;

// Tampilan arsip bulan lama (sebelum BK), sama seperti menu PLG & PJL di app Joss lama:
// pilih YL / total tim -> tabel AKM, SUB AKM, RATA RATA, SUB RATA, PERSEN, SUB PERSEN per sektor,
// lalu metrik pelanggan & rasio, lalu total lembaga & tembus.
const ARC_COLORS: Record<string, string> = {
  rmh: "bg-amber-950/70 text-amber-50",
  psr: "bg-orange-950/70 text-orange-50",
  skh: "bg-sky-950/70 text-sky-50",
  ktr: "bg-emerald-950/70 text-emerald-50",
  tk: "bg-indigo-950/70 text-indigo-50",
  ib: "bg-fuchsia-950/70 text-fuchsia-50",
};
const nf0 = (n: number) => Math.round(n || 0).toLocaleString("id-ID");
const nf2 = (n: number) => (n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct2 = (n: number) => `${nf2(n)}%`;

function LegacyArchiveFallback({
  historicalMonth,
  historicalData,
  ylList,
}: {
  historicalMonth: string;
  historicalData: NonNullable<PlgPjlViewProps["historicalData"]>;
  ylList?: any[];
}) {
  const [sel, setSel] = useState<string>("ALL");
  const txsAll: any[] = Array.isArray(historicalData.transactions) ? historicalData.transactions : [];
  const txs = useMemo(
    () => txsAll.filter((t) => String(t?.tanggal || "").startsWith(historicalMonth)),
    [txsAll, historicalMonth]
  );
  const canEdit = Boolean(historicalData.editableAkm && historicalData.onAkmChange);

  const ylRows = useMemo(() => {
    const out: { key: string; label: string; area: string }[] = [];
    const active = (ylList || []).filter((y) => y && y.status !== "nonaktif" && y.status !== "Resign");
    if (active.length > 0) {
      active.forEach((y) => {
        const nama = String(y.nama || "");
        const m = nama.match(/^(\d{3})/);
        const area = String(y.area || (m ? m[1] : "")).trim();
        const key = m ? nama : area ? `${area} - ${nama}` : nama;
        out.push({ key, label: key, area });
      });
    } else {
      const seen = new Set<string>();
      txs.forEach((t) => {
        const nama = String(t.nama || t.area || "").trim();
        if (!nama || seen.has(nama)) return;
        seen.add(nama);
        const m = nama.match(/^(\d{3})/);
        out.push({ key: nama, label: nama, area: String(t.area || (m ? m[1] : "")).trim() });
      });
      out.sort((a, b) => a.label.localeCompare(b.label));
    }
    return out;
  }, [ylList, txs]);

  const selRow = sel === "ALL" ? null : ylRows.find((r) => r.key === sel) || null;
  const isAll = !selRow;
  const editing = canEdit && !isAll;

  const txHit = (t: any, r: { area: string; label: string }) => {
    const tArea = String(t.area || "").trim();
    const tNama = String(t.nama || "").trim();
    if (r.area && (tArea === r.area || tNama.startsWith(r.area))) return true;
    // Arsip lama (mis. Agustus) menyimpan nama tanpa kode area, mis. "Gusrina" -> cocokkan lewat nama bersih.
    const a = cleanYlName(tNama).toUpperCase().trim();
    const b = cleanYlName(r.label).toUpperCase().trim();
    return !!a && a === b;
  };
  const scoped = useMemo(() => (selRow ? txs.filter((t) => txHit(t, selRow)) : txs), [txs, selRow]);
  const sumField = (f: string) => scoped.reduce((a, t) => a + (Number(t?.[f]) || 0), 0);

  const [yy, mm] = historicalMonth.split("-").map(Number);
  const pembagi = new Date(yy || 2026, mm || 1, 0).getDate() || 30;

  const akm: Record<string, number> = {};
  ARC_SECTORS.forEach((sc) => ARC_PRODS.forEach((pr) => (akm[`${sc.key}_${pr}`] = sumField(`${sc.key}_${pr}`))));
  const prodTotal: Record<string, number> = {};
  ARC_PRODS.forEach((pr) => (prodTotal[pr] = ARC_SECTORS.reduce((a, sc) => a + akm[`${sc.key}_${pr}`], 0)));
  const grand = ARC_PRODS.reduce((a, pr) => a + prodTotal[pr], 0);

  // Metrik pelanggan
  const plg = sumField("f_plg");
  const rk = sumField("f_rk");
  const ra = sumField("f_ra");
  const rb = sumField("f_rb");
  const pb = sumField("pb_p") + sumField("pb_s");
  const bb = sumField("bb_yo") + sumField("bb_om") + sumField("bb_os") + sumField("bb_yt");
  const apk = sumField("apk_plg");
  const botol = sumField("apk_botol");
  const ratio = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);

  // Lembaga & tembus (potensiTembus[bulan][YL])
  const potMonth: Record<string, any> = (historicalData as any).potensiTembus?.[historicalMonth] || {};
  const potFor = (r: { area: string; label: string } | null) => {
    const keys = Object.keys(potMonth);
    const hit = (k: string) => {
      if (!r) return true;
      const ck = cleanYlName(k).toUpperCase().trim();
      return (r.area && k.startsWith(r.area)) || ck === cleanYlName(r.label).toUpperCase().trim();
    };
    const out = { skhTotal: 0, skhTembus: 0, kntrTotal: 0, kntrTembus: 0, tkoTotal: 0, tkoTembus: 0 };
    keys.filter(hit).forEach((k) => {
      (Object.keys(out) as (keyof typeof out)[]).forEach((f) => (out[f] += Number(potMonth[k]?.[f]) || 0));
    });
    return out;
  };
  const pot = potFor(selRow);

  const numInput = (value: number, onChange: (v: number) => void, onPaste?: (e: React.ClipboardEvent) => void) => (
    <input
      type="number"
      inputMode="numeric"
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
      onPaste={onPaste}
      className="w-full text-right bg-transparent border border-white/20 rounded px-1 py-0.5 tabular-nums"
    />
  );
  const ylKeyForEdit = selRow?.key || "";
  const metric = (label: string, val: number, field: string, tone = "bg-neutral-100 dark:bg-neutral-800") => (
    <div className={`rounded-xl border border-neutral-200 dark:border-neutral-700 p-3 ${tone}`}>
      <div className="text-[11px] font-bold uppercase text-neutral-500 dark:text-neutral-400">{label}</div>
      {editing && historicalData.onTxFieldChange ? (
        <input
          type="number"
          inputMode="numeric"
          value={val}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => historicalData.onTxFieldChange?.(ylKeyForEdit, field, Math.max(0, Number(e.target.value) || 0))}
          className="mt-1 w-full text-lg font-extrabold bg-transparent border border-neutral-300 dark:border-neutral-600 rounded px-2 py-1 tabular-nums"
        />
      ) : (
        <div className="text-xl font-extrabold tabular-nums">{nf0(val)}</div>
      )}
    </div>
  );
  const potBox = (label: string, tot: keyof typeof pot, tem: keyof typeof pot) => (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 p-3 bg-neutral-100 dark:bg-neutral-800">
      <div className="text-xs font-extrabold uppercase mb-2">{label}</div>
      <div className="grid grid-cols-2 gap-2">
        {[
          { f: tot, t: "Total" },
          { f: tem, t: "Tembus" },
        ].map((x) => (
          <label key={x.f} className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
            {x.t}
            {editing && historicalData.onPotensiChange ? (
              <input
                type="number"
                inputMode="numeric"
                value={pot[x.f]}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => historicalData.onPotensiChange?.(ylKeyForEdit, x.f, Math.max(0, Number(e.target.value) || 0))}
                className="mt-1 w-full text-base font-bold bg-transparent border border-neutral-300 dark:border-neutral-600 rounded px-2 py-1 tabular-nums text-neutral-900 dark:text-neutral-100"
              />
            ) : (
              <div className="mt-1 text-base font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{nf0(pot[x.f])}</div>
            )}
          </label>
        ))}
      </div>
    </div>
  );

  const th = "px-2 py-2 text-xs font-extrabold uppercase text-white bg-sky-600 text-right";
  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4">
        <div className="flex items-center justify-between gap-2 mb-2">
          <h3 className="text-sm font-bold">Arsip PLG &amp; PJL ({formatMonthLabel(historicalMonth)})</h3>
          <span className="text-xs text-neutral-500">{txs.length} catatan</span>
        </div>
        <label className="block text-xs font-bold uppercase text-neutral-500 mb-1">Pilih YL / Unit:</label>
        <select
          value={sel}
          onChange={(e) => setSel(e.target.value)}
          className="w-full rounded-xl border-2 border-sky-500 bg-transparent px-3 py-2 font-bold"
        >
          <option value="ALL">🏆 TKU DP 1 – TOTAL TIM KESELURUHAN ({ylRows.length} YL)</option>
          {ylRows.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
        {editing && (
          <p className="mt-2 text-[11px] text-neutral-500">
            Mode edit aktif: ketuk angka AKM / metrik untuk mengubah, atau paste kolom dari spreadsheet. Jangan lupa tekan SIMPAN ARSIP.
          </p>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-neutral-200 dark:border-neutral-800">
        <table className="min-w-max w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className={`${th} text-left sticky left-0 z-10`}>{isAll ? "TKU DP 1 (TOTAL TIM)" : selRow?.label}</th>
              <th className={th}>AKM</th>
              <th className={th}>SUB AKM</th>
              <th className={th}>RATA RATA</th>
              <th className={th}>SUB RATA</th>
              <th className={th}>PERSEN</th>
              <th className={th}>SUB PERSEN</th>
            </tr>
          </thead>
          <tbody>
            {ARC_SECTORS.map((sc, si) => {
              const sub = ARC_PRODS.reduce((a, pr) => a + akm[`${sc.key}_${pr}`], 0);
              return ARC_PRODS.map((pr, pi) => {
                const k = `${sc.key}_${pr}`;
                const v = akm[k];
                return (
                  <tr key={k} className={`${ARC_COLORS[sc.key]} border-b border-white/10`}>
                    <td className="px-3 py-2 font-bold whitespace-nowrap uppercase sticky left-0 z-10 bg-inherit">
                      {sc.label} {pr.toUpperCase()}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums font-bold w-28">
                      {editing
                        ? numInput(
                            v,
                            (val) => historicalData.onAkmChange?.(ylKeyForEdit, sc.key, pr, val),
                            (e) => historicalData.onAkmPaste?.(e, ylKeyForEdit, si * 4 + pi)
                          )
                        : nf0(v)}
                    </td>
                    {pi === 0 && (
                      <td rowSpan={4} className="px-3 text-right tabular-nums font-extrabold bg-black/30 border-l border-white/10">
                        {nf0(sub)}
                      </td>
                    )}
                    <td className="px-2 py-2 text-right tabular-nums">{nf2(v / pembagi)}</td>
                    {pi === 0 && (
                      <td rowSpan={4} className="px-3 text-right tabular-nums font-extrabold bg-black/30 border-l border-white/10">
                        {nf2(sub / pembagi)}
                      </td>
                    )}
                    <td className="px-2 py-2 text-right tabular-nums">{pct2(ratio(v, prodTotal[pr]))}</td>
                    {pi === 0 && (
                      <td rowSpan={4} className="px-3 text-right tabular-nums font-extrabold bg-black/30 border-l border-white/10">
                        {pct2(ratio(sub, grand))}
                      </td>
                    )}
                  </tr>
                );
              });
            })}
            {ARC_PRODS.map((pr, pi) => (
              <tr key={`tot-${pr}`} className="bg-sky-500 text-white font-bold border-b border-white/20">
                <td className="px-3 py-2 uppercase sticky left-0 z-10 bg-sky-500">TOTAL {pr.toUpperCase()}</td>
                <td className="px-2 py-2 text-right tabular-nums">{nf0(prodTotal[pr])}</td>
                {pi === 0 && <td rowSpan={4} className="px-3 text-right tabular-nums">{nf0(grand)}</td>}
                <td className="px-2 py-2 text-right tabular-nums">{nf2(prodTotal[pr] / pembagi)}</td>
                {pi === 0 && <td rowSpan={4} className="px-3 text-right tabular-nums">{nf2(grand / pembagi)}</td>}
                <td className="px-2 py-2 text-right tabular-nums">{pct2(ratio(prodTotal[pr], grand ? prodTotal[pr] : 0))}</td>
                {pi === 0 && <td rowSpan={4} className="px-3 text-right tabular-nums">{grand ? "100,00%" : "0,00%"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-neutral-500 px-1">Rata-rata = AKM ÷ {pembagi} hari. Persen per produk = AKM sektor ÷ total produk yang sama.</p>

      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <h3 className="text-sm font-extrabold uppercase">Metrik Pelanggan, Kunjungan &amp; Rasio (%)</h3>
        <div className="grid grid-cols-2 gap-2">
          {metric("Jml Pelanggan", plg, "f_plg")}
          {metric("RK (Kunjungan)", rk, "f_rk")}
          {metric("RA (Rumah Ada)", ra, "f_ra")}
          {metric("RB (Rumah Beli)", rb, "f_rb", "bg-amber-100 dark:bg-amber-950/50")}
          {metric("PB (Propaganda)", pb, "pb_p", "bg-emerald-100 dark:bg-emerald-950/50")}
          {metric("BB (Barang Kembali)", bb, "bb_yo", "bg-rose-100 dark:bg-rose-950/50")}
          {metric("Pelanggan APK", apk, "apk_plg")}
        </div>
        {metric("Sampah Botol", botol, "apk_botol", "bg-indigo-100 dark:bg-indigo-950/50")}
        <div className="text-xs font-extrabold uppercase pt-1">Persentase Rasio Kunjungan &amp; Transaksi:</div>
        <div className="grid grid-cols-3 gap-2 text-sky-700 dark:text-sky-300">
          {[
            { t: "% RA vs RK", v: ratio(ra, rk) },
            { t: "% RB vs RA", v: ratio(rb, ra) },
            { t: "% RB vs Pelanggan", v: ratio(rb, plg) },
          ].map((x) => (
            <div key={x.t} className="rounded-xl border border-sky-300/40 bg-sky-50 dark:bg-sky-950/40 p-3">
              <div className="text-[11px] font-bold">{x.t}:</div>
              <div className="text-lg font-extrabold tabular-nums">{pct2(x.v)}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold uppercase">Total Akumulasi Lembaga &amp; Tembus{isAll ? " (TKU DP 1)" : ""}</h3>
          {isAll && <span className="text-[11px] font-bold rounded-full border border-sky-400/40 px-2 py-1 text-sky-600 dark:text-sky-300">Total Otomatis Tim</span>}
        </div>
        {potBox("Total Sklh / Tembus", "skhTotal", "skhTembus")}
        {potBox("Total Kntr / Tembus", "kntrTotal", "kntrTembus")}
        {potBox("Total Tko / Tembus", "tkoTotal", "tkoTembus")}
      </div>
    </div>
  );
}

function PlgPjlViewInner({
  ylList,
  managerPin,
  historicalMonth = null,
  historicalBkItems = null,
  historicalData = null,
}: PlgPjlViewProps) {
  const defaultMonth = useMemo(() => {
    if (historicalMonth && /^\d{4}-\d{2}$/.test(historicalMonth)) return historicalMonth;
    return localIsoToday().slice(0, 7);
  }, [historicalMonth]);

  const [activeMonth, setActiveMonth] = useState<string>(defaultMonth);
  const [subTab, setSubTab] = useState<BkSubTab>("rekap");
  const [selectedYl, setSelectedYl] = useState<string>("ALL");
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [items, setItems] = useState<BkPlgPjlApiItem[]>([]);
  const [kpZoom, setKpZoom] = useState<number>(1);
  const [kpFull, setKpFull] = useState<boolean>(false);
  const kpCtl = useMemo<any>(() => ({}), []);
  const [kpLock, setKpLock] = useState<boolean>(true);
  const [exportMsg, setExportMsg] = useState<string>("");

  useEffect(() => {
    if (historicalMonth && /^\d{4}-\d{2}$/.test(historicalMonth)) {
      setActiveMonth(historicalMonth);
    }
  }, [historicalMonth]);

  const authHeaders = useCallback(() => {
    const pin = (managerPin || getStoredManagerPin() || "").trim();
    return {
      "x-joss-role": "manager",
      "x-joss-pin": pin,
    };
  }, [managerPin]);

  const loadPlgPjl = useCallback(async () => {
    if (historicalData) return;
    if (Array.isArray(historicalBkItems)) {
      setErrorMsg("");
      setItems(historicalBkItems as BkPlgPjlApiItem[]);
      return;
    }
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetch(
        `/api/bk-admin/plg-pjl?ym=${encodeURIComponent(activeMonth)}`,
        { headers: authHeaders() }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setErrorMsg(json?.error || "Gagal memuat data PLG & PJL dari BK.");
        return;
      }
      setItems(Array.isArray(json.items) ? json.items : []);
    } catch (e: any) {
      setErrorMsg(e?.message || "Gagal menghubungi server.");
    } finally {
      setLoading(false);
    }
  }, [activeMonth, authHeaders, historicalData, historicalBkItems]);

  useEffect(() => {
    void loadPlgPjl();
  }, [loadPlgPjl]);

  const computedEntries = useMemo<ComputedYlEntry[]>(() => {
    return items.map((item) => {
      const state = normalizeViewerState(item.state_data || {}) as Record<string, any>;
      const kc = {
        ...KPDEF,
        ...(state.kp || {}),
        nama: state.kp?.nama || item.nama || item.yl_id,
        kode: state.kp?.kode || item.yl_id,
        area: state.kp?.area || item.area || KPDEF.area,
      };
      // Pasang master Joss (LHP/realisasi, breakdown, BB) seperti di HP YL, supaya angka sama
      const masterWrap = (item as any).master;
      if (masterWrap && masterWrap.data && typeof masterWrap.data === "object") {
        applyMasterToBkState(state, { rev: Math.max(1, Number(masterWrap.rev || 0)), data: masterWrap.data });
      }
      const jossOn = Boolean(state.master && state.master.data);
      const rk = rkBuild(state, activeMonth, jossOn);
      const met = rkMet(rk, kc);
      return { item, state, kc, rk, met };
    });
  }, [items, activeMonth]);

  useEffect(() => {
    if (
      selectedYl !== "ALL" &&
      computedEntries.length > 0 &&
      !computedEntries.some((e) => e.item.yl_id === selectedYl)
    ) {
      setSelectedYl("ALL");
    }
  }, [computedEntries, selectedYl]);

  // Report KP hanya per YL: bila masih "Semua YL", otomatis pilih YL pertama
  useEffect(() => {
    if (subTab === "kp" && selectedYl === "ALL" && computedEntries.length > 0) {
      setSelectedYl(computedEntries[0].item.yl_id);
    }
  }, [subTab, selectedYl, computedEntries]);

  const selectedEntry = useMemo(
    () =>
      selectedYl === "ALL"
        ? null
        : computedEntries.find((e) => e.item.yl_id === selectedYl) || null,
    [computedEntries, selectedYl]
  );

  // Agregasi Total Tim untuk Rekap
  const teamRekap = useMemo(() => {
    const pv: Record<string, number> = { OM: 0, OS: 0, YO: 0, YT: 0 };
    const lv: Record<string, number> = { OM: 0, OS: 0, YO: 0, YT: 0 };
    const catPj: Record<string, number> = {
      Rumah: 0,
      Pasar: 0,
      Sekolah: 0,
      Kantor: 0,
      Ruko: 0,
      Toko: 0,
      Lain: 0,
    };
    let pj = 0;
    let lhp = 0;
    let plg = 0;
    let pb = 0;
    let pr = 0;
    let akm = 0;
    let ge3 = 0;
    let sumJad = 0;
    let sumRk = 0;
    let sumRa = 0;
    let sumRb = 0;
    let sumPbv = 0;
    let sumPop = 0;
    let activeDaysCount = 0;

    computedEntries.forEach(({ rk, met, kc }) => {
      if (rk.days > 0) activeDaysCount++;
      pj += Number(met.pj || 0);
      lhp += Number(met.lhp || 0);
      P.forEach((p: string) => {
        pv[p] += Number(met.pv?.[p] || 0);
        lv[p] += Number(met.lv?.[p] || 0);
      });
      Object.keys(catPj).forEach((k) => {
        catPj[k] += Number(met.cat?.[k]?.pj || 0);
      });
      plg += Number(met.rumah?.plg || 0);
      pb += Number(met.rumah?.pb || 0);
      pr += Number(met.rumah?.pr || 0);
      akm += Number(met.rumah?.akm || 0);
      ge3 += Number(met.rumah?.ge3 || 0);
      sumJad += Number(rk.rm?.jad || 0);
      sumRk += Number(rk.rm?.rk || 0);
      sumRa += Number(rk.rm?.ra || 0);
      sumRb += Number(rk.rm?.rb || 0);
      sumPbv += Number(rk.rm?.pbv || 0);
      sumPop += Number(kc.est || 0) || Number(kc.kk || 0);
    });

    const cat: Record<string, { pj: number; pct: number }> = {};
    Object.keys(catPj).forEach((k) => {
      cat[k] = {
        pj: catPj[k],
        pct: pj ? (catPj[k] / pj) * 100 : 0,
      };
    });

    return {
      activeCount: activeDaysCount,
      pj,
      lhp,
      pv,
      lv,
      cat,
      pop: sumPop ? (plg / sumPop) * 100 : 0,
      rumah: {
        plg,
        pb,
        pr,
        kunj: sumJad ? Math.min(100, (sumRk / sumJad) * 100) : 0,
        ada: sumRk ? (sumRa / sumRk) * 100 : 0,
        beli: sumRk ? (sumRb / sumRk) * 100 : 0,
        akm,
        frek: plg ? (sumRb - sumPbv) / plg : 0,
        ge3,
        ge3p: plg ? (ge3 / plg) * 100 : 0,
      },
    };
  }, [computedEntries]);

  // RRK sheet memoized
  const rrkData = useMemo(() => {
    if (subTab !== "rrk" || !/^\d{4}-\d{2}$/.test(activeMonth)) return null;
    const [yy, mm] = activeMonth.split("-").map(Number);
    const nDay = new Date(yy, mm, 0).getDate();
    const todayStr = localIsoToday();
    const isCur = activeMonth === todayStr.slice(0, 7);
    const pEnd = isCur ? todayStr : `${activeMonth}-${String(nDay).padStart(2, "0")}`;
    const weeks = rrkWeeks(activeMonth, nDay);

    if (selectedEntry) {
      return {
        pEnd,
        nDay,
        sheet: rrkSheet(selectedEntry.state, selectedEntry.kc, weeks, pEnd),
      };
    }
    if (computedEntries.length === 0) return null;
    return {
      pEnd,
      nDay,
      sheet: buildTeamRrkSheet(computedEntries, weeks, pEnd),
    };
  }, [subTab, activeMonth, selectedEntry, computedEntries]);

  // KP sheet memoized
  const kpData = useMemo(() => {
    if (subTab !== "kp" || !/^\d{4}-\d{2}$/.test(activeMonth)) return null;
    // KP hanya per YL (tampilan gabungan semua YL dihapus)
    if (selectedEntry) {
      return kpBuild(
        selectedEntry.state,
        activeMonth,
        Boolean(selectedEntry.state.master && selectedEntry.state.master.data)
      );
    }
    return null;
  }, [subTab, activeMonth, selectedEntry]);

  if (historicalData) {
    return (
      <LegacyArchiveFallback
        historicalMonth={activeMonth}
        historicalData={historicalData}
        ylList={ylList}
      />
    );
  }

  const handleDownloadXlsx = () => {
    try {
      const ymCompact = activeMonth.replace("-", "");
      if (subTab === "rekap") {
        if (computedEntries.length === 0) return;
        const sheet = selectedEntry
          ? rkSheet(selectedEntry.rk, selectedEntry.kc, activeMonth)
          : buildTeamRekapSheet(computedEntries, activeMonth);
        const blob = kpXlsx(sheet);
        const namePart = selectedEntry
          ? shortYlLabel(selectedEntry.item.nama, selectedEntry.item.yl_id).replace(/\W/g, "")
          : "SEMUA_YL";
        downloadBlob(blob, { filename: `PLGPJL_Rekap_${namePart}_${ymCompact}.xlsx` });
        setExportMsg("File Excel Rekap berhasil diunduh.");
      } else if (subTab === "rrk" && rrkData) {
        const [yy, mm] = activeMonth.split("-").map(Number);
        const nDay = new Date(yy, mm, 0).getDate();
        const last = Math.min(nDay, Number(rrkData.pEnd.slice(8)) || nDay);
        const weeksDl = rrkWeeks(activeMonth, last);
        const sheet = selectedEntry
          ? rrkSheet(selectedEntry.state, selectedEntry.kc, weeksDl, rrkData.pEnd)
          : buildTeamRrkSheet(computedEntries, weeksDl, rrkData.pEnd);
        const blob = kpXlsx(sheet);
        const namePart = selectedEntry
          ? shortYlLabel(selectedEntry.item.nama, selectedEntry.item.yl_id).replace(/\W/g, "")
          : "SEMUA_YL";
        downloadBlob(blob, { filename: `ReportRRK_${namePart}_${ymCompact}.xlsx` });
        setExportMsg("File Excel RRK berhasil diunduh.");
      } else if (subTab === "kp" && kpData) {
        const blob = kpXlsx(kpData);
        const namePart = selectedEntry
          ? shortYlLabel(selectedEntry.item.nama, selectedEntry.item.yl_id).replace(/\W/g, "")
          : "SEMUA_YL";
        downloadBlob(blob, { filename: `ReportKP_${namePart}_${ymCompact}.xlsx` });
        setExportMsg("File Excel KP berhasil diunduh.");
      }
      setTimeout(() => setExportMsg(""), 4000);
    } catch (e: any) {
      setErrorMsg(`Gagal membuat Excel: ${e?.message || e}`);
    }
  };

  const renderRekapSections = (
    m: any,
    title: string,
    subtitle: string
  ) => {
    const rh = m.rumah;
    const C = m.cat;
    const selisih = m.lhp ? m.pj - m.lhp : null;
    const fv = (x: number | null, t: "1" | "i" | "p" | "s") => {
      if (x == null) return "–";
      if (t === "i") return fmtInt(x);
      if (t === "p") return `${fmt2(x)}%`;
      if (t === "s") return `${x > 0 ? "+" : ""}${fmt1(x)}`;
      return fmt1(x);
    };

    const sections: Array<{
      t: string;
      rows: Array<[string, number | null, "1" | "i" | "p" | "s"]>;
    }> = [
      {
        t: "Ringkasan Penjualan (Rata-rata / hari)",
        rows: [
          ["Rata2 KP", m.pj, "1"],
          ["Rata2 LHP", m.lhp, "1"],
          ...P.map((p: string): [string, number, "1"] => [`Varian ${p}`, m.pv[p] || 0, "1"]),
        ],
      },
      {
        t: "Pelanggan Rumah",
        rows: [
          ["PLG Rumah Aktif", rh.plg, "i"],
          ["PB Baru", rh.pb, "i"],
          ["PB Refresh", rh.pr, "i"],
          ["% Rumah Kunjung", rh.kunj, "p"],
          ["% Rumah Ada", rh.ada, "p"],
          ["% Rumah Beli", rh.beli, "p"],
          ["AKM Rumah Beli", rh.akm, "i"],
          ["Frekuensi Beli / PLG", rh.frek, "1"],
          ["PLG ≥ 3x Beli", rh.ge3, "i"],
          ["% PLG ≥ 3x Beli", rh.ge3p, "p"],
          ["% Yakult vs Populasi", m.pop, "p"],
        ],
      },
      {
        t: "Rata-rata Penjualan per Kategori",
        rows: [
          ["Rumah", C.Rumah.pj, "1"],
          ["% Rumah", C.Rumah.pct, "p"],
          ["Pasar", C.Pasar.pj, "1"],
          ["Sekolah", C.Sekolah.pj, "1"],
          ["Kantor", C.Kantor.pj, "1"],
          ["Ruko", C.Ruko.pj, "1"],
          ["Toko", C.Toko.pj, "1"],
          ["Lain-lain + IB", C.Lain.pj, "1"],
          ["Selisih", selisih, "s"],
        ],
      },
    ];

    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-[11px] text-slate-600 mt-0.5">{subtitle}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Keterangan</th>
                <th className="px-3 py-2 text-right font-semibold">
                  {formatMonthLabel(activeMonth)}
                </th>
              </tr>
            </thead>
            <tbody>
              {sections.flatMap((sc) => [
                <tr key={`h-${sc.t}`}>
                  <td
                    colSpan={2}
                    className="px-3 py-1.5 text-xs font-bold text-slate-900 bg-slate-50 border-y border-slate-200"
                  >
                    {sc.t}
                  </td>
                </tr>,
                ...sc.rows.map(([label, val, type]) => (
                  <tr key={`${sc.t}-${label}`} className="border-b border-slate-100">
                    <td className="px-3 py-1.5 text-slate-800">{label}</td>
                    <td
                      className={`px-3 py-1.5 text-right tabular-nums font-semibold ${
                        type === "s" && val != null
                          ? val >= 0
                            ? "text-emerald-700"
                            : "text-red-700"
                          : "text-slate-900"
                      }`}
                    >
                      {fv(val, type)}
                    </td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Kontrol BK PLG & PJL */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-red-600 shrink-0" />
              <span>PLG &amp; PJL (Buku Kunjung)</span>
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Sumber data langsung dari Buku Kunjung YL &middot; Periode{" "}
              <b className="text-neutral-800 dark:text-neutral-200">
                {formatMonthLabel(activeMonth)}
              </b>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={activeMonth}
              onChange={(e) => setActiveMonth(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-bold text-neutral-900 dark:text-neutral-100 cursor-pointer"
              title="Pilih Bulan BK"
            />
            <button
              type="button"
              onClick={() => void loadPlgPjl()}
              disabled={loading}
              className="h-9 px-3 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Muat Ulang</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadXlsx}
              disabled={computedEntries.length === 0}
              className="h-9 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh .xlsx</span>
            </button>
          </div>
        </div>

        {/* Filter Sub-Tab + Pilih YL */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          <div className="inline-flex p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800 gap-1">
            {(
              [
                ["rekap", "Rekap (PLG & PJL)"],
                ["rrk", "RRK"],
                ["kp", "Report KP"],
              ] as Array<[BkSubTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSubTab(id);
                  if (id === "kp") setKpFull(true);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  subTab === id
                    ? "bg-red-700 text-white shadow-xs"
                    : "text-neutral-700 dark:text-neutral-300 hover:bg-white/70 dark:hover:bg-neutral-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 min-w-[220px] flex-1 sm:flex-initial">
            <Users className="w-4 h-4 text-neutral-500 shrink-0" />
            <select
              value={selectedYl}
              onChange={(e) => setSelectedYl(e.target.value)}
              aria-label="Pilih Yakult Lady"
              className="w-full sm:w-64 h-9 px-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-bold text-neutral-900 dark:text-neutral-100 cursor-pointer"
            >
              {subTab !== "kp" && (
                <option value="ALL">
                  Semua YL (Total Tim · {computedEntries.length} YL)
                </option>
              )}
              {computedEntries.map((ent) => (
                <option key={ent.item.yl_id} value={ent.item.yl_id}>
                  {shortYlLabel(ent.item.nama, ent.item.yl_id)}
                  {ent.item.area ? ` (${shortArea(ent.item.area, ent.item.yl_id)})` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeMonth < BK_CUTOFF_MONTH && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Format BK baru mulai berlaku resmi pada <b>Desember 2026</b>. Data bulan sebelum Desember 2026 tetap tersimpan aman di menu <b>Arsip</b>.
            </span>
          </div>
        )}

        {exportMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800">
            {exportMsg}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-800">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Konten Utama dalam permukaan terang BK */}
      <div className="bk-light-surface">
        {loading && items.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center">
            <div className="w-8 h-8 border-4 border-red-700 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs font-semibold text-slate-600">
              Memuat data Buku Kunjung YL...
            </p>
          </div>
        ) : computedEntries.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600">
            Belum ada akun BK YL aktif atau data tersimpan untuk periode{" "}
            <b>{formatMonthLabel(activeMonth)}</b>.
          </div>
        ) : (
          <>
            {/* SUBTAB 1: REKAP */}
            {subTab === "rekap" && (
              <div className="space-y-4">
                {selectedEntry ? (
                  selectedEntry.rk.days === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-600">
                      <b>{selectedEntry.kc.nama}</b> belum memiliki transaksi BK tersimpan di bulan{" "}
                      <b>{formatMonthLabel(activeMonth)}</b>.
                    </div>
                  ) : (
                    renderRekapSections(
                      selectedEntry.met,
                      `Rekap BK — ${selectedEntry.kc.nama}`,
                      `${selectedEntry.kc.area} · Rata2 dibagi ${selectedEntry.rk.dv} hari (hari realisasi periode). Selisih = Rata2 KP − Rata2 LHP.`
                    )
                  )
                ) : (
                  <>
                    {renderRekapSections(
                      teamRekap,
                      `Rekap BK — Total Tim (${computedEntries.length} YL)`,
                      `${teamRekap.activeCount} YL memiliki realisasi BK di ${formatMonthLabel(
                        activeMonth
                      )}. Angka rata-rata adalah penjumlahan rata-rata harian seluruh YL aktif.`
                    )}

                    {/* Rincian Per YL + Baris Total Tim */}
                    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">
                            Rincian Rekap Per Yakult Lady
                          </h3>
                          <p className="text-[11px] text-slate-600">
                            Klik nama YL untuk melihat tampilan Rekap individu.
                          </p>
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11px] whitespace-nowrap">
                          <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                            <tr>
                              <th className="text-left px-2.5 py-2 font-bold sticky left-0 bg-slate-100 z-10 border-r border-slate-200">
                                Yakult Lady
                              </th>
                              <th className="px-2 py-2 text-right font-semibold">Hari</th>
                              <th className="px-2 py-2 text-right font-bold text-red-700">Rata2 KP</th>
                              <th className="px-2 py-2 text-right font-semibold">Rata2 LHP</th>
                              <th className="px-2 py-2 text-right font-semibold">Selisih</th>
                              <th className="px-2 py-2 text-right font-semibold">PLG Rmh</th>
                              <th className="px-2 py-2 text-right font-semibold">PB</th>
                              <th className="px-2 py-2 text-right font-semibold">PR</th>
                              <th className="px-2 py-2 text-right font-semibold">% Kunj</th>
                              <th className="px-2 py-2 text-right font-semibold">% Ada</th>
                              <th className="px-2 py-2 text-right font-semibold">% Beli</th>
                              <th className="px-2 py-2 text-right font-semibold">AKM RB</th>
                              <th className="px-2 py-2 text-right font-semibold">Frek</th>
                              <th className="px-2 py-2 text-right font-semibold">&ge;3x</th>
                              <th className="px-2 py-2 text-right font-semibold">Rumah</th>
                              <th className="px-2 py-2 text-right font-semibold">Pasar</th>
                              <th className="px-2 py-2 text-right font-semibold">Sekolah</th>
                              <th className="px-2 py-2 text-right font-semibold">Kantor</th>
                              <th className="px-2 py-2 text-right font-semibold">Ruko</th>
                              <th className="px-2 py-2 text-right font-semibold">Toko</th>
                              <th className="px-2 py-2 text-right font-semibold">Lain+IB</th>
                            </tr>
                          </thead>
                          <tbody>
                            {computedEntries.map(({ item, rk, met }) => {
                              const rh = met.rumah;
                              const C = met.cat;
                              const sel = met.lhp ? met.pj - met.lhp : null;
                              return (
                                <tr
                                  key={item.yl_id}
                                  className="border-b border-slate-100 hover:bg-slate-50"
                                >
                                  <td className="px-2.5 py-1.5 sticky left-0 bg-white border-r border-slate-200 font-semibold">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedYl(item.yl_id)}
                                      className="text-left text-blue-700 hover:underline cursor-pointer"
                                    >
                                      {shortYlLabel(item.nama, item.yl_id)}
                                    </button>
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{rk.dv || 0}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums font-bold text-slate-900">
                                    {fmt1(met.pj)}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">
                                    {fmt1(met.lhp)}
                                  </td>
                                  <td
                                    className={`px-2 py-1.5 text-right tabular-nums font-semibold ${
                                      sel == null
                                        ? "text-slate-400"
                                        : sel >= 0
                                        ? "text-emerald-700"
                                        : "text-red-700"
                                    }`}
                                  >
                                    {sel == null ? "–" : `${sel > 0 ? "+" : ""}${fmt1(sel)}`}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(rh.plg)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(rh.pb)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(rh.pr)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(rh.kunj)}%</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(rh.ada)}%</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(rh.beli)}%</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(rh.akm)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(rh.frek)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(rh.ge3)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Rumah.pj)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Pasar.pj)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Sekolah.pj)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Kantor.pj)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Ruko.pj)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Toko.pj)}</td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt1(C.Lain.pj)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                              <td className="px-2.5 py-2 sticky left-0 bg-slate-100 border-r border-slate-200">
                                TOTAL TIM
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">–</td>
                              <td className="px-2 py-2 text-right tabular-nums text-red-700">
                                {fmt1(teamRekap.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.lhp)}
                              </td>
                              <td
                                className={`px-2 py-2 text-right tabular-nums ${
                                  !teamRekap.lhp
                                    ? "text-slate-500"
                                    : teamRekap.pj - teamRekap.lhp >= 0
                                    ? "text-emerald-700"
                                    : "text-red-700"
                                }`}
                              >
                                {!teamRekap.lhp
                                  ? "–"
                                  : `${teamRekap.pj - teamRekap.lhp > 0 ? "+" : ""}${fmt1(
                                      teamRekap.pj - teamRekap.lhp
                                    )}`}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmtInt(teamRekap.rumah.plg)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmtInt(teamRekap.rumah.pb)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmtInt(teamRekap.rumah.pr)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.rumah.kunj)}%
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.rumah.ada)}%
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.rumah.beli)}%
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmtInt(teamRekap.rumah.akm)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.rumah.frek)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmtInt(teamRekap.rumah.ge3)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Rumah.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Pasar.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Sekolah.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Kantor.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Ruko.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Toko.pj)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums">
                                {fmt1(teamRekap.cat.Lain.pj)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* SUBTAB 2: RRK */}
            {subTab === "rrk" && rrkData && (
              <div className="space-y-3">
                <div className="bg-white rounded-xl border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
                  {selectedEntry
                    ? `RRK ${selectedEntry.kc.nama} (${selectedEntry.kc.area}) · Semua minggu bulan ${formatMonthLabel(
                        activeMonth
                      )} tampil bertumpuk ke bawah.`
                    : `RRK Gabungan Total Tim (${computedEntries.length} YL) · Penjualan dikelompokkan per sesi & potensi setiap hari.`}
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-2 shadow-xs">
                  <SheetView M={rrkData.sheet} cw={96} />
                </div>
              </div>
            )}

            {/* SUBTAB 3: REPORT KP — hanya per YL, langsung layar penuh */}
            {subTab === "kp" && kpData && (() => {
              const kpTools = (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={kpLock} onChange={(e) => setKpLock(e.target.checked)} />
                    <span>Kunci kolom nama</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden h-8">
                      <button type="button" onClick={() => kpCtl.zout && kpCtl.zout()} aria-label="Perkecil" className="w-8 h-full text-base font-bold text-slate-800 hover:bg-slate-100 cursor-pointer">−</button>
                      <button type="button" onClick={() => kpCtl.reset && kpCtl.reset()} aria-label="Reset zoom normal" title="Reset ke ukuran normal (100%)" className="min-w-[52px] h-full px-1 border-x border-slate-300 text-xs font-bold text-slate-800 tabular-nums hover:bg-slate-100 cursor-pointer">{Math.round(kpZoom * 100)}%</button>
                      <button type="button" onClick={() => kpCtl.zin && kpCtl.zin()} aria-label="Perbesar" className="w-8 h-full text-base font-bold text-slate-800 hover:bg-slate-100 cursor-pointer">+</button>
                    </div>
                    <button type="button" onClick={() => kpCtl.fit && kpCtl.fit()} aria-label="Pas lebar layar" title="Tampilkan seluruh kolom pas layar" className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-100 cursor-pointer">Pas</button>
                  </div>
                </div>
              );
              if (kpFull) {
                return createPortal(
                  <div className="bk-light-surface fixed inset-x-0 top-0 z-[9999] bg-slate-50 flex flex-col gap-2 p-2" style={{ height: "100dvh" }}>
                    <div className="shrink-0 flex flex-wrap items-center gap-2">
                      <select
                        value={selectedYl}
                        onChange={(e) => setSelectedYl(e.target.value)}
                        aria-label="Pilih Yakult Lady"
                        className="h-8 min-w-0 flex-1 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 cursor-pointer"
                      >
                        {computedEntries.map((ent) => (
                          <option key={ent.item.yl_id} value={ent.item.yl_id}>
                            {shortYlLabel(ent.item.nama, ent.item.yl_id)}
                            {ent.item.area ? ` (${shortArea(ent.item.area, ent.item.yl_id)})` : ""}
                          </option>
                        ))}
                      </select>
                      <button type="button" onClick={handleDownloadXlsx} className="h-8 px-3 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer">Unduh .xlsx</button>
                      <button type="button" onClick={() => setKpFull(false)} className="h-8 px-3 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer">Tutup</button>
                    </div>
                    <div className="shrink-0">{kpTools}</div>
                    <TypedKPViewer M={kpData} lock={kpLock} ctl={kpCtl} onZoom={setKpZoom} />
                  </div>,
                  document.body
                );
              }
              return (
                <div className="space-y-3">
                  <div className="bg-white rounded-xl border border-slate-200 px-3 py-2.5 space-y-2">
                    {kpTools}
                    <button type="button" onClick={() => setKpFull(true)} className="h-8 px-3 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer">Layar penuh</button>
                  </div>
                  <div className="flex flex-col min-h-0" style={{ height: "75dvh" }}>
                    <TypedKPViewer M={kpData} lock={kpLock} ctl={kpCtl} onZoom={setKpZoom} />
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}

export const PlgPjlView = React.memo(PlgPjlViewInner);
