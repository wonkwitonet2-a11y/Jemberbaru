import React, { useMemo, useState } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Area,
  ReferenceLine,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
} from "recharts";

export interface BkDashboardBentoProps {
  // Context & identity
  actYm: string;
  monthLabel: string;
  yearNum: number;
  todayStr: string;
  readOnly: boolean;
  bioNode: React.ReactNode;
  bioEditNode: React.ReactNode;
  seragamNode: React.ReactNode;
  storageWarn: boolean;
  dirty: boolean;
  dirtyN: number;
  sessionStatus: { label: string; tone: "active" | "done" | "idle" };
  todayDisplay: string;
  gps: { s: string; acc: number | null };
  sesiNowStr: string;
  birthdayToday?: { isToday: boolean; nama: string } | null;

  // Monthly metrics
  akm: number;
  dD: number;
  mxRaw: number;
  mxLbl: string;
  realTot: number;
  realDiv: number;
  hasReal: boolean;
  avgR: number;
  avgD: number;
  bbTot: number;
  /** Akumulasi sampah botol bulan aktif, otomatis dari aplikasi Tukar Botol. */
  sampahTot?: number;
  bbp: number;
  pAvg: number;
  tgD: number;
  lyA: number;
  admTargetMode: boolean;
  jossBanner: {
    show: boolean;
    monthShort: string;
    tgt: number;
    bd: number;
    real: number;
    bb: number;
  } | null;

  // Kunjungan rumah
  plgN: number;
  rk: number;
  ra: number;
  rb: number;
  plgSch: number;
  rbp: number;

  // Kompensasi & laba
  komp: {
    pg: number;
    net: number;
    bruto: number;
    lbt: number;
    nonTokoBtl: number;
  };

  // Daily chart
  chartSpan: "7" | "all";
  setChartSpan: (v: "7" | "all") => void;
  chartDay: string | null;
  setChartDay: (v: string | null) => void;
  chartRows: Array<{
    idx: number;
    dStr: string;
    dayNum: number;
    dayShort: string;
    isToday: boolean;
    isSunday: boolean;
    tot: number;
    cats: Record<string, number>;
  }>;
  selDayDetail: {
    dSel: string;
    title: string;
    pagi: number;
    sore: number;
    tot: number;
    rankCats: Array<{ cat: string; tot: number; pct: number }>;
  } | null;

  // Category & Variant breakdown
  catRows: Array<{ name: string; value: number; pct: number; color: string }>;
  variantRows: Array<{ code: string; name: string; value: number; pct: number; color: string }>;

  // Evaluasi Harian
  bkDates: Array<{ d: string; label: string; isLast: boolean }>;
  actEvD: string | null;
  evDIdx: number;
  onSelectEvDay: (d: string) => void;
  evDayData: any | null;
  evDayDet: boolean;
  setEvDayDet: React.Dispatch<React.SetStateAction<boolean>>;
  evMissCat: string;
  setEvMissCat: (v: string) => void;
  evalCat: string;
  setEvalCat: (v: string) => void;

  // Evaluasi Mingguan
  weeks: Array<{ no: number; label: string; rangeStr: string; hasData: boolean }>;
  actWIdx: number;
  onSelectEvWeek: (idx: number) => void;
  evWeekData: any | null;
  evWeekDet: boolean;
  setEvWeekDet: React.Dispatch<React.SetStateAction<boolean>>;
  evWeekCat: string;
  setEvWeekCat: (v: string) => void;
  onJumpToDayFromWeek: (d: string) => void;

  // Formatters / helpers
  fmt: (n: number) => string;
  f1: (n: number) => string;
  rp: (n: number) => string;
  tgl: (d: string) => string;
  ds: (d: string) => string;
  catSw: (c: string, seg?: boolean) => React.CSSProperties;
}

const CAT_STACK_ORDER: Array<[string, string]> = [
  ["Rumah", "#EAB308"],
  ["Pasar", "#EC4899"],
  ["Sekolah", "#2563EB"],
  ["Kantor", "#16A34A"],
  ["Ruko", "#475569"],
  ["Toko", "#94A3B8"],
  ["IB", "#111827"],
];

const BK_GAUGE_COLORS = { target: "#2563EB", bulanLalu: "#F59E0B", tahunLalu: "#8B5CF6" };

function BkGaugeRow({
  items,
}: {
  items: { label: string; pct: number | null; color: string; sub?: string }[];
}) {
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
            <svg viewBox="0 0 120 72" className="w-full h-auto max-w-[170px] overflow-visible">
              <path d={path} fill="none" stroke="#E2E8F0" strokeWidth={12} strokeLinecap="round" />
              {has && ratio > 0 && (
                <path
                  d={path}
                  fill="none"
                  stroke={it.color}
                  strokeWidth={12}
                  strokeLinecap="round"
                  strokeDasharray={arcLen}
                  strokeDashoffset={arcLen * (1 - ratio)}
                  style={{ transition: "stroke-dashoffset 0.5s ease" }}
                />
              )}
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fill="#0f172a"
                style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}
              >
                {has ? `${Math.round(safe)}%` : "–"}
              </text>
            </svg>
            <span className="text-[13px] font-bold leading-tight mt-1 text-center break-words px-0.5" style={{ color: it.color }}>
              {it.label}
            </span>
            {it.sub && (
              <span className="text-[13px] tabular-nums text-[#64748b] mt-1 text-center leading-tight break-words">{it.sub}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

const bkCardCls =
  "bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.04)]";

export function BkDashboardBento(props: BkDashboardBentoProps) {
  const {
    monthLabel,
    yearNum,
    readOnly,
    bioNode,
    bioEditNode,
    seragamNode,
    storageWarn,
    dirty,
    dirtyN,
    birthdayToday,
    akm,
    dD,
    mxRaw,
    mxLbl,
    realTot,
    realDiv,
    hasReal,
    avgR,
    avgD,
    bbTot,
    sampahTot = 0,
    bbp,
    pAvg,
    tgD,
    lyA,
    admTargetMode,
    jossBanner,
    plgN,
    rk,
    ra,
    rb,
    plgSch,
    rbp,
    komp,
    chartSpan,
    setChartSpan,
    chartDay,
    setChartDay,
    chartRows,
    selDayDetail,
    catRows,
    variantRows,
    bkDates,
    actEvD,
    evDIdx,
    onSelectEvDay,
    evDayData,
    evDayDet,
    setEvDayDet,
    evMissCat,
    setEvMissCat,
    setEvalCat,
    weeks,
    actWIdx,
    onSelectEvWeek,
    evWeekData,
    evWeekDet,
    setEvWeekDet,
    setEvWeekCat,
    onJumpToDayFromWeek,
    fmt,
    f1,
    rp,
    tgl,
    ds,
    catSw,
  } = props;

  const [potensiMode, setPotensiMode] = useState<"bar" | "radar">("bar");

  const sd = (x: number) => (x >= 0 ? "+" : "") + f1(x) + " btl/hr";

  const activeAvg = hasReal ? avgR : avgD;
  const targetPct = tgD > 0 && hasReal ? (avgR / tgD) * 100 : tgD > 0 && avgD > 0 ? (avgD / tgD) * 100 : 0;
  const hasTargetRatio = tgD > 0 && (hasReal || avgD > 0);

  const chartData = useMemo(
    () =>
      chartRows.map((r) => {
        const entry: Record<string, any> = {
          name: chartSpan === "7" ? `${r.dayShort} ${r.dayNum}` : `${r.dayNum}`,
          dayNum: r.dayNum,
          dStr: r.dStr,
          tot: r.tot,
          isToday: r.isToday,
          isSunday: r.isSunday,
        };
        CAT_STACK_ORDER.forEach(([cname]) => {
          entry[cname] = r.cats[cname] || 0;
        });
        return entry;
      }),
    [chartRows, chartSpan]
  );

  const maxCatVal = useMemo(
    () => Math.max(1, ...catRows.map((c) => c.value)),
    [catRows]
  );

  const { radarData, radarCeiling } = useMemo(() => {
    const base = catRows.filter((c) => c.name !== "Lainnya");
    const targetPeak =
      tgD > 0
        ? Math.max(Math.round(tgD * 25 * 0.55), 300)
        : Math.max(Math.round(maxCatVal * 2.2), 1500);
    const ceiling = Math.max(maxCatVal * 1.08, targetPeak, 300);
    return {
      radarCeiling: ceiling,
      radarData: base.map((c) => ({
        subject: c.name,
        value: c.value,
        radarValue: c.value > 0 ? Math.sqrt(c.value) : 0,
        pct: Math.round(c.pct),
      })),
    };
  }, [catRows, maxCatVal, tgD]);


  const kunPct = plgSch > 0 ? Math.min(100, (rk / plgSch) * 100) : 0;
  const adaPct = rk > 0 ? Math.min(100, (ra / rk) * 100) : 0;

  const comparisons = [
    {
      label: "vs Bln Lalu",
      pct: pAvg > 0 && hasReal ? (avgR / pAvg) * 100 : null,
      sub: pAvg > 0 ? (hasReal ? sd(avgR - pAvg) : "menunggu realisasi") : "blm ada data",
    },
    {
      label: "vs Target",
      pct: tgD > 0 && hasReal ? (avgR / tgD) * 100 : null,
      sub:
        tgD > 0
          ? hasReal
            ? sd(avgR - tgD)
            : "menunggu realisasi"
          : admTargetMode
          ? "target belum diisi admin"
          : "belum ada target",
    },
    {
      label: "vs Thn Lalu",
      pct: lyA > 0 && hasReal ? (avgR / lyA) * 100 : null,
      sub: lyA > 0 ? (hasReal ? sd(avgR - lyA) : "menunggu realisasi") : "blm ada data",
    },
  ];

  const activeWeekMeta = weeks[actWIdx] || weeks[0];

  return (
    <div className="space-y-4 text-[#0f172a]">
      {birthdayToday?.isToday && (
        <div
          className="rounded-2xl p-3.5 sm:p-4 text-white border border-rose-300 shadow-sm flex items-center gap-3"
          style={{ background: "linear-gradient(135deg, #be123c 0%, #e11d48 55%, #db2777 100%)" }}
        >
          <span className="text-2xl leading-none shrink-0">🎂</span>
          <div className="min-w-0">
            <div className="text-[13px] sm:text-[15px] font-extrabold tracking-tight">
              Selamat Ulang Tahun, {birthdayToday.nama}! 🎉
            </div>
            <p className="text-[13px] text-rose-50 mt-0.5 leading-snug">
              Semoga selalu diberikan kesehatan, kebahagiaan, dan makin sukses bersama Yakult.
            </p>
          </div>
        </div>
      )}

      {!readOnly && storageWarn && (
        <div className="text-[13px] font-semibold bg-[#fef2f2] border border-[#fca5a5] text-[#7f1d1d] rounded-xl px-3.5 py-2.5">
          Penyimpanan browser penuh! Sinkronkan data ke Joss lalu hubungi admin untuk merapikan data lama.
        </div>
      )}

      {dirty && (
        <div className="text-[13px] font-medium bg-[#fffbeb] border border-[#fde68a] text-[#78350f] rounded-xl px-3.5 py-2.5">
          Catatan BK siklus ini belum disimpan ({dirtyN} sesi berubah). Data tetap ada, tetapi belum masuk realisasi.
        </div>
      )}

      {/* BARIS PROFIL & KONDISI KERJA HARI INI */}
      <div className="@container w-full min-w-0">
      <div className="grid grid-cols-1 @2xl:grid-cols-12 gap-4 items-stretch">
        <div className="@2xl:col-span-12 @4xl:col-span-5 @7xl:col-span-4 flex flex-col gap-3">
          <div className="flex-1 flex flex-col [&>*]:flex-1">{bioNode}</div>
          {bioEditNode}
        </div>

        <div className="@2xl:col-span-12 @4xl:col-span-7 @7xl:col-span-8 flex flex-col gap-3">
          {seragamNode}
        </div>
      </div>
      </div>

      {/* BENTO GRID ANALITIK UTAMA (TEMA BK CRIMSON + NETRAL) */}
      <div className="@container w-full min-w-0">
      <div className="grid grid-cols-1 @2xl:grid-cols-12 gap-4 items-stretch">
        {/* ZONA KIRI: HERO RINGKASAN CRIMSON + PERKIRAAN PENDAPATAN */}
        <div className="contents @7xl:flex @7xl:flex-col @7xl:gap-4 @7xl:col-span-3 @7xl:row-span-2 @7xl:min-w-0">
          {/* Kartu 1: Hero Crimson BK */}
          <div
            className="w-full min-w-0 rounded-2xl p-4 sm:p-5 text-white flex flex-col gap-4 border border-[#7f1d1d]/50 shadow-sm @2xl:col-span-12 @4xl:col-span-6 @2xl:order-1 @7xl:col-span-1 @7xl:order-none"
            style={{
              background: "linear-gradient(145deg, #991B1B 0%, #B91C1C 62%, #7F1D1D 100%)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold tracking-tight text-white">Ringkasan Bulan Ini</h2>
                <p className="text-[13px] text-[#fecaca] mt-0.5 font-medium">
                  {monthLabel} {yearNum} · {dD} hari berjalan
                </p>
              </div>
              {hasReal && (
                <span className="text-[13px] font-bold text-[#fef08a] whitespace-nowrap shrink-0">
                  Realisasi LHP
                </span>
              )}
            </div>

            {/* Angka Utama */}
            <div>
              <span className="text-[13px] font-medium text-white/80 block">
                {hasReal ? "Realisasi (Admin)" : "Terjual (Catatan BK)"}
              </span>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="text-3xl font-extrabold tabular-nums tracking-tight text-white">
                  {hasReal ? fmt(realTot) : fmt(akm)}
                </span>
                <span className="text-[13px] font-semibold text-white/80">btl</span>
              </div>
              <p className="text-[13px] font-medium text-[#fee2e2] mt-1 tabular-nums">
                {hasReal
                  ? `Catatan BK ${fmt(akm)} btl · ${realDiv} hari realisasi`
                  : `Tertinggi ${fmt(mxRaw)} btl · menunggu LHP admin`}
              </p>
            </div>

            {/* Sub-metrik Utama */}
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/15">
              <div>
                <span className="text-[13px] text-white/80 block">
                  {hasReal ? "Rata2 Realisasi/Hr" : "Rata2 BK/Hr"}
                </span>
                <span className="text-base sm:text-lg font-bold tabular-nums text-white mt-0.5 block break-words">
                  {activeAvg > 0 ? f1(activeAvg) : "–"}
                  {activeAvg > 0 && <span className="text-[13px] font-medium text-white/80 ml-1">btl</span>}
                </span>
              </div>
              <div>
                <span className="text-[13px] text-white/80 block">BB (Kembali)</span>
                <span className="text-base sm:text-lg font-bold tabular-nums text-white mt-0.5 block break-words">
                  {hasReal ? fmt(bbTot) : "–"}
                  {hasReal && (
                    <span className="text-[13px] font-semibold text-[#fde68a] ml-1.5">
                      {f1(bbp)}%
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* Akumulasi Sampah Botol (otomatis dari aplikasi Tukar Botol) */}
            <div className="pt-3 border-t border-white/15 flex items-baseline justify-between gap-2">
              <span className="text-[13px] text-white/80">Akm Sampah Botol</span>
              <span className="text-base sm:text-lg font-bold tabular-nums text-white">
                {fmt(sampahTot)}
                <span className="text-[13px] font-medium text-white/80 ml-1">btl</span>
              </span>
            </div>

            {/* Strip Data Joss / Operasional */}
            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/15 text-left">
              <div>
                <span className="text-[13px] text-white/75 block">Catatan BK</span>
                <span className="text-[15px] font-bold tabular-nums text-white block mt-0.5">
                  {fmt(akm)}
                </span>
                <span className="text-[13px] tabular-nums text-white/80 block">btl</span>
              </div>
              {jossBanner?.show ? (
                <>
                  <div>
                    <span className="text-[13px] text-white/75 block">Joss BD</span>
                    <span className="text-[15px] font-bold tabular-nums text-white block mt-0.5">
                      {fmt(jossBanner.bd)}
                    </span>
                    <span className="text-[13px] tabular-nums text-[#fde68a] block">btl</span>
                  </div>
                  <div>
                    <span className="text-[13px] text-white/75 block">Joss Real</span>
                    <span className="text-[15px] font-bold tabular-nums text-white block mt-0.5">
                      {fmt(jossBanner.real)}
                    </span>
                    <span className="text-[13px] tabular-nums text-[#a7f3d0] block">
                      BB {fmt(jossBanner.bb)}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <span className="text-[13px] text-white/75 block">Target/Hr</span>
                    <span className="text-[15px] font-bold tabular-nums text-white block mt-0.5">
                      {tgD > 0 ? fmt(tgD) : "–"}
                    </span>
                    <span className="text-[13px] tabular-nums text-[#fde68a] block">
                      {hasTargetRatio ? `${Math.round(targetPct)}%` : "btl/hr"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[13px] text-white/75 block">Puncak</span>
                    <span className="text-[15px] font-bold tabular-nums text-white block mt-0.5">
                      {fmt(mxRaw)}
                    </span>
                    <span className="text-[13px] tabular-nums text-white/80 block">btl/hr</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Kartu: vs Target, vs Bulan Lalu, vs Tahun Lalu (tepat di bawah Ringkasan Bulan Ini) */}
          <div className={`${bkCardCls} w-full min-w-0 flex flex-col gap-3 p-4 sm:p-5 @2xl:col-span-12 @4xl:col-span-6 @2xl:order-2 @7xl:col-span-1 @7xl:order-none`}>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
              <h3 className="text-[15px] font-bold text-[#0f172a]">Capaian &amp; Target</h3>
              <span className="text-[13px] font-semibold text-[#b91c1c] whitespace-nowrap">
                {tgD > 0 ? `Tgt ${fmt(tgD)}/hr` : "Belum ada target"}
              </span>
            </div>

            <BkGaugeRow
              items={[
                {
                  label: "vs Target",
                  pct: hasTargetRatio ? targetPct : null,
                  color: BK_GAUGE_COLORS.target,
                  sub: comparisons.find((c) => c.label === "vs Target")?.sub,
                },
                {
                  label: "vs Bln Lalu",
                  pct: comparisons.find((c) => c.label === "vs Bln Lalu")?.pct ?? null,
                  color: BK_GAUGE_COLORS.bulanLalu,
                  sub: comparisons.find((c) => c.label === "vs Bln Lalu")?.sub,
                },
                {
                  label: "vs Thn Lalu",
                  pct: comparisons.find((c) => c.label === "vs Thn Lalu")?.pct ?? null,
                  color: BK_GAUGE_COLORS.tahunLalu,
                  sub: comparisons.find((c) => c.label === "vs Thn Lalu")?.sub,
                },
              ]}
            />
            <p className="text-[13px] font-medium text-[#64748b] text-center -mt-1">
              {tgD > 0
                ? hasReal
                  ? `Realisasi ${f1(avgR)} vs ${fmt(tgD)} btl/hr`
                  : `Catatan BK ${f1(avgD)} vs ${fmt(tgD)} btl/hr`
                : "Menunggu target dari admin"}
            </p>

            <div className="space-y-2.5 pt-2.5 border-t border-[#f1f5f9]">
              {comparisons.map((c) => {
                const val = c.pct;
                const barW = val !== null ? Math.min(100, Math.max(4, val)) : 0;
                const barColor =
                  val === null
                    ? "#CBD5E1"
                    : val >= 100
                    ? "#059669"
                    : val >= 85
                    ? "#B91C1C"
                    : val >= 70
                    ? "#D97706"
                    : "#DC2626";
                const textCls =
                  val === null
                    ? "text-[#64748b]"
                    : val >= 100
                    ? "text-[#047857]"
                    : "text-[#b91c1c]";
                return (
                  <div key={c.label} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[13px]">
                      <span className="font-semibold text-[#334155] min-w-0">{c.label}</span>
                      <span className="tabular-nums flex items-center gap-2 whitespace-nowrap">
                        <span className="text-[13px] text-[#64748b]">{c.sub}</span>
                        <span className={`font-bold ${textCls}`}>
                          {val !== null ? `${f1(val)}%` : "–"}
                        </span>
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-[#f1f5f9] overflow-hidden p-0.5">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${barW}%`, backgroundColor: barColor }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Kartu 2: Perkiraan Pendapatan */}
          <div className={`${bkCardCls} w-full min-w-0 flex-1 flex flex-col justify-between gap-3 p-4 sm:p-5 @2xl:col-span-12 @4xl:col-span-6 @2xl:order-4 @7xl:col-span-1 @7xl:order-none`}>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
              <h3 className="text-[15px] font-bold text-[#0f172a]">Perkiraan Pendapatan</h3>
              <span className="text-[13px] font-semibold tabular-nums text-[#64748b]">
                Pengali ×{fmt(komp.pg)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 my-auto">
              <div className="rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] px-3 py-2.5 min-w-0">
                <div className="text-[13px] font-semibold text-[#064e3b]">Kompensasi Bersih</div>
                <div className="text-[15px] sm:text-base font-extrabold tabular-nums text-[#065f46] mt-0.5 break-words">
                  {rp(komp.net)}
                </div>
                <div className="text-[13px] text-[#047857] mt-0.5 break-words">Kotor {rp(komp.bruto)}</div>
              </div>
              <div className="rounded-xl bg-[#fef2f2] border border-[#fecaca] px-3 py-2.5 min-w-0">
                <div className="text-[13px] font-semibold text-[#7f1d1d]">Laba Harian</div>
                <div className="text-[15px] sm:text-base font-extrabold tabular-nums text-[#991b1b] mt-0.5 break-words">
                  {rp(komp.lbt)}
                </div>
                <div className="text-[13px] text-[#b91c1c] mt-0.5 break-words">
                  {fmt(komp.nonTokoBtl)} btl non-toko
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[13px] text-[#475569] pt-2.5 border-t border-[#f1f5f9]">
              <span>Total Laba + Kompensasi Kotor</span>
              <b className="tabular-nums text-[#0f172a] font-bold">{rp(komp.lbt + komp.bruto)}</b>
            </div>
          </div>
        </div>

        {/* ZONA TENGAH: TREN PENJUALAN HARIAN + KUNJUNGAN RUMAH */}
        <div className="contents @7xl:flex @7xl:flex-col @7xl:gap-4 @7xl:col-span-6 @7xl:col-start-4 @7xl:row-start-1 @7xl:row-span-2 @7xl:min-w-0">
          {/* Card 3: Tren Penjualan Harian */}
          <div className={`${bkCardCls} w-full min-w-0 p-4 sm:p-5 flex flex-col justify-start gap-3 @2xl:col-span-12 @2xl:order-3 @7xl:col-span-1 @7xl:order-none`}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#f1f5f9]">
              <div className="min-w-0">
                <h3 className="text-[15px] font-bold text-[#0f172a]">Tren Penjualan Harian</h3>
                <p className="text-[13px] text-[#64748b] mt-0.5 truncate">Tertinggi: {mxLbl}</p>
              </div>
              <div className="inline-flex items-center gap-0.5 bg-[#f1f5f9] p-0.5 rounded-lg text-[13px] font-semibold shrink-0">
                <button
                  type="button"
                  onClick={() => setChartSpan("7")}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    chartSpan === "7"
                      ? "bg-[#b91c1c] text-white shadow-xs"
                      : "text-[#475569] hover:text-[#0f172a]"
                  }`}
                >
                  7 Hari
                </button>
                <button
                  type="button"
                  onClick={() => setChartSpan("all")}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    chartSpan === "all"
                      ? "bg-[#b91c1c] text-white shadow-xs"
                      : "text-[#475569] hover:text-[#0f172a]"
                  }`}
                >
                  1 Bulan
                </button>
              </div>
            </div>

            <div className="w-full h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={chartData}
                  margin={{ top: 12, right: 6, left: -14, bottom: 2 }}
                  barCategoryGap={chartSpan === "7" ? "26%" : "18%"}
                  onClick={(state: any) => {
                    const idx = state?.activeTooltipIndex;
                    if (typeof idx === "number" && chartRows[idx]) {
                      const dStr = chartRows[idx].dStr;
                      setChartDay(chartDay === dStr ? null : dStr);
                    }
                  }}
                >
                  <defs>
                    <linearGradient id="bkTrendAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#B91C1C" stopOpacity={0.14} />
                      <stop offset="100%" stopColor="#B91C1C" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: "#475569", fontWeight: 600 }}
                    axisLine={{ stroke: "#cbd5e1" }}
                    tickLine={false}
                    minTickGap={chartSpan === "all" ? 14 : 6}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    domain={[0, (mx: number) => Math.max(mx, tgD || 0) * 1.12]}
                    tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace(".0", "")}k` : String(Math.round(v)))}
                  />
                  <Tooltip
                    cursor={{ fill: "rgba(185, 28, 28, 0.06)" }}
                    contentStyle={{
                      backgroundColor: "#ffffff",
                      borderColor: "#e2e8f0",
                      borderRadius: "10px",
                      fontSize: "12px",
                      color: "#0f172a",
                      boxShadow: "0 4px 12px rgba(15,23,42,0.08)",
                    }}
                    formatter={(val: any, name: any) => [`${fmt(Number(val) || 0)} btl`, name]}
                    labelFormatter={(lbl: any, payload: any) => {
                      const row = payload?.[0]?.payload;
                      return row ? `${tgl(row.dStr)} · Total ${fmt(row.tot)} btl` : lbl;
                    }}
                  />
                  {tgD > 0 && (
                    <ReferenceLine
                      y={tgD}
                      stroke="#059669"
                      strokeDasharray="4 3"
                      strokeWidth={1.6}
                    />
                  )}
                  {CAT_STACK_ORDER.map(([cname, color], idx) => (
                    <Bar
                      key={cname}
                      dataKey={cname}
                      stackId="bk"
                      fill={color}
                      fillOpacity={0.86}
                      stroke={cname === "Toko" ? "#94a3b8" : undefined}
                      strokeWidth={cname === "Toko" ? 0.8 : 0}
                      maxBarSize={chartSpan === "7" ? 34 : 16}
                      radius={idx === CAT_STACK_ORDER.length - 1 ? [5, 5, 0, 0] : [0, 0, 0, 0]}
                      className="cursor-pointer"
                    />
                  ))}
                  <Area
                    type="monotone"
                    dataKey="tot"
                    name="Total"
                    tooltipType="none"
                    stroke="#991B1B"
                    strokeWidth={2.2}
                    fill="url(#bkTrendAreaGrad)"
                    dot={chartSpan === "7" ? { r: 3, fill: "#991B1B", stroke: "#fff", strokeWidth: 1.5 } : false}
                    activeDot={{ r: 4.5, fill: "#991B1B", stroke: "#fff", strokeWidth: 2 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {/* Legenda Potensi + Garis Tren/Target */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#475569]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#991b1b]">
                <span className="w-3.5 h-0.5 rounded-full bg-[#991B1B]" />
                <span>Kurva Total</span>
              </span>
              {tgD > 0 && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#047857]">
                  <span className="w-3.5 border-t-2 border-dashed border-[#059669]" />
                  <span>Target {fmt(tgD)}/hr</span>
                </span>
              )}
              {CAT_STACK_ORDER.map(([cname]) => (
                <span key={cname} className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={catSw(cname)} />
                  <span>{cname}</span>
                </span>
              ))}
            </div>

            {selDayDetail ? (
              <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-3 text-[13px] text-[#1e293b] space-y-2">
                <div className="flex items-start justify-between gap-2 border-b border-[#e2e8f0] pb-1.5">
                  <div>
                    <div className="font-bold text-[#0f172a]">Rincian {selDayDetail.title}</div>
                    <div className="text-[13px] text-[#475569] tabular-nums mt-0.5">
                      Pagi: <b className="text-[#0f172a]">{fmt(selDayDetail.pagi)}</b> · Sore:{" "}
                      <b className="text-[#0f172a]">{fmt(selDayDetail.sore)}</b>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[15px] font-extrabold tabular-nums text-[#b91c1c]">
                      {fmt(selDayDetail.tot)} btl
                    </div>
                    <button
                      type="button"
                      onClick={() => setChartDay(null)}
                      className="text-[13px] font-semibold text-[#475569] underline cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
                {selDayDetail.rankCats.length === 0 ? (
                  <div className="text-[13px] text-[#64748b] py-0.5">
                    Belum ada penjualan pada tanggal ini.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {selDayDetail.rankCats.map((rc) => {
                      const mxC = Math.max(1, ...selDayDetail.rankCats.map((x) => x.tot));
                      return (
                        <div key={rc.cat} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0f172a]">
                              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={catSw(rc.cat)} />
                              {rc.cat}
                            </span>
                            <span className="tabular-nums font-bold text-[#0f172a]">
                              {fmt(rc.tot)} btl{" "}
                              <span className="font-normal text-[#475569]">({f1(rc.pct)}%)</span>
                            </span>
                          </div>
                          <div className="h-1.5 bg-[#e2e8f0] rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.max(3, (rc.tot / mxC) * 100)}%`, ...catSw(rc.cat) }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[13px] text-[#64748b] pt-1 border-t border-[#f1f5f9]">
                Ketuk salah satu batang tanggal di grafik untuk melihat rincian penjualan per potensi.
              </div>
            )}
          </div>

          {/* Card 4: Kunjungan Rumah — Inverted Conversion Funnel (PLG -> RK -> RA -> RB) */}
          <div className={`${bkCardCls} w-full min-w-0 flex-1 p-4 sm:p-5 flex flex-col justify-between gap-3 @2xl:col-span-12 @4xl:col-span-6 @2xl:order-5 @7xl:col-span-1 @7xl:order-none`}>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
              <h3 className="text-[15px] font-bold text-[#0f172a]">Kunjungan Rumah</h3>
              <span className="text-[13px] font-bold tabular-nums text-[#047857] whitespace-nowrap">
                Beli {f1(rbp)}%
              </span>
            </div>

            {(() => {
              const basePlg = Math.max(plgSch, plgN, 1);
              const r1 = 1;
              const r2 = Math.min(0.92, Math.max(0.46, rk / basePlg));
              const r3 = Math.min(r2 * 0.92, Math.max(0.32, ra / basePlg));
              const r4 = Math.min(r3 * 0.9, Math.max(0.22, rb / basePlg));
              const stages = [
                { key: "PLG", label: "Pelanggan", val: plgN, sub: plgSch > 0 ? `Jadwal ${fmt(plgSch)}` : "Aktif", topW: r1, botW: (r1 + r2) / 2, color: "#1d4f91", text: "#ffffff" },
                { key: "RK", label: "Dikunjungi", val: rk, sub: `${f1(kunPct)}%`, topW: (r1 + r2) / 2, botW: (r2 + r3) / 2, color: "#0284c7", text: "#ffffff" },
                { key: "RA", label: "Ada Orang", val: ra, sub: `${f1(adaPct)}%`, topW: (r2 + r3) / 2, botW: (r3 + r4) / 2, color: "#f59e0b", text: "#ffffff" },
                { key: "RB", label: "Rumah Beli", val: rb, sub: `${f1(rbp)}%`, topW: (r3 + r4) / 2, botW: Math.max(0.18, r4 * 0.88), color: "#b91c1c", text: "#ffffff" },
              ];
              const svgW = 320;
              const tierH = 36;
              const gap = 4;
              const maxSpan = 276;
              const cx = svgW / 2;
              return (
                <div className="my-auto space-y-3">
                  <svg
                    viewBox={`0 0 ${svgW} ${stages.length * (tierH + gap)}`}
                    className="w-full h-auto max-h-[186px] select-none"
                    role="img"
                    aria-label="Corong konversi kunjungan rumah PLG ke Rumah Beli"
                  >
                    {stages.map((st, idx) => {
                      const y0 = idx * (tierH + gap);
                      const y1 = y0 + tierH;
                      const hwTop = (st.topW * maxSpan) / 2;
                      const hwBot = (st.botW * maxSpan) / 2;
                      const pts = `${(cx - hwTop).toFixed(1)},${y0} ${(cx + hwTop).toFixed(1)},${y0} ${(cx + hwBot).toFixed(1)},${y1} ${(cx - hwBot).toFixed(1)},${y1}`;
                      return (
                        <g key={st.key}>
                          <polygon points={pts} fill={st.color} />
                          <text
                            x={cx}
                            y={y0 + tierH / 2 + 4.5}
                            textAnchor="middle"
                            fill={st.text}
                            style={{ fontSize: 13, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}
                          >
                            {st.key} · {fmt(st.val)}
                          </text>
                        </g>
                      );
                    })}
                  </svg>

                  <div className="grid grid-cols-4 gap-1.5 pt-2.5 border-t border-[#f1f5f9] text-center">
                    {stages.map((st) => (
                      <div key={st.key} className="min-w-0">
                        <div className="inline-flex items-center justify-center gap-1 text-[12px] font-bold text-[#334155]">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.color }} />
                          <span>{st.key}</span>
                        </div>
                        <div className="text-[14px] font-extrabold tabular-nums text-[#0f172a] leading-tight mt-0.5">
                          {fmt(st.val)}
                        </div>
                        <div className="text-[12px] font-medium text-[#64748b] truncate">
                          {st.sub}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* ZONA KANAN: PENJUALAN PER POTENSI + PENJUALAN PER VARIAN */}
        <div className="contents @7xl:flex @7xl:flex-col @7xl:gap-4 @7xl:col-span-3 @7xl:col-start-10 @7xl:row-start-1 @7xl:row-span-2 @7xl:min-w-0">
          {/* Card 5: Penjualan per Potensi */}
          <div className={`${bkCardCls} w-full min-w-0 p-4 sm:p-5 flex flex-col justify-between gap-3 @2xl:col-span-12 @4xl:col-span-6 @2xl:order-6 @7xl:col-span-1 @7xl:flex-1 @7xl:order-none`}>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
              <h3 className="text-[15px] font-bold text-[#0f172a]">Penjualan per Potensi</h3>
              <div className="inline-flex items-center gap-0.5 bg-[#f1f5f9] p-0.5 rounded-lg text-[13px] font-semibold">
                <button
                  type="button"
                  onClick={() => setPotensiMode("bar")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                    potensiMode === "bar" ? "bg-white text-[#b91c1c] shadow-xs" : "text-[#64748b]"
                  }`}
                >
                  Bar
                </button>
                <button
                  type="button"
                  onClick={() => setPotensiMode("radar")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                    potensiMode === "radar" ? "bg-white text-[#b91c1c] shadow-xs" : "text-[#64748b]"
                  }`}
                >
                  Radar
                </button>
              </div>
            </div>

            {potensiMode === "radar" ? (
              <div className="space-y-2">
                <div className="w-full h-[195px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart cx="50%" cy="50%" outerRadius="66%" data={radarData}>
                      <PolarGrid stroke="#e2e8f0" />
                      <PolarAngleAxis
                        dataKey="subject"
                        tick={{ fontSize: 13, fill: "#334155", fontWeight: 600 }}
                      />
                      <PolarRadiusAxis domain={[0, Math.sqrt(radarCeiling)]} tick={false} axisLine={false} />
                      <Radar
                        name="Penjualan"
                        dataKey="radarValue"
                        stroke="#B91C1C"
                        strokeWidth={2.2}
                        fill="#B91C1C"
                        fillOpacity={0.22}
                        dot={{ r: 3, fill: "#B91C1C", stroke: "#fff", strokeWidth: 1.5 }}
                      />
                      <Tooltip
                        formatter={(v: any, _n: any, item: any) => [
                          `${fmt(Number(item?.payload?.value ?? v) || 0)} btl`,
                          "Penjualan",
                        ]}
                        contentStyle={{ fontSize: "13px", borderRadius: "8px", borderColor: "#e2e8f0" }}
                      />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[13px] pt-1 border-t border-[#f1f5f9]">
                  {catRows.map((c) => (
                    <div key={c.name} className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1.5 text-[#334155] font-medium truncate">
                        <span className="w-2 h-2 rounded-full shrink-0" style={catSw(c.name)} />
                        {c.name}
                      </span>
                      <span className="tabular-nums font-bold text-[#0f172a] shrink-0">
                        {Math.round(c.pct)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 my-auto">
                {catRows.map((c) => (
                  <div key={c.name} className="space-y-1">
                    <div className="flex justify-between items-baseline text-[13px]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#1e293b]">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={catSw(c.name)} />
                        {c.name}
                      </span>
                      <span className="tabular-nums font-bold text-[#0f172a]">
                        {fmt(c.value)}{" "}
                        <span className="font-normal text-[#64748b]">({Math.round(c.pct)}%)</span>
                      </span>
                    </div>
                    <div className="h-3 bg-[#f1f5f9] rounded-full overflow-hidden p-0.5">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${c.value > 0 ? Math.max(5, (c.value / maxCatVal) * 100) : 0}%`,
                          ...catSw(c.name),
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Card 6: Penjualan per Varian */}
          <div className={`${bkCardCls} w-full min-w-0 p-4 sm:p-5 flex flex-col justify-between gap-3 @2xl:col-span-12 @4xl:col-span-6 @2xl:order-7 @7xl:col-span-1 @7xl:flex-1 @7xl:order-none`}>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
              <h3 className="text-[15px] font-bold text-[#0f172a]">Penjualan per Varian</h3>
              <span className="text-[13px] font-semibold tabular-nums text-[#64748b]">
                {fmt(akm)} btl
              </span>
            </div>

            {akm > 0 ? (
              <div className="flex flex-col gap-3 my-auto">
                <div className="relative w-full h-[155px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={variantRows.filter((v) => v.value > 0)}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={44}
                        outerRadius={66}
                        paddingAngle={3.5}
                        cornerRadius={6}
                        stroke="none"
                      >
                        {variantRows
                          .filter((v) => v.value > 0)
                          .map((v) => (
                            <Cell key={v.code} fill={v.color} />
                          ))}
                      </Pie>
                      <Tooltip
                        formatter={(val: any, name: any) => [`${fmt(Number(val) || 0)} btl`, name]}
                        contentStyle={{ fontSize: "13px", borderRadius: "8px", borderColor: "#e2e8f0" }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[11px] font-semibold text-[#64748b] uppercase tracking-wider">Total</span>
                    <span className="text-base font-extrabold tabular-nums text-[#0f172a] leading-tight">
                      {fmt(akm)}
                    </span>
                    <span className="text-[11px] text-[#64748b]">btl</span>
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-[#f1f5f9]">
                  {variantRows.map((v) => (
                    <div key={v.code} className="space-y-1">
                      <div className="flex items-center gap-2 text-[13px]">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: v.color }}
                        />
                        <span className="font-bold text-[#0f172a] w-7">{v.code}</span>
                        <span className="text-[#475569] truncate flex-1">{v.name}</span>
                        <span className="tabular-nums font-bold text-[#0f172a] whitespace-nowrap">
                          {fmt(v.value)}{" "}
                          <span className="font-normal text-[#64748b]">({Math.round(v.pct)}%)</span>
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#f1f5f9] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${v.value > 0 ? Math.max(4, Math.round(v.pct)) : 0}%`, backgroundColor: v.color }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-[13px] text-[#64748b] py-8 text-center">
                Belum ada penjualan di bulan ini.
              </div>
            )}
          </div>
        </div>

        {/* BARIS BAWAH: EVALUASI HARIAN & MINGGUAN */}
        <div className="@2xl:col-span-12 @2xl:order-last @7xl:order-none grid grid-cols-1 @4xl:grid-cols-12 gap-4 items-stretch">
          {/* EVALUASI HARIAN */}
          <div className={`${bkCardCls} min-w-0 @4xl:col-span-6 p-4 sm:p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#f1f5f9]">
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-[#0f172a]">Evaluasi Harian</h2>
                <div className="text-[13px] text-[#64748b] truncate">
                  {actEvD ? tgl(actEvD) : "Belum ada BK tersimpan bulan ini"}
                </div>
              </div>
              {bkDates.length > 0 && actEvD && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={evDIdx <= 0}
                    onClick={() => onSelectEvDay(bkDates[evDIdx - 1].d)}
                    className="h-8 w-8 rounded-lg border border-[#cbd5e1] bg-white text-[13px] font-bold text-[#334155] disabled:opacity-35 cursor-pointer"
                  >
                    ◀
                  </button>
                  <select
                    value={actEvD}
                    onChange={(e) => onSelectEvDay(e.target.value)}
                    className="h-8 rounded-lg border border-[#cbd5e1] bg-white px-2 text-[13px] font-semibold text-[#0f172a]"
                  >
                    {[...bkDates].reverse().map((opt) => (
                      <option key={opt.d} value={opt.d}>
                        {opt.label}
                        {opt.isLast ? " (Akhir)" : ""}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={evDIdx < 0 || evDIdx >= bkDates.length - 1}
                    onClick={() => onSelectEvDay(bkDates[evDIdx + 1].d)}
                    className="h-8 w-8 rounded-lg border border-[#cbd5e1] bg-white text-[13px] font-bold text-[#334155] disabled:opacity-35 cursor-pointer"
                  >
                    ▶
                  </button>
                </div>
              )}
            </div>

            {!evDayData || !actEvD ? (
              <div className="text-[13px] text-[#64748b] py-2">
                Simpan BK minimal 1 sesi untuk melihat rekap &amp; evaluasi harian.
              </div>
            ) : (
              (() => {
                const { dc, rbPct, prevCmp, mainCats, kendShort, missRows, availCats, activeCat, stopsF, downsF, upsF } =
                  evDayData;
                return (
                  <div className="space-y-2.5 text-[13px] text-[#1e293b]">
                    <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[13px] text-[#334155]">
                        Total hari ini: <b className="text-[#0f172a]">{fmt(dc.tot)} botol</b>{" "}
                        <span className="text-[13px] text-[#64748b] tabular-nums">
                          (Pagi {fmt(dc.se.Pagi)} · Sore {fmt(dc.se.Sore)})
                        </span>
                      </div>
                      {dc.pbN > 0 && (
                        <span className="shrink-0 text-[13px] font-bold text-[#92400e]">
                          PB: {dc.pbN} (+{dc.pbBot} btl)
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-bold text-[#334155]">Kunjungan Rumah</span>
                        <span
                          className={`text-[13px] font-bold tabular-nums ${
                            rbPct >= 80
                              ? "text-[#047857]"
                              : rbPct >= 60
                              ? "text-[#b45309]"
                              : "text-[#b91c1c]"
                          }`}
                        >
                          {rbPct}% beli · {rbPct >= 80 ? "Bagus" : rbPct >= 60 ? "Cukup" : "Perlu ditingkatkan"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center">
                        {[
                          ["Jadwal", dc.plg, "PLG"],
                          ["Didatangi", dc.rk, "RK"],
                          ["Ada org", dc.ra, "RA"],
                          ["Beli", dc.rb, "RB"],
                        ].map(([lb0, val, sub]) => (
                          <div key={String(lb0)} className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-1.5 py-1.5">
                            <div className="text-[13px] font-bold text-[#475569]">{lb0}</div>
                            <div className="text-base font-extrabold tabular-nums text-[#0f172a] leading-tight">
                              {fmt(Number(val))}
                            </div>
                            <div className="text-[13px] text-[#64748b]">{sub}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#fef2f2] border border-[#fecaca] px-3 py-2.5 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-bold text-[#7f1d1d]">Ringkasan Hari Ini</span>
                        {prevCmp.hasOther && (
                          <span
                            className={`text-[13px] font-bold tabular-nums ${
                              prevCmp.diff > 0
                                ? "text-[#047857]"
                                : prevCmp.diff < 0
                                ? "text-[#b91c1c]"
                                : "text-[#334155]"
                            }`}
                          >
                            {prevCmp.diff > 0 ? "Naik" : prevCmp.diff < 0 ? "Turun" : "Sama"}{" "}
                            {fmt(Math.abs(prevCmp.diff))} btl vs {ds(prevCmp.targetD)}
                            {prevCmp.beforeTot > 0 ? ` (${fmt(prevCmp.beforeTot)} btl)` : ""}
                          </span>
                        )}
                      </div>
                      {prevCmp.hasOther && mainCats.length > 0 && (
                        <div className="text-[13px] text-[#450a0a] leading-snug">
                          • {prevCmp.diff < 0 ? "Paling turun di" : "Paling naik di"}{" "}
                          {mainCats
                            .map((c: any) => `${c.cat} (${c.diff > 0 ? "+" : ""}${fmt(c.diff)} botol)`)
                            .join(", ")}
                          .
                        </div>
                      )}
                      {!prevCmp.hasOther && evDayData.rankCats.length > 0 && (
                        <div className="text-[13px] text-[#450a0a] leading-snug">
                          • Penjualan terbanyak dari {evDayData.rankCats[0].cat} (
                          {Math.round(evDayData.rankCats[0].pct)}% · {fmt(evDayData.rankCats[0].tot)} botol).
                        </div>
                      )}
                      {kendShort.length > 0 && (
                        <div className="text-[13px] text-[#450a0a] leading-snug">
                          • Yang belum beli: {kendShort.join(" · ")}.
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setEvDayDet((v) => !v)}
                      className="w-full py-2 px-3 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-bold text-[#334155] flex items-center justify-between cursor-pointer"
                    >
                      <span>{evDayDet ? "Tutup rincian" : "Lihat siapa saja yang belum beli"}</span>
                      <span>{evDayDet ? "▲" : "▼"}</span>
                    </button>

                    {evDayDet && (
                      <div className="pt-1 border-t border-[#e2e8f0] space-y-2.5">
                        {missRows.length > 0 && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13px] font-bold text-[#334155]">
                                Yang belum beli, per jenis tempat
                              </span>
                              <span className="text-[13px] text-[#64748b]">Ketuk untuk lihat nama</span>
                            </div>
                            <div className="space-y-1">
                              {missRows.map(({ cat: mc, g, nTot }: any) => {
                                const isOpen = evMissCat === mc;
                                const parts: string[] = [];
                                if (g.kosong.length) parts.push(`${g.kosong.length} rumah kosong`);
                                if (g.tolak.length) parts.push(`${g.tolak.length} ada orang, tidak beli`);
                                if (g.noVisit.length) parts.push(`${g.noVisit.length} belum didatangi`);
                                if (g.zero.length) parts.push(`${g.zero.length} tidak beli`);
                                const allList = [
                                  ...g.kosong.map((x: any) => ({ ...x, tag: "Rumah kosong", cls: "bg-[#fef3c7] text-[#92400e]" })),
                                  ...g.tolak.map((x: any) => ({ ...x, tag: "Ada orang, tidak beli", cls: "bg-[#ffe4e6] text-[#9f1239]" })),
                                  ...g.noVisit.map((x: any) => ({ ...x, tag: "Belum didatangi", cls: "bg-[#e2e8f0] text-[#1e293b]" })),
                                  ...g.zero.map((x: any) => ({ ...x, tag: "Tidak beli", cls: "bg-[#f1f5f9] text-[#334155]" })),
                                ];
                                return (
                                  <div
                                    key={mc}
                                    className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] overflow-hidden"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setEvMissCat(isOpen ? "" : mc)}
                                      className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                                    >
                                      <span className="inline-flex items-center gap-1.5 font-bold text-[#0f172a] shrink-0">
                                        <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={catSw(mc)} />
                                        {mc} ({nTot})
                                      </span>
                                      <span className="text-[13px] text-[#334155] text-right">{parts.join(" · ")}</span>
                                    </button>
                                    {isOpen && (
                                      <div className="border-t border-[#e2e8f0] bg-white px-2.5 py-1 space-y-1 max-h-40 overflow-y-auto">
                                        {allList.map((it: any, ii: number) => (
                                          <div
                                            key={it.id + "-" + ii}
                                            className="flex items-center justify-between gap-2 text-[13px] py-0.5 border-b border-[#f1f5f9] last:border-b-0"
                                          >
                                            <span className="min-w-0 truncate">
                                              <b className="text-[#0f172a]">{it.name}</b>
                                              {it.grp && <span className="text-[#64748b]"> · {it.grp}</span>}{" "}
                                              <span className="text-[13px] text-[#64748b]">({it.se})</span>
                                            </span>
                                            <span className={`shrink-0 text-[13px] font-semibold px-1.5 py-0.5 rounded ${it.cls}`}>
                                              {it.tag}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <span className="text-[13px] font-bold text-[#334155]">Dibanding hari yang sama</span>
                            <span className="px-2 py-0.5 rounded-md bg-white border border-[#e2e8f0] text-[#b91c1c] text-[13px] font-semibold">
                              vs Minggu lalu ({ds(prevCmp.targetD)})
                            </span>
                          </div>
                          {!prevCmp.hasOther ? (
                            <div className="text-[13px] text-[#64748b] bg-[#f8fafc] border border-[#e2e8f0] rounded-lg px-2.5 py-2">
                              Belum ada BK tersimpan pada {tgl(prevCmp.targetD)}.
                            </div>
                          ) : (
                            <>
                              <div className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-1.5 flex items-center justify-between gap-2 text-[13px] tabular-nums">
                                <span>
                                  {ds(prevCmp.targetD)} ({fmt(prevCmp.beforeTot)}) → {ds(actEvD)} ({fmt(prevCmp.afterTot)})
                                </span>
                                <b
                                  className={
                                    prevCmp.diff > 0
                                      ? "text-[#047857]"
                                      : prevCmp.diff < 0
                                      ? "text-[#b91c1c]"
                                      : "text-[#334155]"
                                  }
                                >
                                  {prevCmp.diff > 0 ? "+" : ""}
                                  {fmt(prevCmp.diff)} btl
                                </b>
                              </div>
                              {prevCmp.catDiffs.filter((cd: any) => cd.diff !== 0).length > 0 && (
                                <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[13px] tabular-nums">
                                  {prevCmp.catDiffs
                                    .filter((cd: any) => cd.diff !== 0)
                                    .map((cd: any) => (
                                      <span key={cd.cat} className="inline-flex items-center gap-1">
                                        <span className="w-2 h-2 rounded-sm shrink-0" style={catSw(cd.cat)} />
                                        <span>{cd.cat}</span>{" "}
                                        <b className={cd.diff < 0 ? "text-[#be123c]" : "text-[#047857]"}>
                                          {cd.diff > 0 ? "+" : ""}
                                          {cd.diff}
                                        </b>
                                      </span>
                                    ))}
                                </div>
                              )}
                              {availCats.length > 1 && (
                                <div className="flex flex-wrap gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setEvalCat("")}
                                    className={`text-[13px] font-semibold px-2 py-0.5 rounded-md border cursor-pointer ${
                                      !activeCat
                                        ? "bg-[#b91c1c] text-white border-[#b91c1c]"
                                        : "bg-white text-[#334155] border-[#cbd5e1]"
                                    }`}
                                  >
                                    Semua
                                  </button>
                                  {availCats.map((c: string) => (
                                    <button
                                      key={c}
                                      type="button"
                                      onClick={() => setEvalCat(activeCat === c ? "" : c)}
                                      className={`text-[13px] font-semibold px-2 py-0.5 rounded-md border cursor-pointer ${
                                        activeCat === c
                                          ? "bg-[#b91c1c] text-white border-[#b91c1c]"
                                          : "bg-white text-[#334155] border-[#cbd5e1]"
                                      }`}
                                    >
                                      {c}
                                    </button>
                                  ))}
                                </div>
                              )}
                              <div className="space-y-1.5">
                                {stopsF.length > 0 && (
                                  <div className="rounded-lg bg-[#fff1f2] border border-[#fecdd3] p-2 space-y-1">
                                    <div className="text-[13px] font-bold text-[#881337]">
                                      Hari ini tidak beli ({stopsF.length} orang)
                                    </div>
                                    {stopsF.map((x: any) => (
                                      <div
                                        key={x.key}
                                        className="flex items-center justify-between gap-2 text-[13px] border-t border-[#fecdd3] pt-1"
                                      >
                                        <span className="min-w-0 truncate">
                                          <b className="text-[#0f172a]">{x.name}</b>{" "}
                                          <span className="text-[13px] text-[#475569]">
                                            ({x.cat}
                                            {x.st ? " · " + x.st : ""})
                                          </span>
                                        </span>
                                        <span className="shrink-0 tabular-nums font-bold text-[#be123c]">
                                          {fmt(x.before)}→0 (−{fmt(x.before)})
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {downsF.length > 0 && (
                                  <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] p-2 space-y-1">
                                    <div className="text-[13px] font-bold text-[#78350f]">
                                      Beli lebih sedikit ({downsF.length} orang)
                                    </div>
                                    {downsF.map((x: any) => (
                                      <div
                                        key={x.key}
                                        className="flex items-center justify-between gap-2 text-[13px] border-t border-[#fde68a] pt-1"
                                      >
                                        <span className="min-w-0 truncate">
                                          <b className="text-[#0f172a]">{x.name}</b>{" "}
                                          <span className="text-[13px] text-[#475569]">({x.cat})</span>
                                        </span>
                                        <span className="shrink-0 tabular-nums font-bold text-[#92400e]">
                                          {fmt(x.before)}→{fmt(x.after)} ({fmt(x.diff)})
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {upsF.length > 0 && (
                                  <div className="rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] p-2 space-y-1">
                                    <div className="text-[13px] font-bold text-[#064e3b]">
                                      Beli lebih banyak / pelanggan baru ({upsF.length} orang)
                                    </div>
                                    {upsF.map((x: any) => (
                                      <div
                                        key={x.key}
                                        className="flex items-center justify-between gap-2 text-[13px] border-t border-[#a7f3d0] pt-1"
                                      >
                                        <span className="min-w-0 truncate">
                                          <b className="text-[#0f172a]">{x.name}</b>{" "}
                                          <span className="text-[13px] text-[#475569]">
                                            ({x.cat}
                                            {x.pb ? " · PB" : ""})
                                          </span>
                                        </span>
                                        <span className="shrink-0 tabular-nums font-bold text-[#047857]">
                                          {fmt(x.before)}→{fmt(x.after)} (+{fmt(x.diff)})
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>

          {/* EVALUASI MINGGUAN */}
          <div className={`${bkCardCls} min-w-0 @4xl:col-span-6 p-4 sm:p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#f1f5f9]">
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-[#0f172a]">Evaluasi Mingguan (Senin–Minggu)</h2>
                <div className="text-[13px] text-[#64748b] truncate">
                  {activeWeekMeta
                    ? `Minggu ${activeWeekMeta.no}: ${activeWeekMeta.rangeStr} · vs hari yang sama`
                    : ""}
                </div>
              </div>
              <span className="text-[13px] font-bold text-[#b91c1c] shrink-0">
                Mgg {activeWeekMeta ? activeWeekMeta.no : 1}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {weeks.map((wk, wi) => (
                <button
                  key={wk.no}
                  type="button"
                  onClick={() => onSelectEvWeek(wi)}
                  className={`px-2.5 py-1.5 rounded-lg text-[13px] font-semibold border cursor-pointer transition-colors ${
                    wi === actWIdx
                      ? "bg-[#b91c1c] border-[#b91c1c] text-white"
                      : wk.hasData
                      ? "bg-white border-[#cbd5e1] text-[#1e293b] hover:bg-[#f8fafc]"
                      : "bg-[#f8fafc] border-[#e2e8f0] text-[#94a3b8]"
                  }`}
                >
                  Mgg {wk.no} <span className="font-normal opacity-80">({wk.label})</span>
                </button>
              ))}
            </div>

            {!evWeekData || !evWeekData.we || !evWeekData.we.curFull.hasData ? (
              <div className="text-[13px] text-[#64748b] py-2">
                Belum ada data BK tersimpan pada minggu ini.
              </div>
            ) : (
              (() => {
                const { we, mxW, rmCur, rbPct, prevRbPct, availWC, actWC, wStops, wDowns, wUps } =
                  evWeekData;
                return (
                  <div className="space-y-2.5 text-[13px] text-[#1e293b]">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3 py-2">
                        <div className="text-[13px] font-medium text-[#475569]">Total Minggu Ini</div>
                        <div className="text-lg font-extrabold tabular-nums text-[#0f172a] mt-0.5">
                          {fmt(we.curFull.tot)} btl
                        </div>
                        <div className="text-[13px] text-[#475569]">
                          {we.curFull.actDays} hari · Pagi {fmt(we.curFull.se.Pagi)} · Sore{" "}
                          {fmt(we.curFull.se.Sore)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3 py-2">
                        <div className="text-[13px] font-medium text-[#475569]">
                          vs Hari Sama {we.hasSameCmp ? `(${we.scopeLbl})` : ""}
                        </div>
                        {we.hasSameCmp ? (
                          <>
                            <div
                              className={`text-lg font-extrabold tabular-nums mt-0.5 ${
                                we.diff > 0
                                  ? "text-[#047857]"
                                  : we.diff < 0
                                  ? "text-[#b91c1c]"
                                  : "text-[#0f172a]"
                              }`}
                            >
                              {we.diff > 0 ? "+" : ""}
                              {fmt(we.diff)} btl
                            </div>
                            <div className="text-[13px] text-[#475569] tabular-nums">
                              {we.pct !== null ? `${we.diff >= 0 ? "+" : ""}${f1(we.pct)}% · ` : ""}
                              {fmt(we.prev.tot)} → {fmt(we.cur.tot)}
                            </div>
                          </>
                        ) : (
                          <div className="text-[13px] font-semibold text-[#64748b] mt-1">
                            Belum ada hari sama mgg lalu
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#475569]">
                        <span>Perbandingan per Hari (ketuk hari untuk rincian)</span>
                        <span className="inline-flex items-center gap-2.5">
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-sm bg-[#dc2626]" />
                            Ini
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-sm bg-[#94a3b8]" />
                            Mgg Lalu
                          </span>
                        </span>
                      </div>
                      <div
                        className="grid gap-1 items-end"
                        style={{ gridTemplateColumns: `repeat(${we.daily.length},minmax(0,1fr))` }}
                      >
                        {we.daily.map((dy: any) => {
                          const canTap = dy.cur.hasData;
                          return (
                            <button
                              key={dy.d}
                              type="button"
                              disabled={!canTap}
                              onClick={() => canTap && onJumpToDayFromWeek(dy.d)}
                              title={
                                canTap
                                  ? `${dy.lbl} ${dy.tglNum}: ${fmt(dy.cur.tot)} btl${
                                      dy.matched ? ` (mgg lalu ${fmt(dy.prev.tot)})` : ""
                                    }`
                                  : `${dy.lbl} ${dy.tglNum}: belum ada data`
                              }
                              className={`text-center space-y-0.5 focus:outline-none ${
                                canTap ? "cursor-pointer" : "opacity-45"
                              }`}
                            >
                              <div className="text-[13px] font-bold tabular-nums text-[#0f172a]">
                                {dy.cur.tot > 0 ? fmt(dy.cur.tot) : "–"}
                              </div>
                              <div className="h-14 flex items-end justify-center gap-0.5 bg-[#f1f5f9] rounded-md p-0.5">
                                {dy.cur.tot > 0 && (
                                  <div
                                    className="w-1/2 flex flex-col-reverse rounded-t-sm overflow-hidden"
                                    style={{ height: `${Math.max(6, (dy.cur.tot / mxW) * 100)}%` }}
                                  >
                                    {CAT_STACK_ORDER.map(([cname]) => {
                                      const q = dy.cur.cats[cname] || 0;
                                      if (!q) return null;
                                      return (
                                        <div
                                          key={cname}
                                          style={{ height: `${(q / dy.cur.tot) * 100}%`, ...catSw(cname, true) }}
                                        />
                                      );
                                    })}
                                  </div>
                                )}
                                {dy.prev.tot > 0 && (
                                  <div
                                    className="w-1/3 rounded-t-sm bg-[#94a3b8]"
                                    style={{ height: `${Math.max(6, (dy.prev.tot / mxW) * 100)}%` }}
                                  />
                                )}
                              </div>
                              <div
                                className={`text-[13px] font-bold ${
                                  dy.dw === 0 ? "text-[#dc2626]" : "text-[#334155]"
                                }`}
                              >
                                {dy.lbl} <span className="font-normal text-[#64748b]">{dy.tglNum}</span>
                              </div>
                              <div
                                className={`text-[13px] tabular-nums font-bold leading-none ${
                                  dy.matched
                                    ? dy.diff > 0
                                      ? "text-[#047857]"
                                      : dy.diff < 0
                                      ? "text-[#be123c]"
                                      : "text-[#64748b]"
                                    : "text-[#94a3b8]"
                                }`}
                              >
                                {dy.matched ? `${dy.diff > 0 ? "+" : ""}${fmt(dy.diff)}` : "\u00A0"}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-bold text-[#334155]">
                          Rekap Rumah {we.hasSameCmp ? `(${we.scopeLbl})` : "(Minggu Ini)"}
                        </span>
                        <span className="text-[13px] text-[#334155] tabular-nums">
                          RB vs PLG:{" "}
                          {we.hasSameCmp && we.prev.plg ? (
                            <>
                              {prevRbPct}% → <b className="text-[#047857]">{rbPct}%</b>
                            </>
                          ) : (
                            <b className="text-[#047857]">{rbPct}%</b>
                          )}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center">
                        {[
                          ["PLG", rmCur.plg, we.prev.plg],
                          ["RK", rmCur.rk, we.prev.rk],
                          ["RA", rmCur.ra, we.prev.ra],
                          ["RB", rmCur.rb, we.prev.rb],
                        ].map(([lb0, v1, v0]) => {
                          const dv = Number(v1) - Number(v0);
                          return (
                            <div
                              key={String(lb0)}
                              className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-1.5 py-1.5"
                            >
                              <div className="text-[13px] font-bold text-[#475569]">{lb0}</div>
                              <div className="text-base font-extrabold tabular-nums text-[#0f172a] leading-tight">
                                {fmt(Number(v1))}
                              </div>
                              {we.hasSameCmp && (
                                <div
                                  className={`text-[13px] tabular-nums font-semibold ${
                                    dv > 0
                                      ? "text-[#047857]"
                                      : dv < 0
                                      ? "text-[#be123c]"
                                      : "text-[#64748b]"
                                  }`}
                                >
                                  {dv > 0 ? "+" : ""}
                                  {fmt(dv)}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {we.insights.length > 0 && (
                      <div className="rounded-xl bg-[#fef2f2] border border-[#fecaca] px-3 py-2.5 space-y-1">
                        <div className="text-[13px] font-bold text-[#7f1d1d]">Ringkasan Mingguan</div>
                        {we.insights.slice(0, 3).map((txt: string, idx: number) => (
                          <div key={idx} className="text-[13px] text-[#450a0a] leading-snug">
                            • {txt}
                          </div>
                        ))}
                      </div>
                    )}

                    {we.hasSameCmp && (
                      <button
                        type="button"
                        onClick={() => setEvWeekDet((v) => !v)}
                        className="w-full py-2 px-3 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-bold text-[#334155] flex items-center justify-between cursor-pointer"
                      >
                        <span>
                          {evWeekDet ? "Tutup Rincian Pelanggan" : "Lihat Rincian Pelanggan (Hari Sama)"}
                        </span>
                        <span>{evWeekDet ? "▲" : "▼"}</span>
                      </button>
                    )}

                    {we.hasSameCmp && evWeekDet && (
                      <div className="pt-1 border-t border-[#e2e8f0] space-y-2.5">
                        {we.catDiffs.filter((cd: any) => cd.diff !== 0).length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[13px] font-bold text-[#334155]">
                              Perubahan per Potensi ({we.scopeLbl})
                            </div>
                            <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[13px] tabular-nums">
                              {we.catDiffs
                                .filter((cd: any) => cd.diff !== 0)
                                .map((cd: any) => (
                                  <span key={cd.cat} className="inline-flex items-center gap-1">
                                    <span className="w-2 h-2 rounded-sm shrink-0" style={catSw(cd.cat)} />
                                    <span>
                                      {cd.cat}: {fmt(cd.before)}→{fmt(cd.after)}
                                    </span>{" "}
                                    <b className={cd.diff < 0 ? "text-[#be123c]" : "text-[#047857]"}>
                                      ({cd.diff > 0 ? "+" : ""}
                                      {fmt(cd.diff)})
                                    </b>
                                  </span>
                                ))}
                            </div>
                          </div>
                        )}

                        {(wStops.length > 0 || wDowns.length > 0 || wUps.length > 0) && (
                          <div className="space-y-1.5">
                            <div className="text-[13px] font-bold text-[#334155]">
                              Pelanggan yang Berpengaruh
                            </div>
                            {availWC.length > 1 && (
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={() => setEvWeekCat("")}
                                  className={`text-[13px] font-semibold px-2 py-0.5 rounded-md border cursor-pointer ${
                                    !actWC
                                      ? "bg-[#b91c1c] text-white border-[#b91c1c]"
                                      : "bg-white text-[#334155] border-[#cbd5e1]"
                                  }`}
                                >
                                  Semua
                                </button>
                                {availWC.map((c: string) => (
                                  <button
                                    key={c}
                                    type="button"
                                    onClick={() => setEvWeekCat(actWC === c ? "" : c)}
                                    className={`text-[13px] font-semibold px-2 py-0.5 rounded-md border cursor-pointer ${
                                      actWC === c
                                        ? "bg-[#b91c1c] text-white border-[#b91c1c]"
                                        : "bg-white text-[#334155] border-[#cbd5e1]"
                                    }`}
                                  >
                                    {c}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div className="space-y-1.5">
                              {wStops.length > 0 && (
                                <div className="rounded-lg bg-[#fff1f2] border border-[#fecdd3] p-2 space-y-1">
                                  <div className="text-[13px] font-bold text-[#881337]">
                                    Tidak beli (Top {wStops.length})
                                  </div>
                                  {wStops.map((x: any) => (
                                    <div
                                      key={x.key}
                                      className="flex items-center justify-between gap-2 text-[13px] border-t border-[#fecdd3] pt-1"
                                    >
                                      <span className="min-w-0 truncate">
                                        <b className="text-[#0f172a]">{x.name}</b>{" "}
                                        <span className="text-[13px] text-[#475569]">({x.cat})</span>
                                      </span>
                                      <span className="shrink-0 tabular-nums font-bold text-[#be123c]">
                                        {fmt(x.before)}→0 (−{fmt(x.before)})
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {wDowns.length > 0 && (
                                <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] p-2 space-y-1">
                                  <div className="text-[13px] font-bold text-[#78350f]">
                                    Beli lebih sedikit (Top {wDowns.length})
                                  </div>
                                  {wDowns.map((x: any) => (
                                    <div
                                      key={x.key}
                                      className="flex items-center justify-between gap-2 text-[13px] border-t border-[#fde68a] pt-1"
                                    >
                                      <span className="min-w-0 truncate">
                                        <b className="text-[#0f172a]">{x.name}</b>{" "}
                                        <span className="text-[13px] text-[#475569]">({x.cat})</span>
                                      </span>
                                      <span className="shrink-0 tabular-nums font-bold text-[#92400e]">
                                        {fmt(x.before)}→{fmt(x.after)} ({fmt(x.diff)})
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {wUps.length > 0 && (
                                <div className="rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] p-2 space-y-1">
                                  <div className="text-[13px] font-bold text-[#064e3b]">
                                    Naik / PB terbanyak (Top {wUps.length})
                                  </div>
                                  {wUps.map((x: any) => (
                                    <div
                                      key={x.key}
                                      className="flex items-center justify-between gap-2 text-[13px] border-t border-[#a7f3d0] pt-1"
                                    >
                                      <span className="min-w-0 truncate">
                                        <b className="text-[#0f172a]">{x.name}</b>{" "}
                                        <span className="text-[13px] text-[#475569]">
                                          ({x.cat}
                                          {x.pb ? " · PB" : ""})
                                        </span>
                                      </span>
                                      <span className="shrink-0 tabular-nums font-bold text-[#047857]">
                                        {fmt(x.before)}→{fmt(x.after)} (+{fmt(x.diff)})
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
