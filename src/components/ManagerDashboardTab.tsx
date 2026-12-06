import React, { useState, useRef, useEffect, useMemo } from "react";
import { X, Maximize2, Palette, Search } from "lucide-react";
import { MenuTitleIcon } from "./AppSidebar";
import { SampahBotolStrip } from "./SampahBotolCard";
import {
  KomposisiProdukChart,
  SektorTimChart,
  TrenHarianJocChart,
  CapaianGaugeRow,
  GAUGE_ROW_COLORS,
  PerformaAreaChart,
  DASHBOARD_THEMES,
  FIXED_PRODUCT_COLORS,
} from "./Charts";
import type { DashboardData } from "../types";
import { formatTruncated, formatPercentTruncated, bbColorClass, vsPctColorClass, rata2ColorClass } from "../utils/numberFormat";

// Jumlah varian tampilan per card (0..6).
const CARDS_COUNT = 7;
const CARD_CHART_VARIANTS: Record<number, number> = {
  0: 1, // Ringkasan Utama Tim (Hero Navy)
  1: 1, // Tren Penjualan Harian (JOC Combo Chart)
  2: 1, // Capaian & Target (Semi-Donut Gauge + Progress)
  3: 1, // Kurva Perbandingan Harian (Area Chart)
  4: 3, // Potensi Sektor Tim: radar <-> bar <-> donut
  5: 2, // Komposisi Produk: donut <-> bar
  6: 1, // Capaian & Peringkat YL (tabel)
};

const ACCENT_THEMES = [
  {
    ring: "hover:ring-brand-500/35",
    akm: "text-brand-700 dark:text-brand-300",
    areaPrimary: "#1d4f91",
    areaRef: "#059669",
  },
  {
    ring: "hover:ring-emerald-500/35",
    akm: "text-emerald-700 dark:text-emerald-300",
    areaPrimary: "#059669",
    areaRef: "#0284c7",
  },
  {
    ring: "hover:ring-indigo-500/35",
    akm: "text-indigo-700 dark:text-indigo-300",
    areaPrimary: "#4f46e5",
    areaRef: "#0ea5e9",
  },
];

const CARD_STYLE_STORAGE_KEY = "dashboardCardStyles_v2";

function loadCardStyles(): number[] {
  try {
    const raw = localStorage.getItem(CARD_STYLE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === CARDS_COUNT) {
        return parsed.map((n) => (Number.isFinite(Number(n)) ? Math.max(0, Math.trunc(Number(n))) : 0));
      }
    }
  } catch {
    // ignore
  }
  return Array(CARDS_COUNT).fill(0);
}

// Peringkat YL: sistem poin (total maksimal 100).
const RANK_MIN_RATA2 = 250;
const RANK_MAX_POIN = { thn: 30, tgt: 25, bln: 20, rata2: 15, bb: 10 };

function poinVs(rata2: number, base: number, maxPoin: number): number | null {
  if (!(base > 0)) return null;
  const pct = Math.min(Math.max((rata2 / base) * 100, 0), 100);
  return (pct / 100) * maxPoin;
}

function poinRata2(rata2: number): number {
  const r = Math.trunc(Number(rata2) || 0);
  if (r > 350) return 15;
  if (r > 300) return 10;
  if (r >= 250) return 5;
  return 0;
}

function poinBB(bbPct: number): number {
  if (bbPct <= 5) return 10;
  if (bbPct <= 10) return 5;
  return 0;
}

function buildYlRanking(perYL: Record<string, any> | undefined) {
  const rows = Object.values(perYL || {}).map((y: any) => {
    const vsTgt = y.targetYL > 0 ? Math.trunc((y.rata2 / y.targetYL) * 100) : 0;
    const vsBln = y.bulanLaluYL > 0 ? Math.trunc((y.rata2 / y.bulanLaluYL) * 100) : 0;
    const vsThn = y.tahunLaluYL > 0 ? Math.trunc((y.rata2 / y.tahunLaluYL) * 100) : 0;
    const bbPctNum = y.akumulasi + y.bbYL > 0 ? (y.bbYL / (y.akumulasi + y.bbYL)) * 100 : 0;
    const poin = {
      thn: poinVs(y.rata2, y.tahunLaluYL, RANK_MAX_POIN.thn),
      tgt: poinVs(y.rata2, y.targetYL, RANK_MAX_POIN.tgt),
      bln: poinVs(y.rata2, y.bulanLaluYL, RANK_MAX_POIN.bln),
      rata2: poinRata2(y.rata2),
      bb: poinBB(bbPctNum),
    };
    let earned = 0;
    let available = 0;
    (Object.keys(poin) as (keyof typeof poin)[]).forEach((k) => {
      const v = poin[k];
      if (v !== null) {
        earned += v;
        available += RANK_MAX_POIN[k];
      }
    });
    return {
      y,
      vsTgt,
      vsBln,
      vsThn,
      bbPctNum,
      poin,
      score: available > 0 ? (earned / available) * 100 : 0,
      lolos: Math.trunc(Number(y.rata2) || 0) >= RANK_MIN_RATA2,
      rThn: y.tahunLaluYL > 0 ? y.rata2 / y.tahunLaluYL : -1,
      rTgt: y.targetYL > 0 ? y.rata2 / y.targetYL : -1,
      rBln: y.bulanLaluYL > 0 ? y.rata2 / y.bulanLaluYL : -1,
    };
  });
  const sc = (r: { score: number }) => Math.round(r.score * 100) / 100;
  return rows.sort(
    (a, b) =>
      Number(b.lolos) - Number(a.lolos) ||
      sc(b) - sc(a) ||
      b.rThn - a.rThn ||
      b.rTgt - a.rTgt ||
      b.rBln - a.rBln
  );
}

// Tombol kontrol untuk mengganti tipe grafik / tema card
function StyleToggleButton({ onClick, label }: { onClick: (e: React.MouseEvent) => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      title="Ganti Tampilan Grafik & Warna"
      className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:text-brand-700 dark:hover:text-brand-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 px-2 py-1 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
    >
      <Palette className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{label || "Tampilan"}</span>
    </button>
  );
}

function FullscreenTriggerButton({ onClick, darkHero = false }: { onClick: (e: React.MouseEvent) => void; darkHero?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      title="Buka Layar Penuh"
      aria-label="Buka Layar Penuh"
      className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
        darkHero
          ? "text-white/75 hover:text-white hover:bg-white/15"
          : "text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
      }`}
    >
      <Maximize2 className="w-3.5 h-3.5" />
    </button>
  );
}

interface ManagerDashboardTabProps {
  dashboardData: DashboardData | null;
  targetTKU: any;
  cleanYlName?: (nama: string) => string;
  currentMonthTotal: (perYL: Record<string, any>, key: "yo" | "om" | "os" | "yt") => number;
  calculateSektorTotals?: (dashboard: DashboardData | null) => any;
  /** Bulan aktif (YYYY-MM) — dipakai grafik tren untuk menandai hari Minggu. */
  month?: string;
}

function ManagerDashboardTabInner({
  dashboardData,
  targetTKU,
  cleanYlName,
  currentMonthTotal,
  calculateSektorTotals,
  month,
}: ManagerDashboardTabProps) {
  const [fullscreenCardIndex, setFullscreenCardIndex] = useState<number | null>(null);
  const [cardStyleIdx, setCardStyleIdx] = useState<number[]>(loadCardStyles);
  const [compareRef, setCompareRef] = useState<"target" | "bulanLalu" | "tahunLalu">("target");
  const [ylSearch, setYlSearch] = useState("");
  const lastTapRef = useRef<{ time: number; index: number }>({ time: 0, index: -1 });

  useEffect(() => {
    try {
      localStorage.setItem(CARD_STYLE_STORAGE_KEY, JSON.stringify(cardStyleIdx));
    } catch {
      // ignore
    }
  }, [cardStyleIdx]);

  const cycleCardStyle = (index: number) => {
    const numVariants = CARD_CHART_VARIANTS[index] || 1;
    const totalCombos = numVariants * ACCENT_THEMES.length;
    setCardStyleIdx((prev) => {
      const next = [...prev];
      next[index] = ((next[index] || 0) + 1) % totalCombos;
      return next;
    });
  };

  const getCardStyle = (index: number) => {
    const numVariants = CARD_CHART_VARIANTS[index] || 1;
    const combo = cardStyleIdx[index] || 0;
    const variantIdx = combo % numVariants;
    const themeIdx = Math.floor(combo / numVariants) % ACCENT_THEMES.length;
    return {
      variantIdx,
      accent: ACCENT_THEMES[themeIdx],
      chartTheme: DASHBOARD_THEMES[themeIdx % DASHBOARD_THEMES.length],
    };
  };

  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastTapPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const isInteractiveTarget = (target: EventTarget | null) =>
    !!(target as HTMLElement | null)?.closest?.(
      'button, a, input, select, textarea, label, svg[role="img"], .recharts-wrapper, [data-no-fullscreen]'
    );

  const handleCardTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStartRef.current = t ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };

  const handleCardTouchEnd = (index: number, e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const t = e.changedTouches[0];
    const now = Date.now();
    const resetTap = () => {
      lastTapRef.current = { time: 0, index: -1 };
    };
    if (!start || !t || isInteractiveTarget(e.target)) {
      resetTap();
      return;
    }
    const moved = Math.hypot(t.clientX - start.x, t.clientY - start.y);
    if (moved > 10 || now - start.t > 250) {
      resetTap();
      return;
    }
    const last = lastTapRef.current;
    const near = Math.hypot(t.clientX - lastTapPosRef.current.x, t.clientY - lastTapPosRef.current.y) < 40;
    if (last.index === index && now - last.time < 300 && near) {
      setFullscreenCardIndex(index);
      resetTap();
    } else {
      lastTapRef.current = { time: now, index };
      lastTapPosRef.current = { x: t.clientX, y: t.clientY };
    }
  };

  const handleCardDoubleClick = (index: number, e: React.MouseEvent) => {
    if (isInteractiveTarget(e.target)) return;
    setFullscreenCardIndex(index);
  };

  const handleNextCard = () => {
    setFullscreenCardIndex((prev) => (prev === null ? null : (prev + 1) % CARDS_COUNT));
  };

  const handlePrevCard = () => {
    setFullscreenCardIndex((prev) => (prev === null ? null : (prev - 1 + CARDS_COUNT) % CARDS_COUNT));
  };

  useEffect(() => {
    if (fullscreenCardIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreenCardIndex(null);
      if (e.key === "ArrowRight") handleNextCard();
      if (e.key === "ArrowLeft") handlePrevCard();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [fullscreenCardIndex]);

  const handleModalTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleModalTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    const deltaY = e.changedTouches[0].clientY - touchStartY.current;
    if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY)) {
      if (deltaX < 0) handleNextCard();
      else handlePrevCard();
    }
    touchStartX.current = null;
    touchStartY.current = null;
  };

  // Fullscreen landscape auto-fit scaling
  const fitOuterRef = useRef<HTMLDivElement>(null);
  const fitSizerRef = useRef<HTMLDivElement>(null);
  const fitInnerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outer = fitOuterRef.current;
    const sizer = fitSizerRef.current;
    const inner = fitInnerRef.current;
    if (fullscreenCardIndex === null || !outer || !sizer || !inner) return;

    const MIN_SCALE = 0.45;
    const reset = () => {
      inner.style.width = "";
      inner.style.transform = "";
      inner.style.transformOrigin = "";
      inner.style.flex = "";
      sizer.style.height = "";
      sizer.style.flex = "";
      sizer.style.overflow = "";
    };

    const compute = () => {
      reset();
      if (!(window.innerWidth > window.innerHeight)) return;
      const cs = getComputedStyle(outer);
      const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const padH = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const sz = getComputedStyle(sizer);
      const marV = (parseFloat(sz.marginTop) || 0) + (parseFloat(sz.marginBottom) || 0);
      const availH = outer.clientHeight - padV - marV - 2;
      const availW = outer.clientWidth - padH;
      if (availH <= 0 || availW <= 0) return;

      const visibleHeightAt = (scale: number) => {
        inner.style.flex = "none";
        inner.style.width = `${availW / scale}px`;
        return inner.offsetHeight * scale;
      };

      let scale = 1;
      if (visibleHeightAt(1) > availH) {
        let lo = MIN_SCALE;
        let hi = 1;
        if (visibleHeightAt(MIN_SCALE) <= availH) {
          for (let i = 0; i < 9; i++) {
            const mid = (lo + hi) / 2;
            if (visibleHeightAt(mid) <= availH) lo = mid;
            else hi = mid;
          }
        }
        scale = lo;
      }

      if (scale >= 0.999) {
        reset();
        return;
      }
      const h = visibleHeightAt(scale);
      inner.style.transform = `scale(${scale})`;
      inner.style.transformOrigin = "top left";
      sizer.style.flex = "none";
      sizer.style.height = `${Math.ceil(h)}px`;
      sizer.style.overflow = "hidden";
    };

    let raf = 0;
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(compute);
    };

    schedule();
    const t1 = window.setTimeout(schedule, 300);
    const t2 = window.setTimeout(schedule, 1000);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(schedule);
      ro.observe(outer);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      ro?.disconnect();
      reset();
    };
  }, [fullscreenCardIndex, dashboardData]);

  // Derived data computations
  const trenData = useMemo(() => {
    if (!dashboardData) return [];
    const baseTarget = dashboardData?.targetTim?.target || targetTKU?.target || 0;
    const baseBulanLalu = dashboardData?.targetTim?.bulanLalu || targetTKU?.bln_lalu || 0;
    const baseTahunLalu = dashboardData?.targetTim?.tahunLalu || targetTKU?.thn_lalu || 0;
    return (dashboardData?.grafikHarian?.tanggal || []).map((t, idx, arr) => {
      const currentDay = parseInt(t, 10) || 0;
      const prevDay = idx > 0 ? parseInt(arr[idx - 1], 10) || 0 : 0;
      const gap = idx > 0 ? Math.max(1, currentDay - prevDay) : Math.max(1, currentDay);
      return {
        tanggal: t,
        penjualan: dashboardData?.grafikHarian?.penjualan?.[idx] || 0,
        balikBotol: dashboardData?.grafikHarian?.balikBotol?.[idx] || 0,
        target: Math.round(baseTarget) * gap,
        bulanLalu: Math.round(baseBulanLalu) * gap,
        tahunLalu: Math.round(baseTahunLalu) * gap,
      };
    });
  }, [dashboardData, targetTKU]);

  const compareAreaData = useMemo(() => {
    return trenData
      .filter((p) => p.penjualan > 0)
      .map((p) => ({
        label: String(parseInt(p.tanggal, 10) || p.tanggal),
        actual: p.penjualan,
        refValue:
          compareRef === "bulanLalu"
            ? p.bulanLalu || 0
            : compareRef === "tahunLalu"
            ? p.tahunLalu || 0
            : p.target || 0,
      }));
  }, [trenData, compareRef]);

  const rankedRows = useMemo(() => buildYlRanking(dashboardData?.perYL), [dashboardData?.perYL]);

  const filteredRankedRows = useMemo(() => {
    const q = ylSearch.trim().toLowerCase();
    if (!q) return rankedRows;
    return rankedRows.filter((r) => {
      const nama = String(r.y?.nama || "").toLowerCase();
      const cleaned = typeof cleanYlName === "function" ? cleanYlName(r.y?.nama || "").toLowerCase() : nama;
      return nama.includes(q) || cleaned.includes(q);
    });
  }, [rankedRows, ylSearch, cleanYlName]);

  if (!dashboardData) {
    return (
      <div className="p-12 text-center text-neutral-500 dark:text-neutral-400 font-semibold bd-card flex flex-col items-center justify-center gap-3 my-4">
        <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin" />
        <span>Memuat Data Dashboard...</span>
      </div>
    );
  }

  const cardTitles = [
    "Ringkasan Utama Tim",
    "Tren Penjualan Harian",
    "Capaian & Target",
    "Kurva Perbandingan Harian",
    "Potensi Sektor Tim",
    "Komposisi & Performa Produk",
    "Capaian & Peringkat YL",
  ];

  const bbTimPct =
    ((dashboardData?.bbTimRaw || 0) / ((dashboardData?.totalPenjualan || 0) + (dashboardData?.bbTimRaw || 0) || 1)) * 100;
  const akmDays = dashboardData?.hariAktif || 0;
  const akmVsTarget = (dashboardData?.totalPenjualan || 0) - (dashboardData?.targetTim?.target || 0) * akmDays;
  const akmVsBulanLalu = (dashboardData?.totalPenjualan || 0) - (dashboardData?.targetTim?.bulanLalu || 0) * akmDays;
  const akmVsTahunLalu = (dashboardData?.totalPenjualan || 0) - (dashboardData?.targetTim?.tahunLalu || 0) * akmDays;
  const formatAkmDiff = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatTruncated(Math.abs(value))} btl`;
  const gaugeItems = [
    { label: "vs Target", pct: Number.isFinite(Number(dashboardData?.vsTarget)) ? Number(dashboardData?.vsTarget) : null, color: GAUGE_ROW_COLORS.target, sub: formatAkmDiff(akmVsTarget) },
    { label: "vs Bln Lalu", pct: Number.isFinite(Number(dashboardData?.vsBulanLalu)) ? Number(dashboardData?.vsBulanLalu) : null, color: GAUGE_ROW_COLORS.bulanLalu, sub: formatAkmDiff(akmVsBulanLalu) },
    { label: "vs Thn Lalu", pct: Number.isFinite(Number(dashboardData?.vsTahunLalu)) ? Number(dashboardData?.vsTahunLalu) : null, color: GAUGE_ROW_COLORS.tahunLalu, sub: formatAkmDiff(akmVsTahunLalu) },
  ];
  const targetTimSub = `Target tim ${Math.trunc(dashboardData?.targetTim?.target || targetTKU?.target || 0).toLocaleString("id-ID")} btl/hr`;

  const jwpVal = Number(dashboardData?.jwp) || 0;
  const frekVal = Number(dashboardData?.frekuensiAbsen) || 0;
  const ewp = jwpVal > 0 ? Math.max(0, ((jwpVal - frekVal) / jwpVal) * 100) : 0;

  const ylsList = Object.values(dashboardData?.perYL || {});
  const distBuckets = (() => {
    let cUnder250 = 0;
    let c250 = 0;
    let c280 = 0;
    let c300 = 0;
    let c330 = 0;
    let c350 = 0;
    ylsList.forEach((y: any) => {
      const r = Math.trunc(Number(y?.rata2) || 0);
      if (r < 250) cUnder250++;
      else if (r < 280) c250++;
      else if (r < 300) c280++;
      else if (r < 330) c300++;
      else if (r < 350) c330++;
      else c350++;
    });
    return [
      { label: "> 350", count: c350, barColor: "#38bdf8", textColor: "text-sky-300" },
      { label: "330–349", count: c330, barColor: "#34d399", textColor: "text-emerald-300" },
      { label: "300–329", count: c300, barColor: "#a78bfa", textColor: "text-violet-300" },
      { label: "280–299", count: c280, barColor: "#fb923c", textColor: "text-orange-300" },
      { label: "250–279", count: c250, barColor: "#facc15", textColor: "text-amber-300" },
      { label: "< 250", count: cUnder250, barColor: "#fb7185", textColor: "text-rose-300" },
    ];
  })();

  const maxBucketCount = Math.max(1, ...distBuckets.map((b) => b.count));
  const sektorData = typeof calculateSektorTotals === "function" ? calculateSektorTotals(dashboardData) : [];
  const yoTotal = currentMonthTotal(dashboardData?.perYL || {}, "yo");
  const omTotal = currentMonthTotal(dashboardData?.perYL || {}, "om");
  const osTotal = currentMonthTotal(dashboardData?.perYL || {}, "os");
  const ytTotal = currentMonthTotal(dashboardData?.perYL || {}, "yt");

  const peakSale = trenData.reduce((mx, p) => (p.penjualan > mx ? p.penjualan : mx), 0);
  const compareModeLabel =
    compareRef === "bulanLalu" ? "Bulan Lalu" : compareRef === "tahunLalu" ? "Tahun Lalu" : "Target";
  const compareRefDaily =
    compareRef === "bulanLalu"
      ? dashboardData?.targetTim?.bulanLalu || targetTKU?.bln_lalu || 0
      : compareRef === "tahunLalu"
      ? dashboardData?.targetTim?.tahunLalu || targetTKU?.thn_lalu || 0
      : dashboardData?.targetTim?.target || targetTKU?.target || 0;

  const renderCardContent = (index: number, isFullscreen: boolean = false) => {
    const style = getCardStyle(index);

    switch (index) {
      case 0: {
        // Kiri: Kartu Hero Navy (kompak tanpa ruang kosong) + Kartu Distribusi Rata-Rata YL di bawahnya
        const vsTgtVal = Math.trunc(dashboardData?.vsTarget || 0);
        const vsTgtTint =
          vsTgtVal >= 100 ? "text-emerald-300" : vsTgtVal >= 85 ? "text-amber-300" : "text-rose-300";
        const lolosCount = ylsList.filter((y: any) => Math.trunc(Number(y?.rata2) || 0) >= RANK_MIN_RATA2).length;
        const underCount = Math.max(0, ylsList.length - lolosCount);
        const comparisons = [
          {
            label: "vs Target",
            pct: Math.trunc(dashboardData?.vsTarget || 0),
            diff: formatAkmDiff(akmVsTarget),
          },
          {
            label: "vs Bln Lalu",
            pct: Math.trunc(dashboardData?.vsBulanLalu || 0),
            diff: formatAkmDiff(akmVsBulanLalu),
          },
          {
            label: "vs Thn Lalu",
            pct: Math.trunc(dashboardData?.vsTahunLalu || 0),
            diff: formatAkmDiff(akmVsTahunLalu),
          },
        ];

        return (
          <div className={`w-full flex flex-col gap-4 ${isFullscreen ? "p-2 sm:p-4" : "@2xl:grid @2xl:grid-cols-2 @4xl:flex @4xl:flex-col h-full"}`}>
            {/* Kartu 1: Navy Hero Ringkasan Tim (kompak, tanpa ruang kosong) */}
            <div className="w-full flex flex-col gap-3.5 rounded-2xl text-white bg-gradient-to-br from-[#0C2D57] via-[#143d73] to-[#0f2f5a] dark:from-[#071b38] dark:via-[#0f2f5a] dark:to-[#0C2D57] border border-[#1d4f91]/50 shadow-sm p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold tracking-tight text-white flex items-center gap-1.5">
                    <MenuTitleIcon id="dashboard" className="w-4 h-4 text-sky-300" />
                    <span>Ringkasan Tim</span>
                  </h2>
                  <p className="text-[11px] text-white/70 mt-0.5 font-medium">
                    {akmDays} hari aktif <span aria-hidden="true">·</span> {ylsList.length} YL
                  </p>
                </div>
                {!isFullscreen && (
                  <FullscreenTriggerButton darkHero onClick={() => setFullscreenCardIndex(0)} />
                )}
              </div>

              {/* Total Penjualan Hero */}
              <div>
                <span className="text-[11px] font-medium text-white/75 block">Total Penjualan</span>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-3xl font-extrabold font-mono tabular-nums tracking-tight text-white">
                    {Math.trunc(dashboardData?.totalPenjualan || 0).toLocaleString("id-ID")}
                  </span>
                  <span className="text-xs font-semibold text-white/75">btl</span>
                </div>
                <p className={`text-xs font-semibold font-mono tabular-nums mt-1 ${vsTgtTint}`}>
                  Capaian {vsTgtVal}% vs Target ({formatAkmDiff(akmVsTarget)})
                </p>
              </div>

              {/* Sub-metrik Utama */}
              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/15">
                <div>
                  <span className="text-[11px] text-white/70 block">Rata-Rata Tim</span>
                  <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-white mt-0.5 block break-words">
                    {Math.trunc(dashboardData?.rataHarian || 0).toLocaleString("id-ID")}
                    <span className="text-[11px] font-medium text-white/70 ml-1">btl/hr</span>
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-white/70 block">Sales / YL / Hr</span>
                  <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-white mt-0.5 block break-words">
                    {Math.trunc(dashboardData?.salesPerYl || 0).toLocaleString("id-ID")}
                    <span className="text-[11px] font-medium text-white/70 ml-1">btl</span>
                  </span>
                </div>
              </div>

              {/* Ringkasan Operasional */}
              <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-white/15 text-left">
                <div>
                  <span className="text-[11px] text-white/70 block">JWP / EWP</span>
                  <span className="text-sm font-bold font-mono tabular-nums text-white block mt-0.5">
                    {jwpVal}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-sky-200 block">
                    {ewp.toFixed(1).replace(".", ",")}%
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-white/70 block">Balik Botol</span>
                  <span className="text-sm font-bold font-mono tabular-nums text-white block mt-0.5">
                    {formatTruncated(dashboardData?.bbTimRaw || 0)}
                  </span>
                  <span className={`text-[11px] font-mono tabular-nums block ${bbTimPct > 10 ? "text-rose-300" : bbTimPct > 5 ? "text-amber-300" : "text-emerald-300"}`}>
                    {formatPercentTruncated(bbTimPct, 1)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-white/70 block">Absen 0 Sales</span>
                  <span className="text-sm font-bold font-mono tabular-nums text-white block mt-0.5">
                    {dashboardData?.ylAbsen || 0} YL
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-white/75 block">
                    {frekVal} kali
                  </span>
                </div>
              </div>

              {/* Akumulasi sampah botol (Tukar Botol) + rata-rata per YL */}
              <SampahBotolStrip month={month} />
            </div>

            {/* Kartu: vs Target, vs Bulan Lalu, vs Tahun Lalu (tepat di bawah Ringkasan Tim) */}
            <div className="bd-card w-full flex flex-col gap-3 p-4 sm:p-5 text-neutral-900 dark:text-neutral-100">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="bd-title">Capaian &amp; Target</h3>
              </div>
            <CapaianGaugeRow items={gaugeItems} />
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 font-medium text-center -mt-1">{targetTimSub}</p>
            <div className="space-y-2.5 pt-2.5 border-t border-[var(--line)]">
              {comparisons.map((c) => {
                const barW = Math.min(100, Math.max(0, c.pct));
                const barBg =
                  c.pct >= 100
                    ? "bg-emerald-600 dark:bg-emerald-400"
                    : c.pct >= 85
                    ? "bg-brand-600 dark:bg-brand-400"
                    : c.pct >= 70
                    ? "bg-amber-500 dark:bg-amber-400"
                    : "bg-rose-600 dark:bg-rose-400";
                return (
                  <div key={c.label} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between text-xs gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-neutral-700 dark:text-neutral-200 min-w-0">{c.label}</span>
                      <span className="font-mono tabular-nums flex items-center gap-2 whitespace-nowrap">
                        <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{c.diff}</span>
                        <span className={`font-bold ${vsPctColorClass(c.pct)}`}>{c.pct}%</span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                      <div className={`h-full rounded-full transition-all duration-300 ${barBg}`} style={{ width: `${barW}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            </div>

            {/* Kartu 2: Distribusi Rata-Rata Harian YL */}
            <div className="bd-card w-full @2xl:col-span-2 @4xl:col-span-1 @4xl:flex-1 flex flex-col justify-between gap-3 p-4 sm:p-5 text-neutral-900 dark:text-neutral-100">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="bd-title">Distribusi Rata-Rata YL</h3>
                <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                  {ylsList.length} YL
                </span>
              </div>

              <div className="space-y-2.5 my-auto">
                {distBuckets.map((b) => {
                  const barW = b.count > 0 ? Math.max(8, Math.round((b.count / maxBucketCount) * 100)) : 0;
                  return (
                    <div key={b.label} className="grid grid-cols-[56px_1fr_40px] items-center gap-2.5 text-xs">
                      <span className="font-mono tabular-nums font-semibold text-neutral-700 dark:text-neutral-200">
                        {b.label}
                      </span>
                      <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${barW}%`, backgroundColor: b.barColor }}
                        />
                      </div>
                      <span
                        className={`font-mono tabular-nums text-right font-bold ${
                          b.count > 0 ? "text-neutral-900 dark:text-white" : "text-neutral-400 dark:text-neutral-500"
                        }`}
                      >
                        {b.count} YL
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--line)] text-[11px] font-mono tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  ≥ 250/hr: {lolosCount} YL
                </span>
                <span className={underCount > 0 ? "text-rose-600 dark:text-rose-400 font-semibold" : "text-neutral-400 dark:text-neutral-500"}>
                  &lt; 250/hr: {underCount} YL
                </span>
              </div>
            </div>
          </div>
        );
      }

      case 1: {
        // Tengah Atas: Tren Penjualan Harian
        return (
          <div
            className={`bd-card w-full text-neutral-900 dark:text-neutral-100 flex flex-col gap-3 ${
              isFullscreen ? "w-full min-h-full p-2 sm:p-4 border-0 shadow-none justify-center" : "p-4 sm:p-5 justify-start"
            }`}
          >
            {!isFullscreen && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
                <div className="min-w-0">
                  <h3 className="bd-title">Tren Penjualan Harian</h3>
                </div>
                <div className="flex items-center gap-3">
                  <div className="hidden sm:flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                    <span>
                      Puncak: <strong className="text-neutral-900 dark:text-white">{fmtBottles(peakSale)}</strong> btl
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      BB: <strong className="text-neutral-900 dark:text-white">{formatTruncated(dashboardData?.bbTimRaw || 0)}</strong> btl
                    </span>
                  </div>
                  <FullscreenTriggerButton onClick={() => setFullscreenCardIndex(1)} />
                </div>
              </div>
            )}
            <TrenHarianJocChart data={trenData} month={month} />
          </div>
        );
      }

      case 2: {
        // Tengah Bawah Kiri: Semi-Donut Gauge Capaian & Target
        return (
          <div
            className={`bd-card w-full h-full text-neutral-900 dark:text-neutral-100 flex flex-col justify-between gap-3 ${
              isFullscreen ? "w-full min-h-full p-2 sm:p-4 border-0 shadow-none justify-center" : "p-4 sm:p-5"
            }`}
          >
            {!isFullscreen && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="bd-title">Capaian &amp; Target</h3>
                <FullscreenTriggerButton onClick={() => setFullscreenCardIndex(2)} />
              </div>
            )}

            <CapaianGaugeRow items={gaugeItems} />
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 font-medium text-center -mt-1">{targetTimSub}</p>

          </div>
        );
      }

      case 3: {
        // Tengah Bawah Kanan: Kurva Area Perbandingan Harian
        return (
          <div
            className={`bd-card w-full h-full text-neutral-900 dark:text-neutral-100 flex flex-col justify-between gap-3 ${
              isFullscreen ? "w-full min-h-full p-2 sm:p-4 border-0 shadow-none justify-center" : "p-4 sm:p-5"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
              <div className="flex items-center gap-2 min-w-0">
                {!isFullscreen && <h3 className="bd-title truncate">Kurva Perbandingan</h3>}
              </div>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200/80 dark:border-neutral-700">
                  {(
                    [
                      { id: "target", label: "Target" },
                      { id: "bulanLalu", label: "Bln Lalu" },
                      { id: "tahunLalu", label: "Thn Lalu" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCompareRef(opt.id);
                      }}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        compareRef === opt.id
                          ? "bg-white dark:bg-neutral-900 text-brand-700 dark:text-brand-300 shadow-2xs"
                          : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {!isFullscreen && <FullscreenTriggerButton onClick={() => setFullscreenCardIndex(3)} />}
              </div>
            </div>

            <PerformaAreaChart
              data={compareAreaData}
              refLabel={compareModeLabel}
              primaryColor={style.accent.areaPrimary}
              refColor={style.accent.areaRef}
            />

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)] text-[11px] text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
              <span>
                Rata2 Tim: <strong className="text-neutral-900 dark:text-white">{Math.trunc(dashboardData?.rataHarian || 0).toLocaleString("id-ID")}</strong>/hr
              </span>
              <span>
                {compareModeLabel}: <strong className="text-neutral-900 dark:text-white">{Math.trunc(compareRefDaily).toLocaleString("id-ID")}</strong>/hr
              </span>
            </div>
          </div>
        );
      }

      case 4: {
        // Kanan Atas: Potensi Sektor Tim (Radar default + Bar + Donut)
        const sektorMode = style.variantIdx === 1 ? "bar" : style.variantIdx === 2 ? "donut" : "radar";
        return (
          <div
            className={`bd-card w-full text-neutral-900 dark:text-neutral-100 flex flex-col gap-3 ${
              isFullscreen ? "w-full min-h-full p-2 sm:p-4 border-0 shadow-none justify-center" : "p-4 sm:p-5"
            }`}
          >
            {!isFullscreen && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="bd-title">Potensi Sektor</h3>
                <div className="flex items-center gap-0.5">
                  <StyleToggleButton onClick={() => cycleCardStyle(4)} />
                  <FullscreenTriggerButton onClick={() => setFullscreenCardIndex(4)} />
                </div>
              </div>
            )}
            <SektorTimChart
              data={sektorData}
              chartType={sektorMode}
              colors={style.chartTheme.sektor}
              accentColor={style.chartTheme.tren.penjualan}
              monthlyTargetTotal={Math.round((dashboardData?.targetTim?.target || targetTKU?.target || 0) * 25)}
            />
          </div>
        );
      }

      case 5: {
        // Kanan Bawah: Komposisi & Performa Produk
        return (
          <div
            className={`bd-card w-full h-full text-neutral-900 dark:text-neutral-100 flex flex-col gap-3 ${
              isFullscreen ? "w-full min-h-full p-2 sm:p-4 border-0 shadow-none justify-center" : "p-4 sm:p-5"
            }`}
          >
            {!isFullscreen && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="bd-title">Komposisi Produk</h3>
                <div className="flex items-center gap-0.5">
                  <StyleToggleButton onClick={() => cycleCardStyle(5)} />
                  <FullscreenTriggerButton onClick={() => setFullscreenCardIndex(5)} />
                </div>
              </div>
            )}
            <KomposisiProdukChart
              yo={yoTotal}
              om={omTotal}
              os={osTotal}
              yt={ytTotal}
              height={isFullscreen ? 220 : 175}
              chartType={style.variantIdx === 1 ? "bar" : "donut"}
              colors={FIXED_PRODUCT_COLORS}
              rataItem={dashboardData?.rataItem}
            />
          </div>
        );
      }

      case 6: {
        // Bawah Penuh: Capaian & Peringkat YL
        return (
          <div
            className={`bd-card overflow-hidden text-neutral-900 dark:text-neutral-100 ${
              isFullscreen ? "w-full min-h-full border-0 shadow-none flex flex-col justify-start bg-white dark:bg-neutral-900" : ""
            }`}
          >
            {!isFullscreen && (
              <div className="p-3.5 sm:px-5 sm:py-3.5 bg-[var(--bg-card)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-baseline gap-2.5 min-w-0">
                  <h3 className="bd-title">Capaian &amp; Peringkat YL</h3>
                  <span className="text-xs text-neutral-500 dark:text-neutral-400 font-medium whitespace-nowrap">
                    {rankedRows.length} YL <span aria-hidden="true">·</span> Skor maks 100
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={ylSearch}
                      onChange={(e) => setYlSearch(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      placeholder="Cari YL..."
                      aria-label="Cari nama atau area YL"
                      className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[var(--bg-inset)] border border-[var(--line)] text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 w-36 sm:w-44"
                    />
                  </div>
                  <StyleToggleButton onClick={() => cycleCardStyle(6)} />
                  <FullscreenTriggerButton onClick={() => setFullscreenCardIndex(6)} />
                </div>
              </div>
            )}

            <div className={`overflow-x-auto overflow-y-auto ${isFullscreen ? "flex-1 min-h-0" : ""}`}>
              <table className="w-full text-left text-xs border-collapse min-w-[560px] sm:min-w-full">
                <thead className="sticky top-0 bg-[var(--bg-header)] z-10 border-b border-[var(--line)]">
                  <tr className="text-[var(--ink-2)] font-semibold text-[11px]">
                    <th className={`text-center whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>#</th>
                    <th className={`whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>Nama YL</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>Akm</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>Rata2/hr</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>vs Tgt</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>vs Bln</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>vs Thn</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>BB %</th>
                    <th className={`text-right whitespace-nowrap ${isFullscreen ? "p-1.5" : "px-3 py-2.5"}`}>Skor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--divider)] font-semibold">
                  {filteredRankedRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                        Tidak ada data YL yang cocok dengan pencarian &ldquo;{ylSearch}&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    filteredRankedRows.map((r, idx, arr) => {
                      const { y, vsTgt, vsBln, vsThn, bbPctNum, score, lolos, poin } = r;
                      const rincianPoin = `Vs Th Lalu: ${poin.thn === null ? "-" : poin.thn.toFixed(1)}/${RANK_MAX_POIN.thn} | Vs Tgt: ${poin.tgt === null ? "-" : poin.tgt.toFixed(1)}/${RANK_MAX_POIN.tgt} | Vs Bln: ${poin.bln === null ? "-" : poin.bln.toFixed(1)}/${RANK_MAX_POIN.bln} | Rata2: ${poin.rata2}/${RANK_MAX_POIN.rata2} | BB: ${poin.bb}/${RANK_MAX_POIN.bb}`;
                      const bbPct = formatTruncated(bbPctNum, 1, false);
                      const showDivider = !lolos && (idx === 0 || arr[idx - 1].lolos);
                      const rankLabel = lolos && idx < 3 ? ["🥇", "🥈", "🥉"][idx] : String(idx + 1);
                      return (
                        <React.Fragment key={y.nama}>
                          {showDivider && (
                            <tr className="bg-rose-50/80 dark:bg-rose-950/30">
                              <td colSpan={9} className="px-3 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                                Di bawah {RANK_MIN_RATA2}/hari — perlu evaluasi
                              </td>
                            </tr>
                          )}
                          <tr className="hover:bg-[var(--bg-hover)] text-neutral-900 dark:text-white transition-colors">
                            <td className={`text-center font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {rankLabel}
                            </td>
                            <td className={`truncate font-bold max-w-[130px] sm:max-w-[180px] md:max-w-[240px] ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {y.nama}
                            </td>
                            <td className={`text-right ${style.accent.akm} font-bold font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {Math.trunc(y.akumulasi || 0).toLocaleString("id-ID")}
                            </td>
                            <td className={`text-right ${rata2ColorClass(y.rata2)} font-bold font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {Math.trunc(y.rata2)}
                            </td>
                            <td className={`text-right ${vsPctColorClass(vsTgt)} font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {vsTgt}%
                            </td>
                            <td className={`text-right ${vsPctColorClass(vsBln)} font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {vsBln}%
                            </td>
                            <td className={`text-right ${vsPctColorClass(vsThn)} font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {vsThn}%
                            </td>
                            <td className={`text-right ${bbColorClass(bbPctNum)} font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}>
                              {bbPct}%
                            </td>
                            <td
                              title={rincianPoin}
                              className={`text-right font-mono tabular-nums whitespace-nowrap ${isFullscreen ? "px-1.5 py-1 text-xs" : "px-3 py-2.5"}`}
                            >
                              {Math.round(score)}
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div className="space-y-4">
      {/* FULLSCREEN MODAL SLIDER */}
      {fullscreenCardIndex !== null && (
        <div
          className="fixed inset-0 z-[9999] bg-neutral-950 p-1 sm:p-2 flex items-center justify-center select-none overflow-hidden"
          onTouchStart={handleModalTouchStart}
          onTouchEnd={handleModalTouchEnd}
        >
          <div className="w-full h-full max-w-7xl mx-auto bg-white dark:bg-neutral-900 rounded-xl sm:rounded-2xl shadow-2xl p-2 sm:p-3 flex flex-col justify-between relative overflow-hidden text-neutral-900 dark:text-neutral-100 border border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center justify-between pb-1.5 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-mono tabular-nums font-bold text-brand-700 dark:text-brand-300 shrink-0">
                  {fullscreenCardIndex + 1}/{CARDS_COUNT}
                </span>
                <span className="text-neutral-300 dark:text-neutral-700" aria-hidden="true">·</span>
                <h3 className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate">
                  {cardTitles[fullscreenCardIndex]}
                </h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden lg:inline text-[11px] text-neutral-500 dark:text-neutral-400">
                  Geser atau tekan panah kiri/kanan
                </span>
                <button
                  type="button"
                  onClick={() => setFullscreenCardIndex(null)}
                  className="bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 px-2.5 py-1 rounded-lg font-semibold text-xs flex items-center gap-1 transition-colors cursor-pointer border border-neutral-200 dark:border-neutral-700"
                  title="Tutup Layar Penuh"
                >
                  <X className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Tutup</span>
                </button>
              </div>
            </div>

            <div ref={fitOuterRef} className="flex-1 min-h-0 overflow-y-auto relative py-1 px-0.5 sm:px-2 flex flex-col">
              <div ref={fitSizerRef} className="w-full flex-1 flex flex-col justify-start my-1">
                <div ref={fitInnerRef} className="w-full flex-1 flex flex-col justify-start">
                  {renderCardContent(fullscreenCardIndex, true)}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center pt-1.5 border-t border-neutral-200 dark:border-neutral-800 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto px-2 py-0.5">
                {Array.from({ length: CARDS_COUNT }).map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setFullscreenCardIndex(i)}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      i === fullscreenCardIndex
                        ? "w-5 bg-brand-600 dark:bg-brand-400"
                        : "w-1.5 bg-neutral-300 dark:bg-neutral-600 hover:bg-neutral-400"
                    }`}
                    title={cardTitles[i]}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BENTO GRID DASHBOARD (3 zona di xl desktop, 2-zona lapang di md/lg, 1 kolom di HP) */}
      <div className="@container w-full min-w-0">
      <div className="grid grid-cols-1 @2xl:grid-cols-12 gap-4 items-stretch">
        {/* KIRI: Ringkasan Tim + Capaian & Target + Distribusi Rata-Rata YL */}
        <div
          onDoubleClick={(e) => handleCardDoubleClick(0, e)}
          onTouchStart={handleCardTouchStart}
          onTouchEnd={(e) => handleCardTouchEnd(0, e)}
          className="@2xl:col-span-12 @4xl:col-span-5 @7xl:col-span-3 @7xl:row-span-2 flex rounded-2xl cursor-pointer select-none min-w-0"
          title="Ketuk 2x untuk Layar Penuh"
        >
          {renderCardContent(0)}
        </div>

        {/* TENGAH: Tren Penjualan Harian (atas) + Kurva Perbandingan (bawah) */}
        <div className="@2xl:col-span-12 @4xl:col-span-7 @7xl:col-span-6 @7xl:col-start-4 @7xl:row-start-1 @7xl:row-span-2 flex flex-col gap-4 min-w-0">
          <div
            onDoubleClick={(e) => handleCardDoubleClick(1, e)}
            onTouchStart={handleCardTouchStart}
            onTouchEnd={(e) => handleCardTouchEnd(1, e)}
            className={`cursor-pointer transition-all hover:ring-2 ${getCardStyle(1).accent.ring} rounded-2xl select-none min-w-0`}
            title="Ketuk 2x untuk Layar Penuh"
          >
            {renderCardContent(1)}
          </div>

          <div
            onDoubleClick={(e) => handleCardDoubleClick(3, e)}
            onTouchStart={handleCardTouchStart}
            onTouchEnd={(e) => handleCardTouchEnd(3, e)}
            className={`flex-1 flex cursor-pointer transition-all hover:ring-2 ${getCardStyle(3).accent.ring} rounded-2xl select-none min-w-0`}
            title="Ketuk 2x untuk Layar Penuh"
          >
            {renderCardContent(3)}
          </div>
        </div>

        {/* KANAN: Radar Potensi Sektor + Donut Komposisi Produk */}
        <div className="@2xl:col-span-12 @7xl:col-span-3 @7xl:col-start-10 @7xl:row-start-1 @7xl:row-span-2 grid grid-cols-1 @2xl:grid-cols-2 @7xl:grid-cols-1 @7xl:flex @7xl:flex-col gap-4 min-w-0">
          <div
            onDoubleClick={(e) => handleCardDoubleClick(4, e)}
            onTouchStart={handleCardTouchStart}
            onTouchEnd={(e) => handleCardTouchEnd(4, e)}
            className={`cursor-pointer transition-all hover:ring-2 ${getCardStyle(4).accent.ring} rounded-2xl select-none flex`}
            title="Ketuk 2x untuk Layar Penuh"
          >
            {renderCardContent(4)}
          </div>

          <div
            onDoubleClick={(e) => handleCardDoubleClick(5, e)}
            onTouchStart={handleCardTouchStart}
            onTouchEnd={(e) => handleCardTouchEnd(5, e)}
            className={`cursor-pointer transition-all hover:ring-2 ${getCardStyle(5).accent.ring} rounded-2xl select-none flex-1 flex`}
            title="Ketuk 2x untuk Layar Penuh"
          >
            {renderCardContent(5)}
          </div>
        </div>

        {/* BAWAH PENUH: Tabel Capaian & Peringkat YL */}
        <div
          onDoubleClick={(e) => handleCardDoubleClick(6, e)}
          onTouchStart={handleCardTouchStart}
          onTouchEnd={(e) => handleCardTouchEnd(6, e)}
          className={`@2xl:col-span-12 cursor-pointer transition-all hover:ring-2 ${getCardStyle(6).accent.ring} rounded-2xl select-none`}
          title="Ketuk 2x untuk Layar Penuh"
        >
          {renderCardContent(6)}
        </div>
      </div>
      </div>
    </div>
  );
}

function fmtBottles(val: number): string {
  return Math.trunc(Number(val) || 0).toLocaleString("id-ID");
}

export const ManagerDashboardTab = React.memo(ManagerDashboardTabInner);
