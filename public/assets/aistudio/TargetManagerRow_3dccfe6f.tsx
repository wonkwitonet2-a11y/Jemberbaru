import React from "react";
import { cleanYlName } from "../types";

// Target / Bulan Lalu / Tahun Lalu per YL, sekarang PER VARIAN (YO/OM/OS/YT).
// Data lama (hanya total: target, bln_lalu, thn_lalu) tetap terbaca. Bila varian sudah diisi,
// total = jumlah varian (otomatis), sehingga semua layar lain yang memakai total tidak berubah.
export const TARGET_GROUPS = ["target", "bln_lalu", "thn_lalu"] as const;
export const TARGET_VARIANTS = ["yo", "om", "os", "yt"] as const;
export type TargetEntry = {
  target: number;
  bln_lalu: number;
  thn_lalu: number;
  [key: string]: number;
};

export const targetFieldKey = (groupIdx: number, variantIdx: number) =>
  `${TARGET_GROUPS[groupIdx]}_${TARGET_VARIANTS[variantIdx]}`;

// Kolom grid 0..11 -> (grup, varian)
export const targetColToField = (c: number) => ({
  group: TARGET_GROUPS[Math.floor(c / 4)] ?? "target",
  key: targetFieldKey(Math.floor(c / 4), c % 4),
});

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

interface TargetManagerRowProps {
  yl: any;
  idx: number;
  targetYLMap: Record<string, TargetEntry>;
  setTargetYLMap: React.Dispatch<React.SetStateAction<Record<string, TargetEntry>>>;
  getTargetCellProps: (r: number, c: number) => { className?: string; [key: string]: any };
  renderTargetSelectionHandle?: (r: number, c: number) => React.ReactNode;
  selectTargetRow: (idx: number) => void;
  setTargetGridSelection?: any;
  handleTargetGridPaste?: any;
}

const formatVal = (v: any) => {
  if (v === undefined || v === null || v === "") return "0";
  const num = Number(v);
  if (isNaN(num)) return "0";
  return num.toLocaleString("id-ID", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
};

// Satu baris tabel Target per YL. Memoized supaya hanya render ulang bila datanya berubah.
function TargetManagerRowInner({
  yl,
  idx,
  targetYLMap,
  getTargetCellProps,
  renderTargetSelectionHandle,
  selectTargetRow,
}: TargetManagerRowProps) {
  const ylTgt: TargetEntry = targetYLMap[yl.area] ?? { target: 0, bln_lalu: 0, thn_lalu: 0 };

  return (
    <tr className="bd-row hover:bg-[var(--bg-hover)] transition-colors">
      <td data-r={idx} className="bd-td-name" onClick={() => selectTargetRow(idx)}>
        <span className="bd-td-code">{yl.area}</span>
        <span>{cleanYlName(yl.nama)}</span>
      </td>
      {TARGET_GROUPS.map((g, gi) => (
        <React.Fragment key={g}>
          <td className="bd-td bd-num font-bold bg-[var(--bg-hover)] text-neutral-900 dark:text-white">
            <span className="block truncate">{formatVal(ylTgt[g])}</span>
          </td>
          {TARGET_VARIANTS.map((v, vi) => {
            const c = gi * 4 + vi;
            const cellProps = getTargetCellProps(idx, c);
            return (
              <td
                key={v}
                {...cellProps}
                className={`bd-td bd-num select-none relative bd-v-${v} ${cellProps.className || ""}`}
              >
                <span className="block truncate font-bold">{formatVal(ylTgt[`${g}_${v}`])}</span>
                {renderTargetSelectionHandle && renderTargetSelectionHandle(idx, c)}
              </td>
            );
          })}
        </React.Fragment>
      ))}
    </tr>
  );
}

export const TargetManagerRow = React.memo(TargetManagerRowInner);
