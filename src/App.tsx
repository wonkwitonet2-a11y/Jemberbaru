import { useState, useEffect, useRef, useMemo, lazy, Suspense, type ComponentType } from "react";
import { KeyRound, Lock } from "lucide-react";
import JossLogo from "./components/JossLogo";
import { PWAInstallButton, OfflineLoginBadge } from "./components/PWAInstallBanner";
import { MotivasiConfig, DashboardData, EvaluasiData } from "./types";
import { safeFetchJson, parseJsonResponse } from "./lib/safeFetch";
import {
  getStoredManagerPin,
  getStoredYlList,
  saveStoredYlData,
} from "./lib/storage";
import {
  getFallbackDashboardData,
  getFallbackEvaluasiData,
} from "./lib/fallbackData";
import { resetSupabaseClient } from "./lib/supabaseClient";
import { useTbQueueSync } from "./lib/tbQueueSync";

const ManagerView = lazy(() =>
  import("./components/ManagerView")
    .then((m) => ({ default: m.ManagerView }))
    .catch((err) => {
      console.warn("Chunk loading error, reloading...", err);
      window.location.reload();
      return { default: () => null };
    })
);

const BkAdminEmbed = lazy(() =>
  import("./components/BkAdminEmbed")
    .then((m) => ({ default: m.BkAdminEmbed }))
    .catch((err) => {
      console.warn("Chunk loading error, reloading...", err);
      window.location.reload();
      return { default: () => null };
    })
);

const BkApp = lazy<ComponentType<Record<string, any>>>(() =>
  import("./bk/App.jsx").catch((err) => {
    console.warn("Chunk loading error, reloading...", err);
    window.location.reload();
    return { default: () => null };
  })
);

const AIChatBot = lazy<ComponentType<{ role: "manager" | "yl"; userName: string; botName?: string }>>(() =>
  import("./components/AIChatBot").catch((err) => {
    console.warn("Chunk loading error, reloading...", err);
    window.location.reload();
    return { default: () => null };
  })
);

function ViewLoadingFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center text-sm text-neutral-400">
      Memuat...
    </div>
  );
}

interface BkYlSummary {
  yl_id: string;
  nama: string;
  area: string;
  aktif?: boolean;
}

function normAreaDigits(v: string): string {
  const d = String(v || "").replace(/\D/g, "");
  return d ? d.slice(-2).padStart(2, "0") : "";
}

function cleanYlDisplayName(raw: string): string {
  return (
    String(raw || "")
      .trim()
      .replace(/^Area\s+\d+\s*[-_:]?\s*/i, "")
      .replace(/^\d+\s*[-_:]?\s*/, "")
      .replace(/^Area\s+[-_:]?\s*/i, "")
      .trim() || String(raw || "").trim()
  );
}

function normalizeYlIdFallback(nama: string, area?: string, kodeYl?: string): string {
  const k = String(kodeYl || "").trim();
  if (/^[A-Za-z0-9_-]{3,40}$/.test(k)) return k;
  const a = String(area || "").trim();
  if (/^[A-Za-z0-9_-]{2,20}$/.test(a)) return /^yl[-_]/i.test(a) ? a : `YL_${a}`;
  const ad = normAreaDigits(a);
  if (ad) return `YL_${ad}`;
  const slug = cleanYlDisplayName(nama)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return slug || "YL_BARU";
}

type AppSession =
  | { role: "manager"; name: string }
  | { role: "yl"; yl_id: string; name: string; area?: string; sessionToken?: string };

const AUTO_LOGOUT_SECONDS = 300;

function readSavedSession(): AppSession | null {
  try {
    const saved = localStorage.getItem("yakult_session");
    if (!saved) return null;
    const parsed = JSON.parse(saved);
    if (parsed && parsed.role === "yl" && typeof parsed.yl_id === "string" && parsed.yl_id.trim()) {
      return {
        role: "yl",
        yl_id: parsed.yl_id.trim(),
        name: String(parsed.name || parsed.yl_id),
        area: String(parsed.area || ""),
        sessionToken: typeof parsed.sessionToken === "string" ? parsed.sessionToken : "",
      };
    }
    if (parsed && parsed.role === "manager") {
      const lastActive = localStorage.getItem("lastActiveTimestamp");
      if (lastActive) {
        const diffSeconds = (Date.now() - parseInt(lastActive, 10)) / 1000;
        if (diffSeconds > AUTO_LOGOUT_SECONDS) {
          localStorage.removeItem("yakult_session");
          localStorage.removeItem("lastActiveTimestamp");
          return null;
        }
      }
      return { role: "manager", name: parsed.name || "Manager DP Jember 1" };
    }
    localStorage.removeItem("yakult_session");
  } catch {
    // Abaikan JSON corrupt
  }
  return null;
}

// ---------------------------------------------------------------------------
// Login offline Yakult Lady.
// Setelah login ONLINE berhasil, HP menyimpan hash PIN (PBKDF2 + salt, BUKAN PIN polos)
// beserta data sesinya. Saat offline, PIN dicocokkan dengan hash itu lalu sesi dipulihkan.
// ---------------------------------------------------------------------------
const OFFLINE_YL_KEY = "yakult_yl_offline_auth";

type YlSession = Extract<AppSession, { role: "yl" }>;
type OfflineYlEntry = { yl_id: string; salt: string; hash: string; session: YlSession };

const bytesToHex = (buf: ArrayBuffer | Uint8Array) =>
  Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

async function derivePinHash(pin: string, saltHex: string): Promise<string> {
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (!subtle) throw new Error("crypto.subtle tidak tersedia");
  const salt = new Uint8Array((saltHex.match(/.{2}/g) || []).map((h) => parseInt(h, 16)));
  const key = await subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return bytesToHex(bits);
}

function readOfflineYlEntries(): OfflineYlEntry[] {
  try {
    const raw = localStorage.getItem(OFFLINE_YL_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr)
      ? arr.filter((e) => e && typeof e.salt === "string" && typeof e.hash === "string" && e.session?.role === "yl")
      : [];
  } catch {
    return [];
  }
}

async function saveOfflineYl(pin: string, session: YlSession): Promise<void> {
  try {
    if (!pin || !session.yl_id) return;
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await derivePinHash(pin, salt);
    const rest = readOfflineYlEntries().filter((e) => e.yl_id !== session.yl_id);
    rest.push({ yl_id: session.yl_id, salt, hash, session });
    localStorage.setItem(OFFLINE_YL_KEY, JSON.stringify(rest));
  } catch {
    // Abaikan: login offline hanya fitur tambahan
  }
}

async function findOfflineYl(pin: string): Promise<YlSession | null> {
  try {
    for (const e of readOfflineYlEntries()) {
      if ((await derivePinHash(pin, e.salt)) === e.hash) {
        return { ...e.session, sessionToken: e.session.sessionToken || "" };
      }
    }
  } catch {
    // Abaikan
  }
  return null;
}


export default function App() {
  useTbQueueSync(); // antrean Tukar Botol dari aplikasi Android -> server Joss
  const [session, setSession] = useState<AppSession | null>(() => readSavedSession());
  const [embedBkYl, setEmbedBkYl] = useState<BkYlSummary | null>(null);
  const [pinInput, setPinInput] = useState<string>("");
  const [loginError, setLoginError] = useState<string>("");
  const [loginBusy, setLoginBusy] = useState<boolean>(false);
  // PIN YL yang baru diketik, hanya di memori (tidak disimpan) - dipakai login ulang diam-diam bila token ditolak server
  const pinMemRef = useRef<string>("");
  const reauthAtRef = useRef<number>(0);
  const [loading, setLoading] = useState<boolean>(() => !readSavedSession());

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("theme");
    if (saved === "dark" || saved === "light") return saved;
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#171717" : "#ffffff");
    localStorage.setItem("theme", theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === "light" ? "dark" : "light"));

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(() =>
    getFallbackDashboardData()
  );
  const [evaluasiData, setEvaluasiData] = useState<EvaluasiData | null>(() =>
    getFallbackEvaluasiData()
  );
  const [ylList, setYlList] = useState<any[]>(() => getStoredYlList());
  const [bkYlList, setBkYlList] = useState<BkYlSummary[]>([]);
  const [scriptUrl, setScriptUrl] = useState<string>("");
  const [motivasiConfig, setMotivasiConfig] = useState<MotivasiConfig>(() => {
    try {
      const saved = localStorage.getItem("yakult_motivasi_config");
      if (saved) return JSON.parse(saved);
    } catch {
      // Abaikan
    }
    return {
      list: [],
      terpilih: [],
      intervalDetik: 30,
      enabled: true,
      chatbotName: "AI Jember 1 Pro",
      tkuName: "DP Jember 1",
    };
  });

  const [activeManagerPin, setActiveManagerPin] = useState<string>(() => getStoredManagerPin());

  const [globalMonth, setGlobalMonth] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("yakult_global_month");
      if (saved && /^\d{4}-\d{2}$/.test(saved)) return saved;
    } catch {
      // Abaikan
    }
    return new Date().toISOString().substring(0, 7);
  });

  useEffect(() => {
    try {
      localStorage.setItem("yakult_global_month", globalMonth);
    } catch {
      // Abaikan
    }
  }, [globalMonth]);

  const updateGlobalMonth = async (month: string) => {
    setGlobalMonth(month);
    try {
      await safeFetchJson("/api/saveGlobalMonth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ globalMonth: month }),
      });
    } catch {
      // Abaikan saat offline
    }
  };

  useEffect(() => {
    const checkAutoLogout = () => {
      // Hanya sesi Manager yang dibatasi auto-logout 5 menit; sesi YL tetap aktif untuk kerja lapangan & offline
      try {
        const saved = localStorage.getItem("yakult_session");
        if (!saved) return false;
        const parsed = JSON.parse(saved);
        if (parsed?.role === "yl") return false;
      } catch {
        return false;
      }
      const lastActive = localStorage.getItem("lastActiveTimestamp");
      if (lastActive) {
        const diffSeconds = (Date.now() - parseInt(lastActive, 10)) / 1000;
        if (diffSeconds > AUTO_LOGOUT_SECONDS) {
          setSession(null);
          setEmbedBkYl(null);
          localStorage.removeItem("yakult_session");
          localStorage.removeItem("lastActiveTimestamp");
          setDashboardData(getFallbackDashboardData());
          setEvaluasiData(getFallbackEvaluasiData());
          return true;
        }
      }
      return false;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        localStorage.setItem("lastActiveTimestamp", Date.now().toString());
      } else if (document.visibilityState === "visible") {
        const wasLoggedOut = checkAutoLogout();
        if (!wasLoggedOut) {
          localStorage.setItem("lastActiveTimestamp", Date.now().toString());
        }
      }
    };

    const handleBeforeUnload = () => {
      localStorage.setItem("lastActiveTimestamp", Date.now().toString());
    };
    window.addEventListener("pagehide", handleBeforeUnload);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);

    const isLoggedOut = checkAutoLogout();
    if (!isLoggedOut) {
      localStorage.setItem("lastActiveTimestamp", Date.now().toString());
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setLoading(false);
      return () => {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        window.removeEventListener("beforeunload", handleBeforeUnload);
        window.removeEventListener("pagehide", handleBeforeUnload);
      };
    }

    Promise.all([
      safeFetchJson("/api/getPins"),
      safeFetchJson("/api/getScriptUrl"),
      safeFetchJson("/api/getMotivasi"),
      safeFetchJson("/api/getYlList"),
      safeFetchJson("/api/getSupabaseConfig"),
    ])
      .then(([pins, scr, mot, ylData, sbConf]) => {
        if (sbConf && sbConf.url && sbConf.key) {
          localStorage.setItem("supabase_url", sbConf.url);
          localStorage.setItem("supabase_key", sbConf.key);
          resetSupabaseClient();
        }
        const mgrPin = pins?.managerPin || getStoredManagerPin();
        setActiveManagerPin(mgrPin);

        if (ylData && Array.isArray(ylData.ylList) && ylData.ylList.length > 0) {
          setYlList(ylData.ylList);
          saveStoredYlData(ylData.ylList, mgrPin);
        } else {
          saveStoredYlData(getStoredYlList(), mgrPin);
        }

        if (scr && scr.scriptUrl) setScriptUrl(scr.scriptUrl);
        if (mot) {
          setMotivasiConfig((prev) => {
            const updated = {
              ...prev,
              ...mot,
              chatbotName: prev.chatbotName || mot.chatbotName || "AI Jember 1 Pro",
              tkuName: prev.tkuName || mot.tkuName || "DP Jember 1",
            };
            try {
              localStorage.setItem("yakult_motivasi_config", JSON.stringify(updated));
            } catch {
              // Abaikan
            }
            return updated;
          });
        }
      })
      .catch((e) => {
        console.error("Error loading configs:", e);
        setActiveManagerPin(getStoredManagerPin());
      })
      .finally(() => setLoading(false));

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handleBeforeUnload);
    };
  }, []);

  useEffect(() => {
    if (!session || session.role !== "manager") return;
    const pingInterval = setInterval(() => {
      if (document.visibilityState === "visible") {
        localStorage.setItem("lastActiveTimestamp", Date.now().toString());
      }
    }, 15000);
    return () => clearInterval(pingInterval);
  }, [session?.role]);

  useEffect(() => {
    if (!session || session.role !== "manager") return;
    refreshAllData();

    let interval: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (interval) return;
      interval = setInterval(() => {
        refreshAllData(true);
      }, 4000);
    };

    const stopPolling = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        refreshAllData(true);
        startPolling();
      }
    };

    if (!document.hidden) startPolling();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const handleBdUpdated = () => {
      refreshAllData(true);
    };
    window.addEventListener("bd_realisasi_updated", handleBdUpdated);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("bd_realisasi_updated", handleBdUpdated);
    };
  }, [session, scriptUrl, globalMonth]);

  const lastPayloadRef = useRef<Record<string, string>>({});
  const lastSlowPollRef = useRef<number>(0);
  const lastDataVersionRef = useRef<string>("");
  const lastManagerFetchRef = useRef<number>(0);

  const setIfChanged = <T,>(key: string, data: T, setter: (value: T) => void) => {
    const serialized = JSON.stringify(data);
    if (lastPayloadRef.current[key] === serialized) return false;
    lastPayloadRef.current[key] = serialized;
    setter(data);
    return true;
  };

  const refreshAllData = async (isBackground = false) => {
    if (!isBackground) {
      setLoading(true);
      lastPayloadRef.current = {};
    }

    try {
      const now = Date.now();
      const shouldPollSlowConfigs = !isBackground || now - lastSlowPollRef.current > 120000;
      if (shouldPollSlowConfigs) {
        lastSlowPollRef.current = now;
      }
      let shouldFetchManagerData = true;

      const vRes = await safeFetchJson<{ v?: string }>("/api/getDataVersion");
      const ver = vRes?.v || "";
      const unchanged =
        isBackground &&
        !!ver &&
        ver === lastDataVersionRef.current &&
        now - lastManagerFetchRef.current < 120000;
      if (ver) lastDataVersionRef.current = ver;
      if (unchanged) shouldFetchManagerData = false;
      if (shouldFetchManagerData) lastManagerFetchRef.current = now;

      const mgrPin = (activeManagerPin || getStoredManagerPin() || "").trim();
      const bkYlPromise = shouldPollSlowConfigs
        ? fetch("/api/bk-admin/yl?aktif=true", {
            headers: {
              "x-joss-role": "manager",
              "x-joss-pin": mgrPin,
            },
          })
            .then((r) => (r.ok ? r.json().catch(() => null) : null))
            .catch(() => null)
        : Promise.resolve(null);

      const [db, ev, mot, pins, ylListData, globalMonthData, bkYlData] = await Promise.all([
        shouldFetchManagerData
          ? safeFetchJson(`/api/getDashboardDP1?month=${globalMonth}`)
          : Promise.resolve(null),
        shouldFetchManagerData
          ? safeFetchJson(`/api/getEvaluasi?month=${globalMonth}`)
          : Promise.resolve(null),
        shouldPollSlowConfigs ? safeFetchJson("/api/getMotivasi") : Promise.resolve(null),
        shouldPollSlowConfigs ? safeFetchJson("/api/getPins") : Promise.resolve(null),
        shouldPollSlowConfigs ? safeFetchJson("/api/getYlList") : Promise.resolve(null),
        safeFetchJson("/api/getGlobalMonth"),
        bkYlPromise,
      ]);

      if (
        globalMonthData &&
        globalMonthData.globalMonth &&
        /^\d{4}-\d{2}$/.test(globalMonthData.globalMonth)
      ) {
        if (globalMonthData.globalMonth !== globalMonth) {
          setGlobalMonth(globalMonthData.globalMonth);
        }
      } else if (!isBackground) {
        updateGlobalMonth(globalMonth);
      }

      if (db) {
        setIfChanged("dashboard", db, setDashboardData);
      } else if (!isBackground) {
        const activeDatasetMonth =
          (globalMonthData && globalMonthData.globalMonth) || globalMonth || "2026-07";
        const fallbackDb = getFallbackDashboardData(activeDatasetMonth);
        setIfChanged("dashboard", fallbackDb, setDashboardData);
      }

      if (ev) {
        const rawEv = ev && ev.evaluasiData ? ev.evaluasiData : ev && ev.dataRows ? ev : null;
        const fallbackEv = getFallbackEvaluasiData(globalMonth || "2026-07");
        const finalEv = rawEv ? rawEv : fallbackEv;
        setIfChanged("evaluasi", finalEv, setEvaluasiData);
      }
      if (mot) {
        const motChanged = setIfChanged("motivasi", mot, () => {});
        if (motChanged) {
          setMotivasiConfig((prev) => ({
            ...mot,
            chatbotName: mot.chatbotName || prev.chatbotName || "AI Jember 1 Pro",
            tkuName: mot.tkuName || prev.tkuName || "DP Jember 1",
          }));
        }
      }
      if (pins && pins.managerPin) setIfChanged("managerPin", pins.managerPin, setActiveManagerPin);
      if (ylListData && Array.isArray(ylListData.ylList)) {
        setIfChanged("ylList", ylListData.ylList, setYlList);
      }
      if (bkYlData && bkYlData.ok && Array.isArray(bkYlData.items)) {
        setIfChanged("bkYlList", bkYlData.items, setBkYlList);
      }
    } catch (e) {
      console.error("Error loading data:", e);
    } finally {
      if (!isBackground) setLoading(false);
    }
  };

  // Login Admin/Manager atau Yakult Lady menggunakan PIN.
  // Online: diverifikasi server. Offline / server tak terjangkau: PIN dicocokkan dengan data
  // yang tersimpan di HP dari login online sebelumnya (Manager: PIN tersimpan, YL: hash PIN + sesi).
  const handleLogin = async () => {
    setLoginError("");
    if (loginBusy) return;

    const pin = pinInput.trim();
    if (!pin) return;
    setLoginBusy(true);

    const enterManagerOffline = (): boolean => {
      const mgrPin = activeManagerPin || getStoredManagerPin();
      if (pin !== mgrPin) return false;
      const newSession: AppSession = { role: "manager", name: "Manager DP Jember 1" };
      setSession(newSession);
      localStorage.setItem("yakult_session", JSON.stringify(newSession));
      localStorage.setItem("lastActiveTimestamp", Date.now().toString());
      setPinInput("");
      return true;
    };

    const enterYlOffline = async (): Promise<boolean> => {
      const found = await findOfflineYl(pin);
      if (!found) return false;
      pinMemRef.current = pin;
      setSession(found);
      localStorage.setItem("yakult_session", JSON.stringify(found));
      setPinInput("");
      return true;
    };

    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new Error("offline");
      }

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 10000);
      let res: Response;
      try {
        res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin }),
          signal: ac.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      const data = await res.json().catch(() => null);

      if (res.ok && data && data.ok && data.role === "yl") {
        const newSession: YlSession = {
          role: "yl",
          yl_id: String(data.yl_id || ""),
          name: String(data.name || data.yl_id || "Yakult Lady"),
          area: String(data.area || ""),
          sessionToken: String(data.sessionToken || ""),
        };
        setSession(newSession);
        localStorage.setItem("yakult_session", JSON.stringify(newSession));
        pinMemRef.current = pin;
        void saveOfflineYl(pin, newSession);
        setPinInput("");
        return;
      }

      if (res.ok && data && data.ok && data.role === "manager") {
        setActiveManagerPin(pin);
        try {
          localStorage.setItem("yakult_manager_pin", pin);
        } catch {
          // Abaikan
        }
        const newSession: AppSession = {
          role: "manager",
          name: data.name || "Manager DP Jember 1",
        };
        setSession(newSession);
        localStorage.setItem("yakult_session", JSON.stringify(newSession));
        localStorage.setItem("lastActiveTimestamp", Date.now().toString());
        setPinInput("");
        return;
      }

      if ((res.status === 403 || res.status === 429) && data?.error) {
        setLoginError(data.error);
        setPinInput("");
        return;
      }

      if (enterManagerOffline()) return;

      // Server error / balasan bukan JSON (mis. server mati) -> coba login offline YL
      const serverDown = res.status >= 500 || !data;
      if (serverDown && (await enterYlOffline())) return;

      setLoginError(
        serverDown
          ? "Server tidak bisa dihubungi, dan PIN ini belum pernah dipakai masuk online di HP ini."
          : data?.error || "PIN salah. Silakan coba kembali!"
      );
      setPinInput("");
    } catch {
      if (enterManagerOffline()) return;
      if (await enterYlOffline()) return;
      setLoginError(
        "Tidak ada koneksi internet. PIN ini belum pernah dipakai masuk online di HP ini, jadi belum bisa masuk offline."
      );
      setPinInput("");
    } finally {
      setLoginBusy(false);
    }
  };

  // Token sesi YL ditolak server (mis. server restart) -> login ulang diam-diam memakai PIN di memori.
  const reauthYl = async () => {
    const cur = session;
    const pin = pinMemRef.current;
    if (!cur || cur.role !== "yl" || !pin) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const now = Date.now();
    if (now - reauthAtRef.current < 30000) return;
    reauthAtRef.current = now;
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.role === "yl" && String(data.yl_id || "") === cur.yl_id && data.sessionToken) {
        const next: YlSession = {
          role: "yl",
          yl_id: cur.yl_id,
          name: String(data.name || cur.name),
          area: String(data.area || cur.area || ""),
          sessionToken: String(data.sessionToken),
        };
        setSession(next);
        localStorage.setItem("yakult_session", JSON.stringify(next));
        void saveOfflineYl(pin, next);
      }
    } catch {
      // Abaikan: akan dicoba lagi pada penolakan berikutnya
    }
  };

  // Sinkron Tukar Botol / BK menemukan token ditolak: login ulang diam-diam (bila PIN masih di memori)
  useEffect(() => {
    const h = () => { void reauthYl(); };
    window.addEventListener("yl-auth-fail", h);
    return () => window.removeEventListener("yl-auth-fail", h);
  });

  // Peta dropdown YL Admin -> BK YL
  const { ylAccountNames, ylOptionMap } = useMemo(() => {
    const map = new Map<string, BkYlSummary>();
    const byKode = new Map<string, BkYlSummary>();
    const byArea = new Map<string, BkYlSummary>();
    const byName = new Map<string, BkYlSummary>();

    bkYlList.forEach((b) => {
      if (!b || b.aktif === false) return;
      byKode.set(String(b.yl_id || "").trim().toUpperCase(), b);
      const aDigits = normAreaDigits(String(b.area || ""));
      const aRaw = String(b.area || "").trim().toUpperCase();
      if (aDigits && !byArea.has(aDigits)) byArea.set(aDigits, b);
      if (aRaw && !byArea.has(aRaw)) byArea.set(aRaw, b);
      const cname = cleanYlDisplayName(b.nama).toUpperCase();
      if (cname) byName.set(cname, b);
    });

    // Prioritaskan urutan daftar YL aktif dari Joss jika ada, lalu tambahkan YL BK yang belum ada
    const seenIds = new Set<string>();
    const names: string[] = [];

    const inactiveAreas = new Set<string>();
    const inactiveNames = new Set<string>();

    (ylList || []).forEach((y: any) => {
      if (!y || !y.nama) return;
      const statusLower = String(y.status || "").trim().toLowerCase();
      if (statusLower === "off" || statusLower === "resign") {
        if (y.area) inactiveAreas.add(String(y.area).trim().toLowerCase());
        const cname = cleanYlDisplayName(y.nama).toUpperCase();
        if (cname) inactiveNames.add(cname);
        return;
      }
      const kodeKey = String(y.kodeYl || "").trim().toUpperCase();
      const areaDigits = normAreaDigits(String(y.area || ""));
      const areaRaw = String(y.area || "").trim().toUpperCase();
      const nameKey = cleanYlDisplayName(y.nama).toUpperCase();
      const matched =
        (kodeKey && byKode.get(kodeKey)) ||
        (areaDigits && byArea.get(areaDigits)) ||
        (areaRaw && byArea.get(areaRaw)) ||
        (nameKey && byName.get(nameKey)) ||
        null;

      const entry: BkYlSummary = matched || {
        yl_id: normalizeYlIdFallback(y.nama, y.area, y.kodeYl),
        nama: cleanYlDisplayName(y.nama) || y.nama,
        area: String(y.area || ""),
        aktif: true,
      };
      if (seenIds.has(entry.yl_id)) return;
      seenIds.add(entry.yl_id);

      const label = String(y.nama || entry.nama);
      names.push(label);
      map.set(label, entry);
    });

    bkYlList.forEach((b) => {
      if (!b || b.aktif === false || seenIds.has(b.yl_id)) return;
      if (b.area && inactiveAreas.has(String(b.area).trim().toLowerCase())) return;
      const bClean = cleanYlDisplayName(b.nama).toUpperCase();
      if (bClean && inactiveNames.has(bClean)) return;
      seenIds.add(b.yl_id);
      const label = b.area ? `${b.area} ${cleanYlDisplayName(b.nama) || b.nama}` : b.nama;
      names.push(label);
      map.set(label, b);
    });

    names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return { ylAccountNames: names, ylOptionMap: map };
  }, [bkYlList, ylList]);

  const handleImpersonateYl = (label: string) => {
    if (session?.role !== "manager" || !label) return;
    const found = ylOptionMap.get(label);
    if (found) {
      setEmbedBkYl(found);
      return;
    }
    setEmbedBkYl({
      yl_id: normalizeYlIdFallback(label),
      nama: cleanYlDisplayName(label) || label,
      area: "",
      aktif: true,
    });
  };

  const handleBackToAdmin = () => {
    setEmbedBkYl(null);
    void refreshAllData(true);
  };

  const handleLogout = () => {
    setSession(null);
    setEmbedBkYl(null);
    localStorage.removeItem("yakult_session");
    setDashboardData(getFallbackDashboardData());
    setEvaluasiData(getFallbackEvaluasiData());
    lastPayloadRef.current = {};
  };

  const handleSaveScriptUrl = async (url: string) => {
    try {
      await fetch("/api/saveScriptUrl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scriptUrl: url }),
      });
      setScriptUrl(url);
      alert("Script URL berhasil diperbarui! Mencoba memuat ulang data...");
    } catch {
      alert("Gagal memperbarui URL.");
    }
  };

  const handleSaveMotivasiConfig = async (newConfig: MotivasiConfig) => {
    setMotivasiConfig(newConfig);
    try {
      localStorage.setItem("yakult_motivasi_config", JSON.stringify(newConfig));
    } catch {
      // Abaikan
    }

    try {
      const res = await fetch("/api/saveMotivasi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newConfig),
      });
      const json = await parseJsonResponse(res);

      if (res.ok && json?.ok) {
        alert("Pengaturan nama berhasil disimpan!");
      } else {
        alert("Pengaturan nama berhasil disimpan secara lokal!");
      }
    } catch (e: any) {
      console.warn("Server sync error, saved locally:", e);
      alert("Pengaturan nama berhasil disimpan secara lokal!");
    }
  };

  if (loading && !session) {
    return (
      <div className="min-h-[100dvh] bg-neutral-50 dark:bg-neutral-950 flex flex-col items-center justify-center text-neutral-800 dark:text-neutral-100">
        <div className="w-10 h-10 border-4 border-brand-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-bold text-neutral-500 mt-3 uppercase tracking-wider">
          Memuat Sistem Jember 1...
        </p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-neutral-100 dark:bg-neutral-950 p-4 relative overflow-hidden">
        <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_50%_36%,rgba(29,79,145,0.07),transparent_58%)]" />
        <div className="bg-white dark:bg-neutral-900 rounded-[1.75rem] max-w-sm w-full text-center shadow-[0_18px_48px_-20px_rgba(23,37,56,0.28)] border border-neutral-200 dark:border-neutral-800 relative z-10 overflow-hidden">
          <div className="px-6 pt-7 pb-6 bg-[#0C2D57] text-white">
            <div className="flex justify-center mb-3">
              <JossLogo size={76} animated inverted className="drop-shadow-sm" />
            </div>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-white uppercase">
              JEMBER OPERATION SALES SYSTEM
            </h1>
            <p className="text-[11px] text-blue-100 font-semibold uppercase tracking-wide mt-1">
              {motivasiConfig?.tkuName || "DP Jember 1"}
            </p>
          </div>

          <div className="p-6 sm:p-7 space-y-4">
            <div className="relative">
              <span className="absolute inset-y-0 left-0 flex items-center pl-3">
                <Lock className="h-4 w-4 text-brand-600 dark:text-brand-400" />
              </span>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ""))}
                placeholder="PIN Admin atau YL"
                className="w-full pl-9 pr-3 py-3 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-600 text-neutral-900 dark:text-neutral-100 rounded-xl text-center text-xl font-bold tracking-widest outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100 dark:focus:ring-brand-900/40 transition-all placeholder:text-neutral-400 dark:placeholder:text-neutral-500"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleLogin();
                }}
                autoFocus
              />
            </div>

            <OfflineLoginBadge />

            {loginError && (
              <p className="text-xs text-rose-600 font-bold text-center animate-shake">
                {loginError}
              </p>
            )}

            <button
              type="button"
              disabled={loginBusy}
              onClick={() => void handleLogin()}
              className="w-full bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-bold py-3.5 rounded-xl text-xs uppercase tracking-wider transition-all shadow-md shadow-brand-900/15 active:scale-[0.99] cursor-pointer"
            >
              {loginBusy ? "Memeriksa..." : "Masuk ke Aplikasi"}
            </button>

            <PWAInstallButton />

            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-snug">
              Admin masuk ke Dashboard Joss. Yakult Lady langsung masuk ke{" "}
              <b>Buku Kunjung (BK)</b> dan tetap bisa bekerja offline. Setelah masuk online sekali di HP ini,
              Yakult Lady bisa masuk lagi tanpa internet dengan PIN yang sama.
            </p>

            <div className="pt-1 flex justify-center items-center gap-1.5 text-[10px] text-neutral-500 font-semibold">
              <KeyRound className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
              <span>Sandi &amp; PIN dienkripsi server</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Yakult Lady langsung masuk ke Buku Kunjung (BK) penuh, offline-first + auto sync ke Joss
  if (session.role === "yl") {
    return (
      <div className="bk-light-surface min-h-[100dvh] bg-[#F4F5F7] text-slate-900">
        <Suspense fallback={<ViewLoadingFallback />}>
          <BkApp ylAccount={session} onYlLogout={handleLogout} onReauth={reauthYl} />
        </Suspense>
      </div>
    );
  }

  // Tampilkan BK YL penuh yang bisa diedit saat Admin memilih YL di dropdown
  if (embedBkYl) {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <BkAdminEmbed
          ylId={embedBkYl.yl_id}
          ylName={embedBkYl.nama}
          ylArea={embedBkYl.area}
          managerPin={activeManagerPin}
          activeMonth={globalMonth}
          onBackToAdmin={handleBackToAdmin}
          onDataSaved={() => void refreshAllData(true)}
        />
      </Suspense>
    );
  }

  return (
    <div
      className={`min-h-screen bg-neutral-100/60 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 transition-colors ${
        theme === "dark" ? "dark" : ""
      }`}
    >
      <Suspense fallback={<ViewLoadingFallback />}>
        <ManagerView
          onLogout={handleLogout}
          ylAccounts={ylAccountNames}
          onImpersonateYl={handleImpersonateYl}
          globalMonth={globalMonth}
          setGlobalMonth={updateGlobalMonth}
          dashboardData={dashboardData}
          evaluasiData={evaluasiData}
          onRefresh={refreshAllData}
          isRefreshing={loading}
          motivasiConfig={motivasiConfig}
          onUpdateMotivasi={handleSaveMotivasiConfig}
          scriptUrl={scriptUrl}
          onSaveScriptUrl={handleSaveScriptUrl}
          theme={theme}
          onToggleTheme={toggleTheme}
          managerPin={activeManagerPin}
        />
        <AIChatBot
          role={session.role}
          userName={session.name}
          botName={motivasiConfig?.chatbotName || "AI Jember 1 Pro"}
        />
      </Suspense>
    </div>
  );
}