import React from "react";
import type { GridSelection } from "./useSimpleGrid";

export interface WeekRange { label: string; start: number; end: number }

// Minggu Senin–Minggu. M1 = tanggal 1 s/d Minggu pertama (bisa parsial), dst.
// month format "YYYY-MM". Bulan tertentu bisa menghasilkan 6 minggu (M6).
export function getWeekRanges(month: string): WeekRange[] {
  const [y, m] = String(month || "").split("-").map(Number);
  if (!y || !m) return [];
  const daysInMonth = new Date(y, m, 0).getDate();
  const weeks: WeekRange[] = [];
  let start = 1;
  for (let d = 1; d <= daysInMonth; d++) {
    const dow = new Date(y, m - 1, d).getDay(); // 0 = Minggu
    if (dow === 0 || d === daysInMonth) {
      weeks.push({ label: `M${weeks.length + 1}`, start, end: d });
      start = d + 1;
    }
  }
  return weeks;
}

interface BreakdownGridRowProps {
  // Rentang tanggal yang ditampilkan (mis. 1–4 untuk M1). Kosong = pakai breakdownDateRange.
  rangeStart?: number;
  rangeEnd?: number;
  // Bila diisi, hanya tanggal-tanggal ini yang digambar (tanggal kunjungan). Nomor kolom tetap memakai tanggal asli.
  visibleDays?: number[];
  // Tampilkan kolom Akm Mingguan (jumlah rentang tanggal di atas) sebelum akumulasi bulanan
  showWeekAkm?: boolean;
  // Mode ringkas (Realisasi): tiap tanggal hanya 2 kolom baca-saja: (YO+OM+OS) dan YT
  collapsed?: boolean;
  // Tambah kolom Total baca-saja di tiap tanggal (saat varian dibuka)
  showDayTotal?: boolean;
  yl: any;
  rIdx: number;
  activeGridMap: any;
  targetYLMap: any;
  breakdownDateRange: string;
  gridSelection?: GridSelection | null;
  getCellProps?: (r: number, c: number) => { className?: string; [key: string]: any };
  renderSelectionHandle?: (r: number, c: number) => React.ReactNode;
  selectRow?: (r: number) => void;
  kompenBersih?: number;
  // Legacy / fallback props if needed
  isFillDragging?: boolean;
  fillHoverCell?: { r: number; c: number } | null;
  isGridDragging?: boolean;
  touchStartRef?: React.MutableRefObject<any>;
  setGridSelection?: React.Dispatch<React.SetStateAction<GridSelection | null>>;
  setIsGridDragging?: (val: boolean) => void;
  setFillHoverCell?: React.Dispatch<React.SetStateAction<{ r: number; c: number } | null>>;
  handleTouchMoveGrid?: (e: React.TouchEvent) => void;
  handleBreakdownCellChange?: (area: string, day: number, item: "yo" | "om" | "os" | "yt", val: number) => void;
  handlePasteIntoGrid?: (text: string, origin: { r: number; c: number }) => void;
  setIsBreakdownMenuOpen?: (open: boolean) => void;
  setBreakdownMenuPos?: (pos: { x: number; y: number } | null) => void;
}

function BreakdownGridRowInner({
  yl,
  rIdx,
  activeGridMap,
  targetYLMap,
  breakdownDateRange,
  gridSelection,
  getCellProps,
  renderSelectionHandle,
  selectRow,
  kompenBersih = 0,
  rangeStart,
  rangeEnd,
  visibleDays,
  showWeekAkm = false,
  collapsed = false,
  showDayTotal = false,
}: BreakdownGridRowProps) {
  const area = String(yl.area).substring(0, 3);
  const displayName = String(yl?.nama || "")
    .trim()
    .replace(/^\[\d+\]\s*/, "")
    .replace(/^\d+(?:\s*[-–—.)/:]\s*|\s+)/, "")
    .trim();
  const firstName = displayName.split(/\s+/)[0] || displayName;
  const ylPlan = activeGridMap[area] || { pembagiTanggal: 25, days: {} };

  // Compute grand totals
  let totYo = 0, totOm = 0, totOs = 0, totYt = 0;
  Object.values(ylPlan.days || {}).forEach((d: any) => {
    totYo += Number(d.yo) || 0;
    totOm += Number(d.om) || 0;
    totOs += Number(d.os) || 0;
    totYt += Number(d.yt) || 0;
  });
  const grandTotal = totYo + totOm + totOs + totYt;

  // Active pembagi calculation
  const activePembagi = ylPlan.pembagiTanggal || 25;

  // Rata-rata 4 Item + Total
  const avgYo = activePembagi > 0 ? Math.trunc(totYo / activePembagi) : 0;
  const avgOm = activePembagi > 0 ? Math.trunc(totOm / activePembagi) : 0;
  const avgOs = activePembagi > 0 ? Math.trunc(totOs / activePembagi) : 0;
  const avgYt = activePembagi > 0 ? Math.trunc(totYt / activePembagi) : 0;
  const avgTotal = activePembagi > 0 ? Math.trunc(grandTotal / activePembagi) : 0;

  // Target calculation: Target manager per day * activePembagi
  const tgtObj = targetYLMap[area] || { target: 0, bln_lalu: 0, thn_lalu: 0 };
  const targetTotal = Math.trunc(tgtObj.target ?? 0) * activePembagi;
  const diffTarget = grandTotal - targetTotal;

  const blnLaluTotal = Math.trunc(tgtObj.bln_lalu ?? 0) * activePembagi;
  const diffLM = grandTotal - blnLaluTotal;

  const thnLaluTotal = Math.trunc(tgtObj.thn_lalu ?? 0) * activePembagi;
  const diffLY = grandTotal - thnLaluTotal;

  const daysAll = (
    rangeStart && rangeEnd ? Array.from({ length: rangeEnd - rangeStart + 1 }, (_, i) => rangeStart + i) :
    breakdownDateRange === "1-10" ? Array.from({ length: 10 }, (_, i) => i + 1) :
    breakdownDateRange === "11-20" ? Array.from({ length: 10 }, (_, i) => i + 11) :
    breakdownDateRange === "21-31" ? Array.from({ length: 11 }, (_, i) => i + 21) :
    Array.from({ length: 31 }, (_, i) => i + 1)
  );
  const daysList = visibleDays ? daysAll.filter((d) => visibleDays.includes(d)) : daysAll;

  const nf = (n: number) => Number(n).toLocaleString("id-ID");
  const items: Array<"yo" | "om" | "os" | "yt"> = ["yo", "om", "os", "yt"];

  const numCls = (v: number, extra = "") => `bd-td ${extra} ${v ? "" : "bd-td-zero"}`;
  const diffCls = (v: number) => `bd-td select-text cursor-text ${v >= 0 ? "bd-td-pos" : "bd-td-neg"}`;
  const fmtDiff = (v: number) => (v >= 0 ? `+${nf(v)}` : nf(v));

  return (
    <tr className="bd-row optimized-table-row">
      {/* Nama YL (sticky) */}
      <td className="bd-td-name bd-td" onClick={() => selectRow?.(rIdx)}>
        <span title={displayName}>{firstName}</span>
      </td>

      {/* Sel input harian (blok seleksi ala spreadsheet) */}
      {daysList.flatMap(day => {
        const dData = ylPlan.days?.[String(day)] || { yo: 0, om: 0, os: 0, yt: 0 };
        const dayTotal = (dData.yo || 0) + (dData.om || 0) + (dData.os || 0) + (dData.yt || 0);
        const isUnderTarget = dayTotal > 0 && dayTotal < 400;

        if (collapsed) {
          const s3 = (Number(dData.yo) || 0) + (Number(dData.om) || 0) + (Number(dData.os) || 0);
          const vYt = Number(dData.yt) || 0;
          return [
            <td key={`${area}-${day}-s3`} className={`bd-td bd-td-sum select-text cursor-text ${s3 ? "" : "bd-td-zero"} ${isUnderTarget ? "bd-td-warn" : ""}`}>{nf(s3)}</td>,
            <td key={`${area}-${day}-yt`} className={`bd-td bd-td-sum select-text cursor-text ${vYt ? "" : "bd-td-zero"} ${isUnderTarget ? "bd-td-warn" : ""}`}>{nf(vYt)}</td>,
          ];
        }

        const cells = items.map((item, itemIdx) => {
          // Indeks kolom grid = urutan kolom yang tampil (jadwal kunjungan), supaya paste/copy/isi-seret mengikuti kolom di layar
          const colPos = visibleDays ? visibleDays.indexOf(day) : day - 1;
          const cIdx = colPos * 4 + itemIdx;
          const cellProps = getCellProps ? getCellProps(rIdx, cIdx) : {};
          const val = dData[item] || 0;

          return (
            <td
              key={`${area}-${day}-${item}`}
              {...cellProps}
              className={`bd-td bd-n-${item} select-none ${val ? "" : "bd-td-zero"} ${
                isUnderTarget && !cellProps.className?.includes("!bg-") ? "bd-td-warn" : ""
              } ${cellProps.className || ""}`}
            >
              <span className="block truncate">{nf(val)}</span>
              {renderSelectionHandle && renderSelectionHandle(rIdx, cIdx)}
            </td>
          );
        });
        if (showDayTotal) {
          cells.push(
            <td key={`${area}-${day}-tot`} className={`bd-td bd-td-total select-text cursor-text ${dayTotal ? "" : "bd-td-zero"}`}>{nf(dayTotal)}</td>
          );
        }
        return cells;
      })}

      {/* Akm Mingguan (jumlah tanggal pada minggu terpilih) */}
      {showWeekAkm && (() => {
        const w = { yo: 0, om: 0, os: 0, yt: 0 };
        daysList.forEach(day => {
          const dd = ylPlan.days?.[String(day)];
          w.yo += Number(dd?.yo) || 0; w.om += Number(dd?.om) || 0;
          w.os += Number(dd?.os) || 0; w.yt += Number(dd?.yt) || 0;
        });
        const wt = w.yo + w.om + w.os + w.yt;
        return (
          <>
            <td className={numCls(w.yo, "bd-td-sum bd-g-sum bd-n-yo select-text cursor-text")}>{nf(w.yo)}</td>
            <td className={numCls(w.om, "bd-td-sum bd-g-sum bd-n-om select-text cursor-text")}>{nf(w.om)}</td>
            <td className={numCls(w.os, "bd-td-sum bd-g-sum bd-n-os select-text cursor-text")}>{nf(w.os)}</td>
            <td className={numCls(w.yt, "bd-td-sum bd-g-sum bd-n-yt select-text cursor-text")}>{nf(w.yt)}</td>
            <td className={numCls(wt, "bd-td-total bd-g-sumt select-text cursor-text")}>{nf(wt)}</td>
          </>
        );
      })()}

      {/* Akumulasi 4 item + total */}
      <td className={numCls(totYo, "bd-td-sum bd-g-sum bd-n-yo select-text cursor-text")}>{nf(totYo)}</td>
      <td className={numCls(totOm, "bd-td-sum bd-g-sum bd-n-om select-text cursor-text")}>{nf(totOm)}</td>
      <td className={numCls(totOs, "bd-td-sum bd-g-sum bd-n-os select-text cursor-text")}>{nf(totOs)}</td>
      <td className={numCls(totYt, "bd-td-sum bd-g-sum bd-n-yt select-text cursor-text")}>{nf(totYt)}</td>
      <td className={numCls(grandTotal, "bd-td-total bd-g-sumt select-text cursor-text")}>{nf(grandTotal)}</td>

      {/* Rata-rata 4 item + total */}
      <td className={numCls(avgYo, "bd-td-avg bd-g-avg bd-n-yo select-text cursor-text")}>{nf(avgYo)}</td>
      <td className={numCls(avgOm, "bd-td-avg bd-g-avg bd-n-om select-text cursor-text")}>{nf(avgOm)}</td>
      <td className={numCls(avgOs, "bd-td-avg bd-g-avg bd-n-os select-text cursor-text")}>{nf(avgOs)}</td>
      <td className={numCls(avgYt, "bd-td-avg bd-g-avg bd-n-yt select-text cursor-text")}>{nf(avgYt)}</td>
      <td className="bd-td bd-td-avgt bd-g-avgt select-text cursor-text">{nf(avgTotal)}</td>

      {/* Target & pembanding */}
      <td className={numCls(targetTotal, "bd-td-cmp bd-g-cmp select-text cursor-text")}>{nf(targetTotal)}</td>
      <td className={diffCls(diffTarget)}>{fmtDiff(diffTarget)}</td>
      <td className={numCls(blnLaluTotal, "bd-td-cmp bd-g-cmp select-text cursor-text")}>{nf(blnLaluTotal)}</td>
      <td className={diffCls(diffLM)}>{fmtDiff(diffLM)}</td>
      <td className={numCls(thnLaluTotal, "bd-td-cmp bd-g-cmp select-text cursor-text")}>{nf(thnLaluTotal)}</td>
      <td className={diffCls(diffLY)}>{fmtDiff(diffLY)}</td>

      {/* Kompensasi bersih (kotor − PPh − JKK/JKM − JHT) */}
      <td className={numCls(kompenBersih, "bd-td-komp select-text cursor-text")}>{nf(kompenBersih)}</td>
    </tr>
  );
}

export const BreakdownGridRow = React.memo(BreakdownGridRowInner);

