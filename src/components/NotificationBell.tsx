import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Bell, Cake, AlertTriangle, CheckCircle2, Trash2, X, ChevronDown, ChevronUp, RotateCcw, Sparkles } from "lucide-react";
import { safeFetchJson } from "../lib/safeFetch";

export interface NotificationItem {
  id: string;
  category: "birthday" | "potensi";
  title: string;
  area: string;
  nama: string;
  subtitle: string;
  badgeText: string;
  badgeColor: string;
  source?: "bk" | "legacy";
  daysRemaining?: number;
  unfilledDates?: number[];
  mismatchDates?: number[];
  details?: Array<{
    date: number;
    dateStr: string;
    type: "empty" | "mismatch";
    source?: "bk" | "legacy";
    acuanSource?: "BD" | "Realisasi";
    acuan: number;
    aktual: number;
    selisih?: number;
    acuanDetail?: { yo: number; om: number; os: number; yt: number };
    aktualDetail?: { yo: number; om: number; os: number; yt: number };
  }>;
}

interface NotificationBellProps {
  role?: "manager" | "yl";
  currentYlName?: string;
  currentYlArea?: string;
  currentYlId?: string;
  currentYlBirthDate?: string;
  globalMonth?: string;
  ylList?: any[];
  variant?: "default" | "bk";
  bkDays?: Record<string, any>;
}

const MONTH_NAMES_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

function parseBirthDate(tglLahir: string): { month: number; day: number; year?: number } | null {
  if (!tglLahir || typeof tglLahir !== "string") return null;
  const clean = tglLahir.trim();
  const ymdMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymdMatch) {
    return {
      year: parseInt(ymdMatch[1], 10),
      month: parseInt(ymdMatch[2], 10),
      day: parseInt(ymdMatch[3], 10)
    };
  }
  const dmyMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    return {
      year: parseInt(dmyMatch[3], 10),
      month: parseInt(dmyMatch[2], 10),
      day: parseInt(dmyMatch[1], 10)
    };
  }
  const mdMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (mdMatch) {
    return {
      month: parseInt(mdMatch[1], 10),
      day: parseInt(mdMatch[2], 10)
    };
  }
  return null;
}

function calculateDaysUntilBirthday(bMonth: number, bDay: number, now: Date = new Date()): { days: number; targetDate: Date } {
  const currentYear = now.getFullYear();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  let target = new Date(currentYear, bMonth - 1, bDay);
  target.setHours(0, 0, 0, 0);

  if (target.getTime() < todayMidnight.getTime()) {
    target = new Date(currentYear + 1, bMonth - 1, bDay);
    target.setHours(0, 0, 0, 0);
  }

  const diffMs = target.getTime() - todayMidnight.getTime();
  const days = Math.round(diffMs / (1000 * 60 * 60 * 24));
  return { days, targetDate: target };
}

const SUPABASE_STORAGE_KEY = "yakult_dismissed_notifications_v1";

export function NotificationBell({
  role = "manager",
  currentYlName = "",
  currentYlArea = "",
  currentYlId = "",
  currentYlBirthDate = "",
  globalMonth = "",
  ylList = [],
  variant = "default",
  bkDays
}: NotificationBellProps) {
  const isBk = variant === "bk";
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [activeFilter, setActiveFilter] = useState<"all" | "birthday" | "potensi">("all");
  const [potensiRaw, setPotensiRaw] = useState<any[]>([]);
  const [fetchedYlList, setFetchedYlList] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [showHistory, setShowHistory] = useState<boolean>(false);

  const storageKey = useMemo(() => {
    if (role !== "yl") return SUPABASE_STORAGE_KEY;
    const scope = (currentYlArea || currentYlId || currentYlName || "yl")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_");
    return `${SUPABASE_STORAGE_KEY}_yl_${scope}`;
  }, [role, currentYlArea, currentYlId, currentYlName]);

  // Load dismissed notifications from localStorage first, then sync from Supabase
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    try {
      const local = localStorage.getItem(storageKey);
      if (local) return JSON.parse(local);
    } catch (e) {}
    return [];
  });

  useEffect(() => {
    try {
      const local = localStorage.getItem(storageKey);
      setDismissedIds(local ? JSON.parse(local) : []);
    } catch (e) {
      setDismissedIds([]);
    }
  }, [storageKey]);

  // Sync dismissed notifications cleanly via lightweight server endpoint (no client Supabase bundle in BK)
  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    let isMounted = true;
    safeFetchJson<{ ids?: string[] }>(`/api/getDismissedNotifications?key=${encodeURIComponent(storageKey)}`)
      .then((res) => {
        const remoteData = res?.ids;
        if (!isMounted || !remoteData || !Array.isArray(remoteData)) return;
        setDismissedIds((prev) => {
          const merged = Array.from(new Set([...prev, ...remoteData]));
          try {
            localStorage.setItem(storageKey, JSON.stringify(merged));
          } catch (e) {}
          return merged;
        });
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [storageKey]);

  // Fallback fetch ylList for YL birthday if ylList and currentYlBirthDate are empty (BK App handles its own fetch)
  useEffect(() => {
    if (role !== "yl" || isBk || currentYlBirthDate || (Array.isArray(ylList) && ylList.length > 0)) return;
    let alive = true;
    safeFetchJson<{ ylList?: any[] }>("/api/getYlList")
      .then((res) => {
        if (alive && res && Array.isArray(res.ylList)) {
          setFetchedYlList(res.ylList);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [role, isBk, currentYlBirthDate, ylList]);

  const activeMonth = useMemo(() => {
    if (globalMonth && /^\d{4}-\d{2}$/.test(globalMonth)) return globalMonth;
    return new Date().toISOString().substring(0, 7);
  }, [globalMonth]);

  // Fetch Realisasi Potensi notifications
  const fetchPotensiNotifications = useCallback(async () => {
    setIsLoading(true);
    try {
      const filterStr = role === "yl"
        ? (currentYlArea && currentYlName
            ? `${currentYlArea} ${currentYlName}`
            : currentYlArea || currentYlName || currentYlId || "")
        : "";
      const qNama = filterStr ? encodeURIComponent(filterStr) : "";
      const res = await safeFetchJson<{ ok: boolean; data: any[] }>(
        `/api/getPotensiNotifications?month=${activeMonth}&nama=${qNama}`
      );
      if (res && res.ok && Array.isArray(res.data)) {
        setPotensiRaw(res.data);
      } else {
        setPotensiRaw([]);
      }
    } catch (e) {
      console.warn("Failed to fetch potensi notifications:", e);
    } finally {
      setIsLoading(false);
    }
  }, [activeMonth, role, currentYlArea, currentYlName, currentYlId]);

  useEffect(() => {
    fetchPotensiNotifications();
  }, [fetchPotensiNotifications]);

  // Compute all notifications
  const allNotifications = useMemo(() => {
    const list: NotificationItem[] = [];
    const now = new Date();

    // 1. Birthday Notifications (H-7 s/d Hari H) — untuk Admin (semua YL) & akun BK YL (sesuai YL-nya)
    const sourceYlList =
      Array.isArray(ylList) && ylList.length > 0
        ? ylList
        : currentYlBirthDate
        ? [{ area: currentYlArea || "-", nama: currentYlName || "-", kodeYl: currentYlId || "", tglLahir: currentYlBirthDate }]
        : fetchedYlList;

    const cleanStr = (s: string) =>
      String(s || "")
        .replace(/^Area\s+\d+\s*[-_:]?\s*/i, "")
        .replace(/^\d+\s*[-_:]?\s*/, "")
        .trim()
        .toUpperCase();

    const normAreaStr = (s: string) => {
      const m = String(s || "").match(/\d+/);
      return m ? m[0].slice(-2).padStart(2, "0") : String(s || "").trim().toUpperCase();
    };

    const effectiveYlList =
      role === "yl"
        ? sourceYlList.filter((yl: any) => {
            if (!yl) return false;
            const myArea = normAreaStr(currentYlArea);
            const yArea = normAreaStr(yl.area);
            const myName = cleanStr(currentYlName);
            const yName = cleanStr(yl.nama);
            const myId = String(currentYlId || "").trim().toUpperCase();
            const yKode = String(yl.kodeYl || "").trim().toUpperCase();
            return (
              (myArea && yArea && myArea === yArea) ||
              (myName && yName && (yName === myName || yName.includes(myName) || myName.includes(yName))) ||
              (myId && yKode && myId === yKode)
            );
          })
        : sourceYlList;

    effectiveYlList.forEach((yl: any) => {
      if (yl.status === "Resign" || yl.status === "nonaktif") return;
      if (!yl.tglLahir) return;

      const birth = parseBirthDate(yl.tglLahir);
      if (!birth) return;

      const { days, targetDate } = calculateDaysUntilBirthday(birth.month, birth.day, now);
      // H-1 s/d H-7 hanya di Admin; di BK YL hanya keluar pada Hari H ultahnya
      const shouldShowBirthday = role === "yl" ? days === 0 : (days >= 0 && days <= 7);
      if (shouldShowBirthday) {
        const isToday = days === 0;
        const isTomorrow = days === 1;
        const bMonthName = MONTH_NAMES_ID[birth.month - 1] || "";
        const id = `bday_${yl.area || yl.nama}_${targetDate.getFullYear()}_${birth.month}_${birth.day}`;

        let countdownLabel = `H-${days}`;
        let badgeColor = isBk
          ? "bg-rose-100 text-rose-700 border-rose-200"
          : "bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800";
        if (isToday) {
          countdownLabel = "🎉 HARI INI!";
          badgeColor = "bg-red-500 text-white border-red-600 animate-pulse";
        } else if (isTomorrow) {
          countdownLabel = "⏰ BESOK (H-1)";
          badgeColor = isBk
            ? "bg-amber-100 text-amber-800 border-amber-300"
            : "bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700";
        }

        const ylTitle = `Selamat Ulang Tahun, ${yl.nama}!`;
        const mgrTitle = isToday
          ? `Hari Ini Ulang Tahun: Area ${yl.area} - ${yl.nama}!`
          : `H-${days} Ulang Tahun: Area ${yl.area} - ${yl.nama}`;

        list.push({
          id,
          category: "birthday",
          title: role === "yl" ? ylTitle : mgrTitle,
          area: String(yl.area || currentYlArea || "-"),
          nama: String(yl.nama || currentYlName || "-"),
          subtitle: `${birth.day} ${bMonthName} (${isToday ? "Hari ini" : isTomorrow ? "Besok" : `${days} hari lagi`})`,
          badgeText: countdownLabel,
          badgeColor,
          daysRemaining: days
        });
      }
    });

    const sumBkProd = (o: any) =>
      o && typeof o === "object"
        ? (Number(o.OM) || 0) + (Number(o.OS) || 0) + (Number(o.YO) || 0) + (Number(o.YT) || 0)
        : 0;

    const hasLocalBkTx = (dateStr: string): boolean => {
      if (!bkDays || typeof bkDays !== "object" || !dateStr) return false;
      const dayObj = bkDays[dateStr];
      if (!dayObj || typeof dayObj !== "object") return false;
      const svObj = dayObj.sv && typeof dayObj.sv === "object" ? dayObj.sv : null;
      if (svObj) {
        for (const se of ["Pagi", "Sore"]) {
          const svData = svObj[se]?.data;
          if (!svData || typeof svData !== "object") continue;
          if (svData.tx && Object.values(svData.tx).some((t) => sumBkProd(t) > 0)) return true;
          if (Array.isArray(svData.ib) && svData.ib.some((b: any) => sumBkProd(b) > 0)) return true;
        }
      }
      if (dayObj.tx && Object.values(dayObj.tx).some((t) => sumBkProd(t) > 0)) return true;
      if (Array.isArray(dayObj.ib) && dayObj.ib.some((b: any) => sumBkProd(b) > 0)) return true;
      return false;
    };

    // 2. Realisasi Potensi / Input BK Notifications
    potensiRaw.forEach((item: any) => {
      const area = String(item.area || "-");
      const nama = String(item.nama || "-");
      const sourceType: "bk" | "legacy" = item.source === "bk" ? "bk" : "legacy";
      const rawDetails: any[] = Array.isArray(item.details) ? item.details : [];
      const filteredDetails =
        sourceType === "bk" && bkDays
          ? rawDetails.filter((d) => !hasLocalBkTx(d.dateStr))
          : rawDetails;
      const unfilled =
        sourceType === "bk" && bkDays
          ? filteredDetails.filter((d) => d.type === "empty").map((d) => d.date)
          : (item.unfilledDates || []);
      const mismatch =
        sourceType === "bk" && bkDays
          ? filteredDetails.filter((d) => d.type === "mismatch").map((d) => d.date)
          : (item.mismatchDates || []);

      if (unfilled.length === 0 && mismatch.length === 0) return;

      const id = `potensi_${area}_${activeMonth}_u${unfilled.join(",")}_m${mismatch.join(",")}`;

      let subtitle = "";
      if (sourceType === "bk") {
        subtitle = `Belum ada transaksi BK pada tgl: ${unfilled.join(", ")}`;
      } else if (unfilled.length > 0 && mismatch.length > 0) {
        subtitle = `Tgl belum diisi: ${unfilled.join(", ")} • Tgl selisih: ${mismatch.join(", ")}`;
      } else if (unfilled.length > 0) {
        subtitle = `Belum diisi potensinya pada tgl: ${unfilled.join(", ")}`;
      } else {
        subtitle = `Ada selisih aktual vs acuan pada tgl: ${mismatch.join(", ")}`;
      }

      list.push({
        id,
        category: "potensi",
        source: sourceType,
        title:
          sourceType === "bk"
            ? role === "yl"
              ? `Realisasi Potensi (BK) Belum Diisi: Area ${area}`
              : `Input BK Belum Dikerjakan: Area ${area} - ${nama}`
            : role === "yl"
            ? `Laporan Realisasi Potensi: Area ${area}`
            : `Realisasi Potensi Belum Dikerjakan: Area ${area} - ${nama}`,
        area,
        nama,
        subtitle,
        badgeText:
          sourceType === "bk"
            ? `⚠️ ${unfilled.length} Hari Kosong`
            : unfilled.length > 0
            ? `⚠️ ${unfilled.length} Hari Kosong`
            : `⚡ ${mismatch.length} Hari Selisih`,
        badgeColor: unfilled.length > 0
          ? (isBk ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800")
          : (isBk ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"),
        unfilledDates: unfilled,
        mismatchDates: mismatch,
        details: filteredDetails
      });
    });

    return list;
  }, [ylList, fetchedYlList, currentYlBirthDate, currentYlArea, currentYlName, currentYlId, role, isBk, potensiRaw, activeMonth, bkDays]);

  // Active (un-dismissed) notifications
  const activeNotifications = useMemo(() => {
    return allNotifications.filter((n) => !dismissedIds.includes(n.id));
  }, [allNotifications, dismissedIds]);

  // Dismissed notifications (history)
  const dismissedNotifications = useMemo(() => {
    return allNotifications.filter((n) => dismissedIds.includes(n.id));
  }, [allNotifications, dismissedIds]);

  // Filtered active notifications
  const displayedNotifications = useMemo(() => {
    const source = showHistory ? dismissedNotifications : activeNotifications;
    if (activeFilter === "all") return source;
    return source.filter((n) => n.category === activeFilter);
  }, [showHistory, dismissedNotifications, activeNotifications, activeFilter]);

  // Save dismissed changes to LocalStorage and lightweight server store
  const persistDismissed = useCallback(async (newIds: string[]) => {
    setDismissedIds(newIds);
    try {
      localStorage.setItem(storageKey, JSON.stringify(newIds));
    } catch (e) {}
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    try {
      await fetch("/api/saveDismissedNotifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: storageKey, ids: newIds }),
      });
    } catch (e) {
      console.warn("Failed saving dismissed notifications:", e);
    }
  }, [storageKey]);

  // Dismiss one notification
  const handleDismiss = useCallback((id: string) => {
    if (dismissedIds.includes(id)) return;
    const next = [...dismissedIds, id];
    persistDismissed(next);
  }, [dismissedIds, persistDismissed]);

  // Dismiss all active notifications
  const handleDismissAll = useCallback(() => {
    const toAdd = activeNotifications.map((n) => n.id);
    const next = Array.from(new Set([...dismissedIds, ...toAdd]));
    persistDismissed(next);
  }, [activeNotifications, dismissedIds, persistDismissed]);

  // Restore one dismissed notification
  const handleRestore = useCallback((id: string) => {
    const next = dismissedIds.filter((item) => item !== id);
    persistDismissed(next);
  }, [dismissedIds, persistDismissed]);

  // Restore all dismissed notifications
  const handleRestoreAll = useCallback(() => {
    persistDismissed([]);
  }, [persistDismissed]);

  const toggleExpand = (id: string) => {
    setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const unreadCount = activeNotifications.length;

  return (
    <div className="relative inline-block">
      {/* Tombol Bel di Header */}
      <button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          if (!isOpen) {
            fetchPotensiNotifications();
          }
        }}
        className={`relative flex items-center justify-center transition-all duration-200 cursor-pointer ${
          isBk
            ? "p-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white"
            : unreadCount > 0
            ? "p-2 rounded-xl shadow-xs bg-brand-50 hover:bg-brand-100 dark:bg-brand-950/50 dark:hover:bg-brand-900/50 border border-brand-300 dark:border-brand-700 text-brand-700 dark:text-brand-300"
            : "p-2 rounded-xl shadow-xs bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 border border-neutral-200 dark:border-neutral-700 text-brand-600 dark:text-brand-300"
        }`}
        title={unreadCount > 0 ? `${unreadCount} Notifikasi Penting` : "Notifikasi"}
        aria-label="Notifikasi"
      >
        <Bell className={`w-4 h-4 ${isBk ? "text-white" : "text-brand-600 dark:text-brand-300"} ${unreadCount > 0 ? "animate-wiggle" : ""}`} />

        {/* Tanda Titik / Badge */}
        {unreadCount > 0 && (
          <span
            className={`absolute -top-1.5 -right-1.5 flex items-center justify-center min-w-[18px] h-4.5 px-1 rounded-full text-[9px] font-bold shadow-md animate-pulse ${
              isBk
                ? "bg-amber-400 text-slate-950 border-2 border-red-700"
                : "bg-brand-600 text-white border-2 border-white dark:border-neutral-900"
            }`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {/* Modal / Flyout Notifikasi */}
      {isOpen && (
        <div
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-[9999] flex items-start justify-center sm:justify-end sm:pr-6 sm:pt-16 p-3 bg-neutral-950/75 animate-in fade-in duration-150"
        >
          <div
            className={`w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200 border ${
              isBk
                ? "bg-white border-slate-200 text-slate-900"
                : "bg-neutral-900 dark:bg-neutral-950 border-neutral-700/80 text-neutral-100"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div
              className={`p-4 text-white flex items-center justify-between shadow-xs border-b ${
                isBk
                  ? "bg-red-700 border-red-800"
                  : "bg-neutral-900 dark:bg-neutral-950 border-neutral-800"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2 rounded-xl border ${
                    isBk
                      ? "bg-white/15 border-white/25"
                      : "bg-brand-600/20 border-brand-500/30"
                  }`}
                >
                  <Bell className={`w-5 h-5 ${isBk ? "text-white" : "text-brand-400"}`} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm sm:text-base leading-tight text-white">Pusat Notifikasi</h3>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                        isBk
                          ? "bg-white/20 border-white/30 text-white"
                          : "bg-brand-500/20 border-brand-500/30 text-brand-400"
                      }`}
                    >
                      {activeNotifications.length} Aktif
                    </span>
                  </div>
                  <p className={`text-[11px] font-medium ${isBk ? "text-red-100" : "text-neutral-400"}`}>
                    {role === "yl"
                      ? "Ucapan Ultah (Hari H) & Realisasi Potensi BK"
                      : "Pengingat Ultah (H-7) & Realisasi Potensi BK"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-xl hover:bg-white/20 text-white transition-colors cursor-pointer"
                title="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter Tabs & Quick Action */}
            <div
              className={`p-3 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
                isBk
                  ? "bg-slate-50 border-slate-200"
                  : "bg-neutral-50 dark:bg-neutral-800/60 border-neutral-200 dark:border-neutral-700/60"
              }`}
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveFilter("all")}
                  className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                    activeFilter === "all"
                      ? isBk
                        ? "bg-red-700 text-white shadow-sm"
                        : "bg-brand-600 text-white shadow-sm"
                      : isBk
                      ? "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                      : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
                  }`}
                >
                  Semua ({showHistory ? dismissedNotifications.length : activeNotifications.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFilter("birthday")}
                  className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1 ${
                    activeFilter === "birthday"
                      ? "bg-rose-600 text-white shadow-sm"
                      : isBk
                      ? "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                      : "bg-white dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  }`}
                >
                  <span>🎂</span>
                  <span>Ultah</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFilter("potensi")}
                  className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1 ${
                    activeFilter === "potensi"
                      ? "bg-amber-600 text-white shadow-sm"
                      : isBk
                      ? "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                      : "bg-white dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  }`}
                >
                  <span>🎯</span>
                  <span>Potensi</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {!showHistory && activeNotifications.length > 0 && (
                  <button
                    onClick={handleDismissAll}
                    className={`font-bold text-[11px] px-2 py-1 rounded transition-colors flex items-center gap-1 cursor-pointer ${
                      isBk
                        ? "text-slate-600 hover:text-red-700 hover:bg-slate-200"
                        : "text-neutral-500 hover:text-red-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                    }`}
                    title="Hapus / Tandai Selesai Semua"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus Semua</span>
                  </button>
                )}

                <button
                  onClick={() => setShowHistory(!showHistory)}
                  className={`text-[11px] font-bold px-2 py-1 rounded transition-colors cursor-pointer ${
                    showHistory
                      ? isBk
                        ? "bg-slate-900 text-white"
                        : "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                      : isBk
                      ? "text-slate-600 hover:text-slate-900"
                      : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-100 dark:text-neutral-400"
                  }`}
                  title="Lihat riwayat notifikasi yang telah dihapus"
                >
                  {showHistory ? "← Kembali ke Aktif" : `Riwayat (${dismissedIds.length})`}
                </button>
              </div>
            </div>

            {/* Notification List Body */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 divide-y divide-transparent">
              {isLoading && (
                <div className="py-8 text-center text-neutral-400 text-xs flex flex-col items-center gap-2">
                  <div className="w-6 h-6 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
                  <span>Memeriksa data notifikasi...</span>
                </div>
              )}

              {!isLoading && displayedNotifications.length === 0 && (
                <div className="py-12 px-4 text-center">
                  <div className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center mb-3 ${isBk ? "bg-emerald-100 text-emerald-600" : "bg-emerald-100 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400"}`}>
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <h4 className={`font-bold text-sm ${isBk ? "text-slate-800" : "text-neutral-800 dark:text-neutral-200"}`}>
                    {showHistory ? "Tidak ada riwayat notifikasi terhapus." : "Semua Sudah Beres & Bersih!"}
                  </h4>
                  <p className={`text-xs mt-1 max-w-xs mx-auto ${isBk ? "text-slate-500" : "text-neutral-500 dark:text-neutral-400"}`}>
                    {showHistory
                      ? "Notifikasi yang Anda hapus akan tercatat di sini dan tersimpan aman di Cloud."
                      : role === "yl"
                      ? "Tidak ada ulang tahun hari ini, dan seluruh tanggal BD / Realisasi sudah ada transaksinya di BK."
                      : "Tidak ada ulang tahun dalam 7 hari ke depan, dan seluruh tanggal BD / Realisasi sudah terisi transaksinya di BK."}
                  </p>
                </div>
              )}

              {!isLoading &&
                displayedNotifications.map((notif) => {
                  const isBirthday = notif.category === "birthday";
                  const isExpanded = !!expandedCards[notif.id];

                  return (
                    <div
                      key={notif.id}
                      className={`rounded-2xl border p-3.5 transition-all shadow-xs ${
                        isBk
                          ? isBirthday
                            ? "bg-gradient-to-br from-rose-50/70 via-white to-pink-50/50 border-rose-200"
                            : "bg-white border-slate-200 hover:border-amber-300"
                          : isBirthday
                          ? "bg-gradient-to-br from-rose-50/70 via-white to-pink-50/50 dark:from-rose-950/20 dark:via-neutral-800 dark:to-pink-950/10 border-rose-200 dark:border-rose-900/40"
                          : "bg-white dark:bg-neutral-800/90 border-neutral-200 dark:border-neutral-700/70 hover:border-amber-300 dark:hover:border-amber-700/60"
                      }`}
                    >
                      {/* Top Bar of Card */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <div
                            className={`p-2 rounded-xl shrink-0 mt-0.5 shadow-xs ${
                              isBirthday
                                ? "bg-rose-500 text-white"
                                : "bg-amber-500 text-white"
                            }`}
                          >
                            {isBirthday ? <Cake className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                          </div>

                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${isBk ? "bg-slate-900 text-white" : "bg-neutral-900 dark:bg-neutral-950 text-white"}`}>
                                Area {notif.area}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${notif.badgeColor}`}
                              >
                                {notif.badgeText}
                              </span>
                            </div>

                            <h4 className={`font-bold text-xs sm:text-sm mt-1 leading-snug ${isBk ? "text-slate-900" : "text-neutral-900 dark:text-neutral-100"}`}>
                              {notif.title}
                            </h4>
                            <p className={`text-[11px] font-medium mt-0.5 ${isBk ? "text-slate-500" : "text-neutral-500 dark:text-neutral-400"}`}>
                              {notif.subtitle}
                            </p>
                          </div>
                        </div>

                        {/* Dismiss or Restore Button */}
                        <div className="flex items-center gap-1 shrink-0">
                          {showHistory ? (
                            <button
                              onClick={() => handleRestore(notif.id)}
                              className={`p-1.5 rounded-lg transition-all cursor-pointer ${isBk ? "text-slate-400 hover:text-emerald-600 hover:bg-emerald-50" : "text-neutral-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"}`}
                              title="Pulihkan notifikasi ini ke daftar aktif"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              onClick={() => handleDismiss(notif.id)}
                              className={`p-1.5 rounded-lg transition-all cursor-pointer ${isBk ? "text-slate-400 hover:text-red-600 hover:bg-red-50" : "text-neutral-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"}`}
                              title="Hapus / Tutup notifikasi ini"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Detail Section for Potensi (Expandable) */}
                      {!isBirthday && notif.details && notif.details.length > 0 && (
                        <div className={`mt-2.5 pt-2 border-t ${isBk ? "border-slate-100" : "border-neutral-100 dark:border-neutral-700/60"}`}>
                          <button
                            onClick={() => toggleExpand(notif.id)}
                            className={`text-[11px] font-bold hover:underline flex items-center gap-1 cursor-pointer ${isBk ? "text-amber-700" : "text-amber-700 dark:text-amber-400"}`}
                          >
                            <span>{isExpanded ? "Sembunyikan Rincian Tanggal" : `Lihat ${notif.details.length} Tanggal Bermasalah`}</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>

                          {isExpanded && (
                            <div className="mt-2 space-y-1.5 max-h-48 overflow-y-auto pr-1">
                              {notif.details.map((d, dIdx) => {
                                const isKosong = d.type === "empty";
                                return (
                                  <div
                                    key={dIdx}
                                    className={`p-2 rounded-xl text-[11px] font-mono border flex items-center justify-between ${
                                      isBk
                                        ? isKosong
                                          ? "bg-rose-50/80 border-rose-200 text-rose-800"
                                          : "bg-amber-50/80 border-amber-200 text-amber-900"
                                        : isKosong
                                        ? "bg-rose-50/80 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/40 text-rose-800 dark:text-rose-200"
                                        : "bg-amber-50/80 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40 text-amber-900 dark:text-amber-200"
                                    }`}
                                  >
                                      <div>
                                        <span className={`font-bold font-sans px-1.5 py-0.5 rounded text-[10px] mr-1.5 ${isBk ? "bg-slate-900 text-white" : "bg-neutral-900 dark:bg-neutral-950 text-white"}`}>
                                          Tgl {d.date}
                                        </span>
                                        <span>
                                          {isKosong
                                            ? (d.source === "bk" || notif.source === "bk" ? "Belum Ada Transaksi BK" : "Belum Diisi (Potensi 0)")
                                            : `Selisih: ${d.aktual} vs Acuan ${d.acuan}`}
                                        </span>
                                      </div>
                                      <div className="text-right text-[10px] font-sans font-bold">
                                        {isKosong ? (
                                          <span className={isBk ? "text-rose-600" : "text-rose-600 dark:text-rose-400"}>
                                            Acuan{d.acuanSource ? ` ${d.acuanSource}` : ""}: {d.acuan} btl
                                          </span>
                                        ) : (
                                          <span className={isBk ? "text-amber-700" : "text-amber-700 dark:text-amber-300"}>
                                            Δ {d.selisih && d.selisih > 0 ? `+${d.selisih}` : d.selisih} btl
                                          </span>
                                        )}
                                      </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Friendly Birthday Greeting Note */}
                      {isBirthday && (
                        <div className={`mt-2.5 pt-2 border-t flex items-center gap-1.5 text-[11px] ${isBk ? "border-rose-100 text-rose-800" : "border-rose-100 dark:border-rose-900/30 text-rose-800 dark:text-rose-300"}`}>
                          <Sparkles className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          <span>
                            {notif.daysRemaining === 0
                              ? role === "yl"
                                ? "Selamat ulang tahun! Semoga selalu sehat, bahagia, dan sukses bersama Yakult."
                                : "Berikan ucapan selamat ulang tahun & semangat target hari ini!"
                              : role === "yl"
                              ? `Ulang tahun Anda tinggal ${notif.daysRemaining} hari lagi. Semangat selalu!`
                              : `Siapkan ucapan selamat ulang tahun untuk ${notif.nama} dalam ${notif.daysRemaining} hari kedepan.`}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Modal Footer */}
            <div className={`p-3 border-t flex items-center justify-between text-xs ${isBk ? "bg-slate-50 border-slate-200 text-slate-500" : "bg-neutral-50 dark:bg-neutral-800/80 border-neutral-200 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400"}`}>
              <span className="text-[10px]">
                ☁️ Riwayat hapus tersinkron ke Cloud
              </span>
              {showHistory && dismissedIds.length > 0 && (
                <button
                  onClick={handleRestoreAll}
                  className={`font-bold hover:underline cursor-pointer text-[11px] ${isBk ? "text-red-700" : "text-red-600 dark:text-red-400"}`}
                >
                  Pulihkan Semua
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
