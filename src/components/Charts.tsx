import { memo, useEffect, useMemo, useRef, useState } from "react";
import { makeNiceAxis, makeUnitAxis, formatAxisLabel } from "../lib/chartAxis";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LabelList,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Area,
  ComposedChart,
} from "recharts";

// Palet warna tema untuk variasi tampilan dashboard (dipakai lintas chart)
export interface DashboardTheme {
  name: string;
  product: string[]; // 4 warna: YO, OM, OS, YT
  sektor: string[]; // warna rotasi untuk sektor
  tren: { penjualan: string; target: string; bulanLalu: string; tahunLalu: string; balikBotol: string };
}

export const DASHBOARD_THEMES: DashboardTheme[] = [
  {
    name: "Corporate Navy",
    product: ["#dc2626", "#eab308", "#ec4899", "#2563eb"], // YO merah, OM kuning-oren, OS pink, YT biru
    sektor: ["#1d4f91", "#0284c7", "#059669", "#d97706", "#475569", "#7c3aed", "#ec4899"],
    tren: { penjualan: "#1d4f91", target: "#059669", bulanLalu: "#d97706", tahunLalu: "#7c3aed", balikBotol: "#0284c7" },
  },
  {
    name: "Segar Emerald",
    product: ["#dc2626", "#eab308", "#ec4899", "#2563eb"],
    sektor: ["#059669", "#0ea5e9", "#f59e0b", "#8b5cf6", "#64748b", "#f43f5e", "#84cc16"],
    tren: { penjualan: "#059669", target: "#f59e0b", bulanLalu: "#0ea5e9", tahunLalu: "#f43f5e", balikBotol: "#84cc16" },
  },
  {
    name: "Modern Indigo",
    product: ["#dc2626", "#eab308", "#ec4899", "#2563eb"],
    sektor: ["#4f46e5", "#f43f5e", "#14b8a6", "#eab308", "#64748b", "#ec4899", "#22c55e"],
    tren: { penjualan: "#4f46e5", target: "#22c55e", bulanLalu: "#eab308", tahunLalu: "#ec4899", balikBotol: "#14b8a6" },
  },
];

// Palet warna PATEN untuk produk (tidak ikut berubah saat ganti tema/tampilan)
// YO = Merah, OM = Kuning, OS = Pink, YT = Biru
export const FIXED_PRODUCT_COLORS = ["#dc2626", "#eab308", "#ec4899", "#2563eb"];

// 1. Komposisi Produk - Donut / Bar Chart + Ringkasan Produk
interface KomposisiProps {
  yo: number;
  om: number;
  os: number;
  yt: number;
  height?: number;
  chartType?: "donut" | "bar";
  colors?: string[];
  rataItem?: { YO: number; OM: number; OS: number; YT: number };
}

const KomposisiTooltip = ({ active, payload, total }: any) => {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  const value = Number(item.value || 0);
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="bg-white dark:bg-neutral-900 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs shadow-lg min-w-[140px]">
      <div className="flex items-center gap-1.5 font-bold text-neutral-900 dark:text-neutral-100">
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
        <span>{item.name}</span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3 text-[11px]">
        <span className="text-neutral-600 dark:text-neutral-300 font-medium">Terjual:</span>
        <span className="font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
          {value.toLocaleString("id-ID")} btl <span className="text-neutral-500 dark:text-neutral-400">({pct}%)</span>
        </span>
      </div>
    </div>
  );
};

export const KomposisiProdukChart = memo(function KomposisiProdukChart({
  yo,
  om,
  os,
  yt,
  height,
  chartType = "donut",
  colors,
  rataItem,
}: KomposisiProps) {
  const total = yo + om + os + yt;
  const palette = colors && colors.length >= 4 ? colors : FIXED_PRODUCT_COLORS;
  const allItems = [
    { key: "YO", name: "YO Original", value: yo, rata: rataItem?.YO ?? 0, color: palette[0] },
    { key: "OM", name: "OM Mango", value: om, rata: rataItem?.OM ?? 0, color: palette[1] },
    { key: "OS", name: "OS Stroberi", value: os, rata: rataItem?.OS ?? 0, color: palette[2] },
    { key: "YT", name: "YT Light", value: yt, rata: rataItem?.YT ?? 0, color: palette[3] },
  ];
  const chartData = allItems.filter((d) => d.value > 0);

  const containerHeight = height || 190;
  const pieRadiusOuter = Math.min(82, Math.max(58, Math.floor(containerHeight * 0.38)));
  const pieRadiusInner = Math.floor(pieRadiusOuter * 0.62);
  const totalText = Math.trunc(total).toLocaleString("id-ID");
  const centerFont = Math.max(11, Math.min(16, Math.floor((pieRadiusInner * 2 - 12) / Math.max(4, totalText.length * 0.62))));

  return (
    <div className="flex flex-col w-full gap-3">
      <div className="w-full relative" style={{ height: containerHeight }}>
        {chartData.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center text-xs text-neutral-400 dark:text-neutral-500">
            Belum ada data penjualan produk
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {chartType === "bar" ? (
              <BarChart data={chartData} margin={{ top: 18, right: 10, left: -10, bottom: 2 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                <XAxis dataKey="key" stroke="#94a3b8" fontSize={10} tickLine={false} axisLine={false} />
                <YAxis
                  stroke="#94a3b8"
                  fontSize={9}
                  tickLine={false}
                  axisLine={false}
                  domain={[0, (dataMax: number) => Math.ceil(dataMax * 1.2)]}
                  tickFormatter={(v) => Number(v).toLocaleString("id-ID")}
                />
                <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} content={<KomposisiTooltip total={total} />} />
                <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={38}>
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                  <LabelList
                    dataKey="value"
                    position="top"
                    fontSize={9}
                    className="fill-neutral-600 dark:fill-neutral-300"
                    fontWeight="bold"
                    formatter={(v: number) => Math.trunc(v).toLocaleString("id-ID")}
                  />
                </Bar>
              </BarChart>
            ) : (
              <PieChart>
                <Pie
                  data={chartData}
                  cx="50%"
                  cy="50%"
                  innerRadius={pieRadiusInner}
                  outerRadius={pieRadiusOuter}
                  paddingAngle={3.5}
                  cornerRadius={6}
                  strokeWidth={0}
                  dataKey="value"
                >
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip content={<KomposisiTooltip total={total} />} />
              </PieChart>
            )}
          </ResponsiveContainer>
        )}
        {chartType === "donut" && chartData.length > 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className="text-[10px] text-neutral-500 dark:text-neutral-400 font-semibold uppercase tracking-wider leading-none">
              Total
            </span>
            <span
              className="font-extrabold text-neutral-900 dark:text-white font-mono tabular-nums leading-tight whitespace-nowrap mt-0.5"
              style={{ fontSize: centerFont }}
            >
              {totalText}
            </span>
            <span className="text-[10px] text-neutral-500 dark:text-neutral-400 font-medium leading-none">btl</span>
          </div>
        )}
      </div>

      {/* Rincian produk terpadu dengan capsule share bar */}
      <div className="space-y-2 pt-2 border-t border-[var(--line)] text-xs">
        {allItems.map((entry) => {
          const percentage = total > 0 ? Math.round((entry.value / total) * 100) : 0;
          const barW = entry.value > 0 ? Math.max(4, percentage) : 0;
          return (
            <div key={entry.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
                  <span className="font-semibold text-neutral-800 dark:text-neutral-100 truncate">{entry.name}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                  {rataItem && (
                    <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                      {Math.trunc(entry.rata).toLocaleString("id-ID")}/hr
                    </span>
                  )}
                  <span className="font-bold text-neutral-900 dark:text-white min-w-[32px] text-right">
                    {percentage}%
                  </span>
                </div>
              </div>
              <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${barW}%`, backgroundColor: entry.color }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

// 2. Potensi Sektor Tim - Radar / Bar / Donut Chart
interface SektorProps {
  data: { name: string; value: number; color: string }[];
  chartType?: "radar" | "bar" | "donut";
  colors?: string[];
  accentColor?: string;
  monthlyTargetTotal?: number;
}

const CustomSektorTooltip = ({ active, payload }: any) => {
  if (active && payload && payload.length) {
    const item = payload[0].payload;
    return (
      <div className="bg-white dark:bg-neutral-900 p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs shadow-lg min-w-[150px] z-50">
        <p className="font-bold text-brand-700 dark:text-brand-300 mb-1 pb-1 border-b border-neutral-200 dark:border-neutral-700 flex items-center justify-between gap-2">
          <span>Potensi:</span>
          <span className="text-neutral-900 dark:text-neutral-100 font-semibold">{item.name}</span>
        </p>
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-neutral-600 dark:text-neutral-300 font-medium">Penjualan:</span>
          <span className="font-bold text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
            {Number(item.value || 0).toLocaleString("id-ID")} btl
          </span>
        </div>
      </div>
    );
  }
  return null;
};

export const SektorTimChart = memo(function SektorTimChart({
  data = [],
  chartType = "bar",
  colors,
  accentColor = "#1d4f91",
  monthlyTargetTotal,
}: SektorProps) {
  const coloredData = (data || []).map((d, i) => ({
    ...d,
    color: colors && colors.length ? colors[i % colors.length] : d.color,
  }));

  const sortedCapsuleData = useMemo(
    () => [...coloredData].sort((a, b) => b.value - a.value),
    [coloredData]
  );

  const totalValue = coloredData.reduce((sum, item) => sum + item.value, 0);
  const maxRaw = Math.max(1, ...coloredData.map((d) => d.value));
  void monthlyTargetTotal;
  const ceiling = Math.max(maxRaw * 1.2, 10);
  const radarData = coloredData.map((d) => ({
    ...d,
    radarValue: d.value > 0 ? Math.sqrt(d.value) : 0,
  }));

  if (coloredData.length === 0 || totalValue === 0) {
    return (
      <div className="w-full h-[220px] flex items-center justify-center text-xs text-neutral-400 dark:text-neutral-500">
        Belum ada data penjualan per potensi
      </div>
    );
  }

  if (chartType === "bar") {
    return (
      <div className="w-full flex flex-col gap-3">
        <div className="space-y-2.5">
          {sortedCapsuleData.map((item) => {
            const pct = totalValue > 0 ? Math.round((item.value / totalValue) * 100) : 0;
            const barW = item.value > 0 ? Math.max(6, Math.round((item.value / maxRaw) * 100)) : 0;
            return (
              <div key={item.name} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-neutral-800 dark:text-neutral-100 min-w-0 truncate">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                    <span className="truncate">{item.name}</span>
                  </span>
                  <span className="font-mono tabular-nums font-bold text-neutral-900 dark:text-white shrink-0">
                    {Math.trunc(item.value).toLocaleString("id-ID")}{" "}
                    <span className="font-semibold text-neutral-500 dark:text-neutral-400 text-[11px]">({pct}%)</span>
                  </span>
                </div>
                <div className="h-3 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden p-0.5">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${barW}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex items-center justify-between pt-2 border-t border-[var(--line)] text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
          <span>Total Potensi</span>
          <strong className="text-neutral-900 dark:text-white">{Math.trunc(totalValue).toLocaleString("id-ID")} btl</strong>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full flex flex-col gap-2">
      <div className="w-full h-[210px] sm:h-[225px] relative">
        <ResponsiveContainer width="100%" height="100%">
          {chartType === "radar" ? (
            <RadarChart cx="50%" cy="50%" outerRadius="70%" data={radarData}>
              <PolarGrid stroke="var(--line-strong)" strokeOpacity={0.7} />
              <PolarAngleAxis
                dataKey="name"
                tick={{ fill: "var(--ink-2)", fontSize: 11, fontWeight: 600 }}
              />
              <PolarRadiusAxis domain={[0, Math.sqrt(ceiling)]} tick={false} axisLine={false} />
              <Tooltip content={<CustomSektorTooltip />} />
              <Radar
                name="Penjualan"
                dataKey="radarValue"
                stroke={accentColor}
                strokeWidth={2.2}
                fill={accentColor}
                fillOpacity={0.28}
                dot={{ r: 3, fill: accentColor, stroke: "#fff", strokeWidth: 1.5 }}
              />
            </RadarChart>
          ) : (
            <PieChart>
              <Pie
                data={coloredData}
                cx="50%"
                cy="50%"
                innerRadius={48}
                outerRadius={76}
                paddingAngle={3}
                cornerRadius={5}
                strokeWidth={0}
                dataKey="value"
              >
                {coloredData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip content={<CustomSektorTooltip />} />
            </PieChart>
          )}
        </ResponsiveContainer>
        {chartType === "donut" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Total</span>
            <span className="text-sm font-extrabold font-mono tabular-nums text-neutral-900 dark:text-white">
              {Math.trunc(totalValue).toLocaleString("id-ID")}
            </span>
          </div>
        )}
      </div>

      {/* Ringkasan angka potensi terkompak */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-2 border-t border-[var(--line)] text-[11px]">
        {coloredData.map((item) => {
          const pct = totalValue > 0 ? Math.round((item.value / totalValue) * 100) : 0;
          return (
            <div key={item.name} className="flex items-center justify-between gap-1.5 min-w-0">
              <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300 truncate">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                <span className="truncate font-medium">{item.name}</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-neutral-900 dark:text-white shrink-0">
                {pct}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});

// 3. Semi-Donut Gauge untuk Capaian Target (gaya "Budget" di video)
interface GaugeProps {
  pct: number;
  label?: string;
  subLabel?: string;
  color?: string;
}

export const CapaianGaugeChart = memo(function CapaianGaugeChart({
  pct,
  label = "vs Target",
  subLabel,
  color,
}: GaugeProps) {
  const safePct = Number.isFinite(pct) ? Math.max(0, pct) : 0;
  const fillRatio = Math.min(1, safePct / 100);
  const strokeColor =
    color ||
    (safePct >= 100 ? "#059669" : safePct >= 85 ? "#1d4f91" : safePct >= 70 ? "#d97706" : "#e11d48");

  // Semi-circle radius = 72, center = (90, 82)
  const r = 70;
  const cx = 90;
  const cy = 84;
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - fillRatio);

  return (
    <div className="flex flex-col items-center justify-center w-full">
      <div className="relative w-[180px] h-[98px]">
        <svg viewBox="0 0 180 98" className="w-full h-full overflow-visible" role="img" aria-label={`${label}: ${Math.trunc(safePct)}%`}>
          {/* Track */}
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke="var(--line-strong)"
            strokeOpacity={0.45}
            strokeWidth={14}
            strokeLinecap="round"
          />
          {/* Progress */}
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke={strokeColor}
            strokeWidth={14}
            strokeLinecap="round"
            strokeDasharray={arcLen}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="absolute inset-x-0 bottom-1 flex flex-col items-center text-center pointer-events-none">
          <span className="text-2xl font-extrabold font-mono tabular-nums leading-none text-neutral-900 dark:text-white">
            {Math.trunc(safePct)}%
          </span>
          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 mt-1 leading-none">
            {label}
          </span>
        </div>
      </div>
      {subLabel && (
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 font-medium mt-1 text-center">
          {subLabel}
        </p>
      )}
    </div>
  );
});

// 3b. Tiga gauge sebaris: vs Target, vs Bln Lalu, vs Thn Lalu (warna tiap gauge berbeda)
export interface GaugeRowItem {
  label: string;
  pct: number | null;
  color: string;
  sub?: string;
}

export const GAUGE_ROW_COLORS = {
  target: "#2563eb",
  bulanLalu: "#f59e0b",
  tahunLalu: "#8b5cf6",
} as const;

export const CapaianGaugeRow = memo(function CapaianGaugeRow({ items }: { items: GaugeRowItem[] }) {
  const r = 48;
  const cx = 60;
  const cy = 62;
  const arcLen = Math.PI * r;
  const path = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:gap-3 w-full">
      {items.map((it) => {
        const has = it.pct !== null && Number.isFinite(it.pct);
        const safe = has ? Math.max(0, it.pct as number) : 0;
        const ratio = Math.min(1, safe / 100);
        return (
          <div key={it.label} className="flex flex-col items-center min-w-0">
            <svg
              viewBox="0 0 120 72"
              className="w-full h-auto max-w-[170px] overflow-visible"
              role="img"
              aria-label={`${it.label}: ${has ? Math.trunc(safe) + "%" : "tidak ada data"}`}
            >
              <path d={path} fill="none" stroke="var(--line-strong)" strokeOpacity={0.45} strokeWidth={12} strokeLinecap="round" />
              {has && ratio > 0 && (
                <path
                  d={path}
                  fill="none"
                  stroke={it.color}
                  strokeWidth={12}
                  strokeLinecap="round"
                  strokeDasharray={arcLen}
                  strokeDashoffset={arcLen * (1 - ratio)}
                />
              )}
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                className="fill-neutral-900 dark:fill-white"
                style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}
              >
                {has ? `${Math.trunc(safe)}%` : "–"}
              </text>
            </svg>
            <span className="text-xs font-bold leading-tight mt-1 text-center break-words px-0.5" style={{ color: it.color }}>
              {it.label}
            </span>
            {it.sub && (
              <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400 mt-0.5 text-center leading-tight break-words">
                {it.sub}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
});

// 4. Smooth Gradient Area Chart Perbandingan Harian (gaya "Compare Costs" di video)
interface AreaCompareProps {
  data: { label: string; actual: number; refValue: number }[];
  refLabel?: string;
  primaryColor?: string;
  refColor?: string;
}

const CompareAreaTooltip = ({ active, payload, label, refLabel }: any) => {
  if (!active || !payload || !payload.length) return null;
  const actual = Number(payload.find((p: any) => p.dataKey === "actual")?.value || 0);
  const refVal = Number(payload.find((p: any) => p.dataKey === "refValue")?.value || 0);
  const diff = actual - refVal;
  return (
    <div className="bg-white dark:bg-neutral-900 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs shadow-lg min-w-[155px]">
      <div className="font-bold text-neutral-900 dark:text-neutral-100 mb-1 pb-1 border-b border-neutral-200 dark:border-neutral-700">
        Tgl {label}
      </div>
      <div className="space-y-0.5 text-[11px] font-mono tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-neutral-600 dark:text-neutral-300 font-sans">Penjualan:</span>
          <span className="font-bold text-neutral-900 dark:text-white">{Math.trunc(actual).toLocaleString("id-ID")} btl</span>
        </div>
        {refVal > 0 && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-neutral-600 dark:text-neutral-300 font-sans">{refLabel}:</span>
              <span className="font-semibold text-neutral-700 dark:text-neutral-200">{Math.trunc(refVal).toLocaleString("id-ID")} btl</span>
            </div>
            <div className="flex items-center justify-between gap-3 pt-0.5 border-t border-neutral-100 dark:border-neutral-800">
              <span className="text-neutral-500 font-sans">Selisih:</span>
              <span className={`font-bold ${diff >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                {diff >= 0 ? "+" : "−"}
                {Math.abs(Math.trunc(diff)).toLocaleString("id-ID")}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export const PerformaAreaChart = memo(function PerformaAreaChart({
  data,
  refLabel = "Target",
  primaryColor = "#1d4f91",
  refColor = "#0284c7",
}: AreaCompareProps) {
  if (!data || data.length === 0) {
    return (
      <div className="w-full h-[185px] flex items-center justify-center text-xs text-neutral-400 dark:text-neutral-500">
        Belum ada data perbandingan harian
      </div>
    );
  }

  // Jika baru ada 1 hari transaksi (awal bulan), tampilkan BarChart berdampingan agar penuh & jelas
  if (data.length === 1) {
    const d = data[0];
    const barRows = [
      { name: "Penjualan", value: d.actual, fill: primaryColor },
      ...(d.refValue > 0 ? [{ name: refLabel, value: d.refValue, fill: refColor }] : []),
    ];
    return (
      <div className="w-full flex-1 min-h-[185px]">
        <ResponsiveContainer width="100%" height="100%" minHeight={185}>
          <BarChart data={barRows} margin={{ top: 18, right: 16, left: -12, bottom: 2 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} />
            <YAxis
              stroke="#94a3b8"
              fontSize={9}
              tickLine={false}
              axisLine={false}
              domain={[0, (mx: number) => Math.ceil(mx * 1.2)]}
              tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(v))}
            />
            <Tooltip
              cursor={{ fill: "rgba(148,163,184,0.1)" }}
              formatter={(val: any) => [`${Math.trunc(Number(val) || 0).toLocaleString("id-ID")} btl`, `Tgl ${d.label}`]}
              contentStyle={{
                backgroundColor: "var(--bg-card)",
                borderColor: "var(--line-strong)",
                borderRadius: "0.75rem",
                fontSize: "11px",
              }}
            />
            <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={48}>
              {barRows.map((entry, idx) => (
                <Cell key={idx} fill={entry.fill} />
              ))}
              <LabelList
                dataKey="value"
                position="top"
                fontSize={10}
                fontWeight="bold"
                className="fill-neutral-700 dark:fill-neutral-200"
                formatter={(v: number) => Math.trunc(v).toLocaleString("id-ID")}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  let peakIdx = 0;
  data.forEach((d, idx) => {
    if (d.actual >= data[peakIdx].actual) peakIdx = idx;
  });
  const lastIdx = data.length - 1;

  return (
    <div className="w-full flex-1 min-h-[195px]">
      <ResponsiveContainer width="100%" height="100%" minHeight={195}>
        <ComposedChart data={data} margin={{ top: 12, right: 8, left: -16, bottom: 0 }} barCategoryGap="24%">
          <defs>
            <linearGradient id="areaRefGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={refColor} stopOpacity={0.28} />
              <stop offset="100%" stopColor={refColor} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
          <XAxis dataKey="label" stroke="#94a3b8" fontSize={10} tickLine={false} axisLine={false} minTickGap={14} />
          <YAxis
            stroke="#94a3b8"
            fontSize={9}
            tickLine={false}
            axisLine={false}
            domain={[0, (mx: number) => Math.ceil(mx * 1.14)]}
            tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(v))}
          />
          <Tooltip cursor={{ fill: "rgba(148,163,184,0.1)" }} content={<CompareAreaTooltip refLabel={refLabel} />} />
          <Bar dataKey="actual" name="Penjualan" radius={[6, 6, 0, 0]} maxBarSize={22}>
            {data.map((entry, idx) => {
              const isPeak = idx === peakIdx;
              const isLast = idx === lastIdx;
              const metRef = entry.refValue > 0 && entry.actual >= entry.refValue;
              const fill = isPeak || isLast ? primaryColor : metRef ? refColor : primaryColor;
              const opacity = isPeak || isLast ? 0.95 : metRef ? 0.52 : 0.32;
              return <Cell key={`bar-${idx}`} fill={fill} fillOpacity={opacity} />;
            })}
          </Bar>
          <Area
            type="monotone"
            dataKey="refValue"
            name={refLabel}
            stroke={refColor}
            strokeWidth={2.35}
            fill="url(#areaRefGrad)"
            dot={data.length <= 8 ? { r: 2.5, strokeWidth: 0, fill: refColor } : false}
            activeDot={{ r: 4.5, strokeWidth: 2, stroke: "#fff", fill: refColor }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
});

// 5. Tren Harian: Penjualan - Combo Chart (Dual Y-Axis)
interface TrenDataPoint {
  tanggal: string;
  penjualan: number;
  balikBotol: number;
  target?: number;
  bulanLalu?: number;
  tahunLalu?: number;
}

interface TrenJocProps {
  data: TrenDataPoint[];
  /** Format "YYYY-MM" — dipakai untuk menandai hari Minggu & nama hari. */
  month?: string;
}

// Port persis dari grafik Tren Penjualan JOC (SVG kustom, lebar mengikuti kartu sehingga
// tulisan selalu berukuran asli). Hanya hari bertransaksi yang digambar & disambung.
const JC = { sales: "#ff1744", ok: "#10b981", lm: "#eab308", ly: "#8b5cf6", bb: "#2563eb" };
const HARI_ID = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const BULAN_ID_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const fmtNum = (n: number) => Math.trunc(Number(n) || 0).toLocaleString("id-ID");

interface JocDay { day: number; sold: number; target: number; lm: number; ly: number; bb: number; isSun: boolean; mult: number; }

const JocCell = ({ label, value, sub, valueClass, subClass }: { label: string; value: string; sub?: string; valueClass?: string; subClass?: string }) => (
  <div className="min-w-0 py-1.5 px-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-700/70">
    <span className="block font-sans text-[11px] text-neutral-500 dark:text-neutral-400 leading-tight truncate">{label}</span>
    <span className={`block text-xs sm:text-[13px] font-bold leading-tight whitespace-nowrap font-mono tabular-nums mt-0.5 ${valueClass || ""}`}>{value}</span>
    {sub && <span className={`block text-[11px] leading-tight whitespace-nowrap font-mono tabular-nums mt-0.5 ${subClass || ""}`}>{sub}</span>}
  </div>
);

export const TrenHarianJocChart = memo(function TrenHarianJocChart({ data, month }: TrenJocProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [sel, setSel] = useState<number>(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(280, Math.floor(el.clientWidth));
      setWidth((prev) => (prev === w ? prev : w));
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const { days, today, year, monthIndex } = useMemo(() => {
    const now = new Date();
    const [y0, m0] = (month || "").split("-").map((x) => parseInt(x, 10));
    const ok = Number.isFinite(y0) && Number.isFinite(m0) && m0 >= 1 && m0 <= 12;
    const yy = ok ? y0 : now.getFullYear();
    const mi = ok ? m0 - 1 : now.getMonth();
    const dim = new Date(yy, mi + 1, 0).getDate();
    const isCurrent = yy === now.getFullYear() && mi === now.getMonth();
    const byDay = new Map<number, TrenDataPoint>();
    let maxData = 0;
    (data || []).forEach((p) => {
      const d = parseInt(String(p.tanggal), 10);
      if (Number.isFinite(d) && d > 0) { byDay.set(d, p); if (d > maxData) maxData = d; }
    });
    let td = isCurrent ? now.getDate() : dim;
    td = Math.min(dim, Math.max(td, maxData, 1));
    const list: JocDay[] = [];
    let prevTx = 0;
    for (let d = 1; d <= td; d++) {
      const p = byDay.get(d);
      const sold = p ? Number(p.penjualan) || 0 : 0;
      const isSun = new Date(yy, mi, d).getDay() === 0;
      let mult = 1;
      if (sold > 0) { mult = Math.max(1, d - prevTx); prevTx = d; }
      list.push({
        day: d,
        sold,
        target: p ? Number(p.target) || 0 : 0,
        lm: p ? Number(p.bulanLalu) || 0 : 0,
        ly: p ? Number(p.tahunLalu) || 0 : 0,
        bb: p ? Number(p.balikBotol) || 0 : 0,
        isSun,
        mult,
      });
    }
    return { days: list, today: td, year: yy, monthIndex: mi };
  }, [data, month]);

  const n = days.length;
  const compact = width < 520;

  const g = useMemo(() => {
    const padL = compact ? 38 : 46;
    const padR = compact ? 10 : 16;
    const padT = 14;
    const salesH = compact ? 175 : 205;
    const gap = 28;
    const bbH = compact ? 64 : 72;
    const salesTop = padT;
    const salesBottom = salesTop + salesH;
    const bbTop = salesBottom + gap;
    const bbBottom = bbTop + bbH;
    const H = bbBottom + 26;
    const inset = compact ? 8 : 12;
    const plotW = width - padL - padR;
    const step = n > 1 ? (plotW - 2 * inset) / (n - 1) : 40;
    return { padL, padR, padT, salesH, gap, bbH, salesTop, salesBottom, bbTop, bbBottom, H, inset, plotW, step };
  }, [width, compact, n]);

  const maxSales = Math.max(1, ...days.filter((d) => d.sold > 0).map((d) => Math.max(d.sold, d.target, d.lm, d.ly))) * 1.15;
  const maxBb = Math.max(0, ...days.map((d) => d.bb));
  const salesUnit = maxSales > 30000 ? 5000 : 1000;
  const salesAxis = useMemo(() => makeUnitAxis(maxSales, g.salesH, salesUnit), [maxSales, g.salesH, salesUnit]);
  const bbPx = g.bbH - 6;
  const bbAxis = useMemo(() => makeNiceAxis(maxBb, bbPx), [maxBb, bbPx]);

  const getX = (i: number) => (n > 1 ? g.padL + g.inset + (i / (n - 1)) * (g.plotW - 2 * g.inset) : g.padL + g.plotW / 2);
  const getY = (v: number) => g.salesBottom - salesAxis.scale(v) * g.salesH;

  const labelEvery = g.step >= 20 ? 1 : g.step >= 11 ? 2 : 5;
  const lastRem = n % labelEvery;
  const showLast = labelEvery === 1 || lastRem === 0 || lastRem >= 2;
  const showDayLabel = (d: number) => d === 1 || d === today || (d === n && showLast) || d % labelEvery === 0;

  const txDays = days.map((d, i) => ({ d, i })).filter(({ d }) => d.day <= today && d.sold > 0);
  const lastTx = txDays.length ? txDays[txDays.length - 1].d.day : 0;
  const linePts = (pick: (d: JocDay) => number) => txDays.map(({ d, i }) => ({ x: getX(i), y: getY(pick(d)) }));
  const toPoints = (seg: { x: number; y: number }[]) => seg.map((p) => `${p.x},${p.y}`).join(" ");
  const toSmoothPath = (pts: { x: number; y: number }[], maxY: number, minY: number) => {
    if (pts.length === 0) return "";
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    if (pts.length === 2) return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const tension = 0.18;
      const cp1x = p1.x + (p2.x - p0.x) * tension;
      const cp1y = Math.min(maxY, Math.max(minY, p1.y + (p2.y - p0.y) * tension));
      const cp2x = p2.x - (p3.x - p1.x) * tension;
      const cp2y = Math.min(maxY, Math.max(minY, p2.y - (p3.y - p1.y) * tension));
      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x} ${p2.y}`;
    }
    return d;
  };
  const halfDash = Math.max(10, Math.min(24, g.step * 0.35));
  const asLine = (pts: { x: number; y: number }[]) =>
    pts.length === 1 ? [{ x: pts[0].x - halfDash, y: pts[0].y }, { x: pts[0].x + halfDash, y: pts[0].y }] : pts;

  const salesPts = linePts((d) => d.sold);
  const hasLm = txDays.some(({ d }) => d.lm > 0);
  const hasLy = txDays.some(({ d }) => d.ly > 0);
  const hasTarget = txDays.some(({ d }) => d.target > 0);
  const targetPts = hasTarget ? linePts((d) => d.target) : [];
  const lmPts = hasLm ? linePts((d) => d.lm) : [];
  const lyPts = hasLy ? linePts((d) => d.ly) : [];

  const selected = days.find((d) => d.day === (sel || lastTx || today)) ?? days[days.length - 1];
  const selIdx = selected ? days.findIndex((d) => d.day === selected.day) : -1;
  const barW = Math.max(4, Math.min(14, g.step * 0.55));
  const hitW = Math.max(g.step, 12);
  const fmtDay = (d: number) => `${HARI_ID[new Date(year, monthIndex, d).getDay()]}, ${d} ${BULAN_ID_SHORT[monthIndex]}`;

  return (
    <div className="space-y-3 min-w-0 text-neutral-900 dark:text-neutral-100">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
        <span className="inline-flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke={JC.sales} strokeWidth="2.5" strokeLinecap="round" /></svg>
          Penjualan
        </span>
        {hasTarget && (
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke="currentColor" className="text-neutral-900 dark:text-white" strokeWidth="2" strokeDasharray="4 3" /></svg>
            Target
          </span>
        )}
        {hasLm && (
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke={JC.lm} strokeWidth="2" strokeDasharray="4 3" /></svg>
            Bulan lalu
          </span>
        )}
        {hasLy && (
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke={JC.ly} strokeWidth="2" strokeDasharray="4 3" /></svg>
            Tahun lalu
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-3 rounded-sm opacity-75" style={{ background: JC.bb }} />
          Balik botol
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded-sm bg-neutral-200 dark:bg-neutral-700" />
          Libur
        </span>
      </div>

      {/* Grafik */}
      <div ref={wrapRef} className="w-full min-w-0">
        <svg
          width={width}
          height={g.H}
          viewBox={`0 0 ${width} ${g.H}`}
          className="block max-w-full rounded-xl bg-neutral-50/80 dark:bg-neutral-800/40 border border-neutral-200/80 dark:border-neutral-800 select-none"
          role="img"
          aria-label="Grafik tren penjualan harian dan balik botol"
        >
          <defs>
            <linearGradient id="trendSalesGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={JC.sales} stopOpacity="0.22" />
              <stop offset="100%" stopColor={JC.sales} stopOpacity="0" />
            </linearGradient>
          </defs>

          <text x={g.padL} y={g.salesTop + 11} fontSize="11" fontWeight="600" className="fill-neutral-500 dark:fill-neutral-400">Penjualan (btl)</text>
          <text x={g.padL} y={g.salesBottom + 20} fontSize="11" fontWeight="600" fill={JC.bb}>Balik Botol (btl)</text>

          {days.map((d, i) =>
            d.isSun ? (
              <rect
                key={`sun-${d.day}`}
                x={getX(i) - Math.max(g.step * 0.45, 5)}
                y={g.salesTop}
                width={Math.max(g.step * 0.9, 10)}
                height={g.bbBottom - g.salesTop}
                className="fill-neutral-200/60 dark:fill-neutral-700/40 pointer-events-none"
                rx={3}
              />
            ) : null
          )}

          {salesAxis.ticks.map((tv) => (
            <g key={`sy-${tv}`}>
              <line x1={g.padL} x2={width - g.padR} y1={getY(tv)} y2={getY(tv)} stroke="currentColor" className="text-neutral-200 dark:text-neutral-700/70" strokeDasharray="3 4" />
              <text x={g.padL - 6} y={getY(tv) + 4} fontSize="11" textAnchor="end" className="fill-neutral-500 dark:fill-neutral-400 font-mono">
                {salesAxis.showLabel(tv) ? formatAxisLabel(tv) : ""}
              </text>
            </g>
          ))}

          {bbAxis.ticks.map((tv) => {
            const y = g.bbBottom - bbAxis.scale(tv) * bbPx;
            return (
              <g key={`by-${tv}`}>
                <line x1={g.padL} x2={width - g.padR} y1={y} y2={y} stroke="currentColor" className="text-neutral-200 dark:text-neutral-700/70" strokeDasharray="3 4" />
                <text x={g.padL - 6} y={y + 4} fontSize="11" textAnchor="end" fill={JC.bb} className="font-mono">
                  {bbAxis.showLabel(tv) ? formatAxisLabel(tv) : ""}
                </text>
              </g>
            );
          })}

          <line x1={g.padL} x2={width - g.padR} y1={g.salesBottom} y2={g.salesBottom} stroke="currentColor" className="text-neutral-400 dark:text-neutral-500" />
          <line x1={g.padL} x2={width - g.padR} y1={g.bbBottom} y2={g.bbBottom} stroke="currentColor" className="text-neutral-400 dark:text-neutral-500" />
          <line x1={g.padL} x2={g.padL} y1={g.salesTop} y2={g.bbBottom} stroke="currentColor" className="text-neutral-400 dark:text-neutral-500" />
          <text x={g.padL - 6} y={g.salesBottom + 4} fontSize="11" textAnchor="end" className="fill-neutral-500 dark:fill-neutral-400 font-mono">0</text>
          <text x={g.padL - 6} y={g.bbBottom + 4} fontSize="11" textAnchor="end" fill={JC.bb} className="font-mono">0</text>

          {targetPts.length > 0 && (
            <polyline points={toPoints(asLine(targetPts))} fill="none" stroke="currentColor" className="text-neutral-900 dark:text-white" strokeWidth="2" strokeDasharray="5 3" strokeLinejoin="round" />
          )}
          {lmPts.length > 0 && (
            <polyline points={toPoints(asLine(lmPts))} fill="none" stroke={JC.lm} strokeWidth="1.75" strokeDasharray="4 4" strokeLinejoin="round" />
          )}
          {lyPts.length > 0 && (
            <polyline points={toPoints(asLine(lyPts))} fill="none" stroke={JC.ly} strokeWidth="1.75" strokeDasharray="3 3" strokeLinejoin="round" />
          )}

          {days.map((d, i) => {
            if (d.bb <= 0) return null;
            const h = Math.max(2, bbAxis.scale(d.bb) * bbPx);
            const r = Math.min(4, barW / 2);
            return (
              <rect key={`bb-${d.day}`} x={getX(i) - barW / 2} y={g.bbBottom - h} width={barW} height={h} rx={r} fill={JC.bb} opacity={d.day === selected?.day ? 0.96 : 0.65} />
            );
          })}

          {salesPts.length >= 1 && (() => {
            const seg = asLine(salesPts);
            const smoothD = toSmoothPath(seg, g.salesBottom, g.salesTop);
            return (
              <>
                <path
                  d={`${smoothD} L ${seg[seg.length - 1].x} ${g.salesBottom} L ${seg[0].x} ${g.salesBottom} Z`}
                  fill="url(#trendSalesGradient)"
                />
                <path d={smoothD} fill="none" stroke={JC.sales} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </>
            );
          })()}

          {selected && selIdx >= 0 && (
            <line x1={getX(selIdx)} x2={getX(selIdx)} y1={g.salesTop} y2={g.bbBottom} stroke={JC.sales} strokeOpacity="0.35" strokeWidth="1.5" strokeDasharray="2 3" />
          )}

          {days.map((d, i) => {
            if (d.day > today || d.sold <= 0) return null;
            const met = d.target > 0 && d.sold >= d.target;
            const isSel = d.day === selected?.day;
            const r = isSel ? 5.5 : g.step < 12 ? 2.5 : 3.5;
            return (
              <circle key={`pt-${d.day}`} cx={getX(i)} cy={getY(d.sold)} r={r} fill={met ? JC.ok : JC.sales} stroke="#fff" strokeWidth={isSel ? 2 : 1.25} className="dark:stroke-neutral-900" />
            );
          })}

          {selected && selIdx >= 0 && selected.sold > 0 && (() => {
            const x = getX(selIdx);
            const y = getY(selected.sold);
            const txt = fmtNum(selected.sold);
            const half = txt.length * 3.8 + 6;
            const tx = Math.min(Math.max(x, g.padL + half), width - g.padR - half);
            const refYs = [selected.target, selected.lm, selected.ly]
              .filter((v) => v > 0)
              .map((v) => getY(v));
            const aboveBlocked = y - 14 < g.salesTop + 16 || refYs.some((ry) => ry <= y && ry >= y - 22);
            const belowClear = y + 22 < g.salesBottom - 4 && !refYs.some((ry) => ry >= y && ry <= y + 24);
            const ty = aboveBlocked && belowClear ? y + 18 : y - 10;
            return (
              <text x={tx} y={ty} fontSize="12" fontWeight="700" textAnchor="middle" fill={JC.sales} stroke="#fff" strokeWidth="3.5" paintOrder="stroke" className="font-mono dark:[stroke:#171717]">
                {txt}
              </text>
            );
          })()}

          {days.map((d, i) => {
            if (!showDayLabel(d.day)) return null;
            const isSel = d.day === selected?.day;
            const isToday = d.day === today;
            return (
              <g key={`xl-${d.day}`}>
                {(isSel || isToday) && <circle cx={getX(i)} cy={g.bbBottom + 14} r={9} fill={JC.sales} opacity={isSel ? 0.18 : 0.1} />}
                <text
                  x={getX(i)}
                  y={g.bbBottom + 18}
                  fontSize="11"
                  textAnchor="middle"
                  className={`font-mono ${isSel || isToday ? "fill-brand-600 font-bold" : d.isSun ? "fill-red-500 font-semibold" : "fill-neutral-600 dark:fill-neutral-400"}`}
                >
                  {d.day}
                </text>
              </g>
            );
          })}

          {days.map((d, i) => (
            <rect
              key={`hit-${d.day}`}
              x={getX(i) - hitW / 2}
              y={g.salesTop}
              width={hitW}
              height={g.bbBottom - g.salesTop + 24}
              fill="transparent"
              className="cursor-pointer"
              onMouseEnter={() => setSel(d.day)}
              onClick={() => setSel(d.day)}
              onTouchStart={() => setSel(d.day)}
            />
          ))}
        </svg>
      </div>

      {/* Rincian tanggal terpilih */}
      {selected && (
        <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/60 text-xs">
          <div className="flex flex-wrap items-center gap-2 mb-2 text-[11px]">
            <span className="font-bold text-brand-700 dark:text-brand-300">
              {fmtDay(selected.day)}
            </span>
            {selected.isSun && selected.sold <= 0 && (
              <>
                <span className="text-neutral-400">·</span>
                <span className="text-neutral-500">Libur — tidak ada transaksi &amp; target</span>
              </>
            )}
            {selected.sold > 0 && selected.mult > 1 && (
              <>
                <span className="text-neutral-400">·</span>
                <span className="text-amber-700 dark:text-amber-300 font-mono font-semibold">
                  Pengali ×{selected.mult}
                </span>
              </>
            )}
            {!selected.isSun && selected.day > lastTx && (
              <>
                <span className="text-neutral-400">·</span>
                <span className="text-neutral-400">Belum ada transaksi</span>
              </>
            )}
            {!selected.isSun && selected.day < lastTx && selected.sold <= 0 && (
              <>
                <span className="text-neutral-400">·</span>
                <span className="text-neutral-500">Tidak ada transaksi — masuk ke pengali hari berikutnya</span>
              </>
            )}
          </div>
          {selected.sold > 0 && selected.day <= today && (
            <div className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(122px,1fr))] gap-2 font-mono">
              <JocCell label="Penjualan" value={`${fmtNum(selected.sold)} btl`} valueClass="text-[#ff1744] dark:text-[#ff3366]" />
              {selected.target > 0 && (
                <JocCell
                  label="Target"
                  value={`${fmtNum(Math.round(selected.target))} btl`}
                  sub={`${selected.sold - selected.target >= 0 ? "+" : "−"}${fmtNum(Math.abs(Math.round(selected.target - selected.sold)))} btl`}
                  subClass={selected.sold - selected.target >= 0 ? "text-green-600 dark:text-green-400" : "text-[#e60000] dark:text-[#ff2a2a]"}
                  valueClass="text-neutral-900 dark:text-white"
                />
              )}
              {selected.lm > 0 && (
                <JocCell
                  label="Bulan lalu"
                  value={`${fmtNum(Math.round(selected.lm))} btl`}
                  sub={`${selected.sold - selected.lm >= 0 ? "+" : "−"}${fmtNum(Math.abs(Math.round(selected.sold - selected.lm)))} btl`}
                  subClass={selected.sold - selected.lm >= 0 ? "text-green-600 dark:text-green-400" : "text-[#e60000] dark:text-[#ff2a2a]"}
                  valueClass="text-yellow-600 dark:text-yellow-400"
                />
              )}
              {selected.ly > 0 && (
                <JocCell
                  label="Tahun lalu"
                  value={`${fmtNum(Math.round(selected.ly))} btl`}
                  sub={`${selected.sold - selected.ly >= 0 ? "+" : "−"}${fmtNum(Math.abs(Math.round(selected.sold - selected.ly)))} btl`}
                  subClass={selected.sold - selected.ly >= 0 ? "text-green-600 dark:text-green-400" : "text-[#e60000] dark:text-[#ff2a2a]"}
                  valueClass="text-violet-600 dark:text-violet-400"
                />
              )}
              <JocCell label="Balik botol" value={`${fmtNum(selected.bb)} btl`} valueClass="text-blue-600 dark:text-blue-400" />
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// 6. Decagon Spider Chart untuk Rata-Rata Harian per YL (Admin Dashboard)
export interface DecagonYlItem {
  nama: string;
  rata2: number;
  targetYL?: number;
  bulanLaluYL?: number;
  tahunLaluYL?: number;
  akumulasi?: number;
}

interface DecagonRata2Props {
  yls: DecagonYlItem[];
  cleanName?: (nama: string) => string;
  minThreshold?: number;
  accentColor?: string;
}

export const DecagonRata2YlChart = memo(function DecagonRata2YlChart({
  yls,
  cleanName,
  minThreshold = 250,
  accentColor = "#1d4f91",
}: DecagonRata2Props) {
  const items = useMemo(() => {
    const list = (yls || []).map((y) => {
      const cleaned = typeof cleanName === "function" ? cleanName(y.nama) : y.nama;
      const first = String(cleaned || y.nama || "").trim().split(/\s+/)[0] || String(y.nama || "");
      return {
        fullName: String(y.nama || ""),
        shortName: first.length > 8 ? first.slice(0, 7) + "…" : first,
        rata2: Math.max(0, Math.round(Number(y.rata2) || 0)),
        targetYL: Math.max(0, Math.round(Number(y.targetYL) || 0)),
        bulanLaluYL: Math.max(0, Math.round(Number(y.bulanLaluYL) || 0)),
        tahunLaluYL: Math.max(0, Math.round(Number(y.tahunLaluYL) || 0)),
        akumulasi: Math.max(0, Math.trunc(Number(y.akumulasi) || 0)),
      };
    });
    return list.sort((a, b) => a.fullName.localeCompare(b.fullName, "id-ID"));
  }, [yls, cleanName]);

  const [activeIdx, setActiveIdx] = useState<number>(0);

  if (items.length < 3) {
    return (
      <div className="w-full py-6 text-center text-xs text-neutral-400 dark:text-neutral-500">
        Belum cukup data YL untuk grafik decagon
      </div>
    );
  }

  const N = items.length;
  const maxVal = Math.max(
    minThreshold * 1.4,
    ...items.map((d) => Math.max(d.rata2, d.targetYL, d.bulanLaluYL, d.tahunLaluYL))
  );
  const refLines = [
    { key: "targetYL" as const, label: "Target", color: "#f59e0b" },
    { key: "bulanLaluYL" as const, label: "Bln Lalu", color: "#8b5cf6" },
    { key: "tahunLaluYL" as const, label: "Thn Lalu", color: "#ec4899" },
  ].filter((l) => items.some((d) => d[l.key] > 0));

  // Status warna tiap YL:
  //  - "kritis" (merah menyala): rata2 di bawah batas minimum (mis. < 250)
  //  - "hijau": melewati Target DAN Tahun Lalu
  //  - "kuning": hanya melewati salah satunya (Target saja, atau Tahun Lalu saja)
  //  - "merah": tidak melewati keduanya
  type YlStatus = "kritis" | "hijau" | "kuning" | "merah";
  const statusOf = (d: (typeof items)[number]): YlStatus => {
    if (d.rata2 < minThreshold) return "kritis";
    const checks: boolean[] = [];
    if (d.targetYL > 0) checks.push(d.rata2 >= d.targetYL);
    if (d.tahunLaluYL > 0) checks.push(d.rata2 >= d.tahunLaluYL);
    if (checks.length === 0) return "hijau"; // tanpa acuan: cukup lolos batas minimum
    const pass = checks.filter(Boolean).length;
    if (pass === checks.length) return "hijau";
    if (pass === 0) return "merah";
    return "kuning";
  };
  const STATUS_STYLE: Record<YlStatus, { dot: string; text: string; badge: string; label: string }> = {
    hijau: {
      dot: "fill-emerald-600 dark:fill-emerald-400",
      text: "fill-emerald-700 dark:fill-emerald-400",
      badge: "font-bold text-emerald-600 dark:text-emerald-400",
      label: "Lewat Target & Thn Lalu",
    },
    kuning: {
      dot: "fill-amber-500 dark:fill-amber-400",
      text: "fill-amber-600 dark:fill-amber-300",
      badge: "font-bold text-amber-600 dark:text-amber-300",
      label: "Lewat salah satu",
    },
    merah: {
      dot: "fill-rose-700 dark:fill-rose-400",
      text: "fill-rose-700 dark:fill-rose-400",
      badge: "font-bold text-rose-700 dark:text-rose-400",
      label: "Belum capai",
    },
    kritis: {
      dot: "fill-[#ff0000] dark:fill-[#ff2d2d]",
      text: "fill-[#ff0000] dark:fill-[#ff4040]",
      badge: "font-extrabold text-[#ff0000] dark:text-[#ff4040]",
      label: "Di bawah minimum",
    },
  };
  const scaleCeiling = Math.max(400, Math.ceil(maxVal / 50) * 50);

  const cx = 160;
  const cy = 140;
  const maxR = 100;
  const levels = [0.25, 0.5, 0.75, 1];

  const ptAt = (idx: number, ratio: number, extraR = 0) => {
    const angle = -Math.PI / 2 + (idx / N) * Math.PI * 2;
    const r = ratio * maxR + extraR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
      cos: Math.cos(angle),
      sin: Math.sin(angle),
    };
  };

  const polyPoints = (ratioOrFn: number | ((idx: number) => number)) =>
    items
      .map((_, i) => {
        const r = typeof ratioOrFn === "function" ? ratioOrFn(i) : ratioOrFn;
        const p = ptAt(i, Math.min(1, Math.max(0.04, r)));
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(" ");

  const thresholdRatio = Math.min(1, minThreshold / scaleCeiling);
  const safeActiveIdx = activeIdx >= 0 && activeIdx < N ? activeIdx : 0;
  const activeItem = items[safeActiveIdx];

  return (
    <div className="w-full flex flex-col gap-2">
      <div className="w-full flex items-center justify-center">
        <svg
          viewBox="0 0 320 284"
          className="w-full h-auto max-w-[640px] select-none overflow-visible"
          role="img"
          aria-label="Grafik melingkar decagon rata-rata penjualan per YL"
        >
          <defs>
            <radialGradient id="decagonFillGrad" cx="50%" cy="50%" r="55%">
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.16" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0.42" />
            </radialGradient>
          </defs>

          {/* Concentric decagon web rings */}
          {levels.map((lv, li) => (
            <polygon
              key={`web-${li}`}
              points={polyPoints(lv)}
              fill={li === levels.length - 1 ? "var(--bg-inset)" : "none"}
              fillOpacity={li === levels.length - 1 ? 0.55 : 0}
              stroke="var(--line-strong)"
              strokeOpacity={li === levels.length - 1 ? 0.85 : 0.45}
              strokeWidth={1}
            />
          ))}

          {/* Radial spokes */}
          {items.map((_, i) => {
            const p = ptAt(i, 1);
            return (
              <line
                key={`spoke-${i}`}
                x1={cx}
                y1={cy}
                x2={p.x}
                y2={p.y}
                stroke="var(--line-strong)"
                strokeOpacity={0.45}
                strokeWidth={1}
              />
            );
          })}

          {/* 250 btl/hr minimum threshold ring */}
          <polygon
            points={polyPoints(thresholdRatio)}
            fill="none"
            stroke="#10b981"
            strokeOpacity={0.65}
            strokeWidth={1.35}
            strokeDasharray="3.5 3"
          />

          {/* Garis acuan: Target, Bulan Lalu, Tahun Lalu (rata-rata per hari tiap YL) */}
          {refLines.map((l) => (
            <polygon
              key={`ref-${l.key}`}
              points={polyPoints((i) => items[i][l.key] / scaleCeiling)}
              fill="none"
              stroke={l.color}
              strokeWidth={1.6}
              strokeOpacity={0.95}
              strokeDasharray={l.key === "targetYL" ? "5 3" : l.key === "bulanLaluYL" ? "2 3" : "7 3 2 3"}
              strokeLinejoin="round"
            />
          ))}

          {/* Shaded data polygon */}
          <polygon
            points={polyPoints((i) => items[i].rata2 / scaleCeiling)}
            fill="url(#decagonFillGrad)"
            stroke={accentColor}
            strokeWidth={2.2}
            strokeLinejoin="round"
          />

          {/* Scale hint on top spoke */}
          <text
            x={cx + 3}
            y={cy - maxR * thresholdRatio - 3}
            fontSize="8.5"
            fontWeight="700"
            className="fill-emerald-600 dark:fill-emerald-400 font-mono"
          >
            {minThreshold}
          </text>

          {/* Vertex dots + outer perimeter labels */}
          {items.map((item, i) => {
            const ratio = Math.min(1, Math.max(0.05, item.rata2 / scaleCeiling));
            const vp = ptAt(i, ratio);
            const lp = ptAt(i, 1, 16);
            const isActive = i === safeActiveIdx;
            const st = statusOf(item);
            const sty = STATUS_STYLE[st];
            const anchor = Math.abs(lp.cos) < 0.2 ? "middle" : lp.cos > 0 ? "start" : "end";
            const dy = lp.sin < -0.65 ? -2 : lp.sin > 0.65 ? 9 : 3;

            return (
              <g
                key={item.fullName}
                className="cursor-pointer"
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => setActiveIdx(i)}
                onTouchStart={() => setActiveIdx(i)}
              >
                <circle
                  cx={vp.x}
                  cy={vp.y}
                  r={st === "kritis" ? (isActive ? 10 : 8) : isActive ? 9 : 6}
                  className={`${sty.dot} ${st === "kritis" ? "animate-pulse" : ""}`}
                  fillOpacity={st === "kritis" ? 0.3 : isActive ? 0.22 : 0}
                />
                <circle
                  cx={vp.x}
                  cy={vp.y}
                  r={isActive ? 4.8 : 3.4}
                  strokeWidth={1.5}
                  className={`${sty.dot} stroke-white dark:stroke-neutral-900`}
                />
                <text
                  x={lp.x}
                  y={lp.y + dy}
                  textAnchor={anchor}
                  fontSize={isActive ? "10.5" : "9.5"}
                  fontWeight={isActive ? "800" : "600"}
                  className={
                    isActive
                      ? "fill-neutral-900 dark:fill-white"
                      : "fill-neutral-600 dark:fill-neutral-300"
                  }
                >
                  {item.shortName}
                </text>
                <text
                  x={lp.x}
                  y={lp.y + dy + 10.5}
                  textAnchor={anchor}
                  fontSize="9"
                  fontWeight={st === "kritis" ? "800" : "700"}
                  className={`font-mono ${sty.text}`}
                >
                  {item.rata2}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Keterangan ringkas: garis acuan + arti warna titik */}
      <div className="flex flex-col items-center gap-0.5 text-[9.5px] leading-tight font-semibold text-neutral-600 dark:text-neutral-300">
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5">
          <span className="inline-flex items-center gap-1">
            <svg width="12" height="5" aria-hidden="true"><line x1="0" y1="2.5" x2="12" y2="2.5" stroke={accentColor} strokeWidth="2.4" /></svg>
            Rata2
          </span>
          {refLines.map((l) => (
            <span key={`lg-${l.key}`} className="inline-flex items-center gap-1">
              <svg width="12" height="5" aria-hidden="true">
                <line x1="0" y1="2.5" x2="12" y2="2.5" stroke={l.color} strokeWidth="2" strokeDasharray={l.key === "targetYL" ? "4 2" : l.key === "bulanLaluYL" ? "1.5 2" : "5 2 1.5 2"} />
              </svg>
              {l.label}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5">
          {(["hijau", "kuning", "merah", "kritis"] as YlStatus[]).map((k) => (
            <span key={`st-${k}`} className="inline-flex items-center gap-1">
              <svg width="8" height="8" aria-hidden="true"><circle cx="4" cy="4" r="3.6" className={STATUS_STYLE[k].dot} /></svg>
              {k === "hijau" ? "Lewat Tgt & Thn Lalu" : k === "kuning" ? "Salah satu" : k === "merah" ? "Belum" : `< ${minThreshold}`}
            </span>
          ))}
        </div>
      </div>

      {/* Ringkasan YL aktif saat disentuh/hover */}
      {activeItem && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--line)] text-[11px]">
          <span className="font-bold text-neutral-900 dark:text-white truncate">{activeItem.fullName}</span>
          <span className="font-mono tabular-nums shrink-0 flex items-center gap-2">
            <span className={STATUS_STYLE[statusOf(activeItem)].badge}>
              {activeItem.rata2}/hr
            </span>
            {activeItem.targetYL > 0 && (
              <span style={{ color: "#f59e0b" }}>Tgt {activeItem.targetYL}</span>
            )}
            {activeItem.bulanLaluYL > 0 && (
              <span style={{ color: "#8b5cf6" }}>BL {activeItem.bulanLaluYL}</span>
            )}
            {activeItem.tahunLaluYL > 0 && (
              <span style={{ color: "#ec4899" }}>TL {activeItem.tahunLaluYL}</span>
            )}
          </span>
        </div>
      )}
    </div>
  );
});
