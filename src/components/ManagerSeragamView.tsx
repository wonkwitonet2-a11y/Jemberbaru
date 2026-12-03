import React, { useState, useEffect, useRef } from "react";
import { MenuTitleIcon } from "./AppSidebar";
import { ChevronLeft, ChevronRight, Save, Info } from "lucide-react";
import { SERAGAM_KARYAWAN, SERAGAM_YL, type SeragamKind } from "../lib/seragamLabels";

const MTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

// Warna kartu per seragam (urutan sama dengan SERAGAM_KARYAWAN / SERAGAM_YL).
const THEMES = [
  {
    box: "bg-amber-50/50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800",
    title: "text-amber-800 dark:text-amber-400",
    dot: "bg-amber-400 border-amber-500",
    input: "border-amber-300 dark:border-amber-700 focus:ring-amber-500",
  },
  {
    box: "bg-brand-50/50 dark:bg-brand-900/20 border-brand-200 dark:border-brand-800",
    title: "text-brand-800 dark:text-brand-400",
    dot: "bg-brand-600 border-brand-700",
    input: "border-brand-300 dark:border-brand-700 focus:ring-brand-500",
  },
  {
    box: "bg-red-50/50 dark:bg-red-900/20 border-red-200 dark:border-red-800",
    title: "text-red-800 dark:text-red-400",
    dot: "bg-red-600 border-red-700",
    input: "border-red-300 dark:border-red-700 focus:ring-red-500",
  },
];

const PLACEHOLDERS = ["Contoh: 1, 8, 15", "Contoh: 2, 9, 16", "Contoh: 3, 10, 17"];

// Menu Seragam admin = HANYA pengaturan jadwal (tanggal per seragam). Tanpa gambar.
// Tampilan "seragam hari ini" ada di Dashboard.
export default function ManagerSeragamView() {
  const [settingTab, setSettingTab] = useState<SeragamKind>("karyawan");

  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth());

  const [schedules, setSchedules] = useState<any>({});
  const [schedulesKaryawan, setSchedulesKaryawan] = useState<any>({});

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // lite=1 → hanya jadwal, gambar seragam tidak ikut diunduh (hemat egress & memori HP)
    fetch("/api/getSeragam?lite=1").then(r => r.json())
      .then(data => {
        setSchedules(data.schedules || {});
        setSchedulesKaryawan(data.schedulesKaryawan || {});
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      });
  }, []);

  const monthKey = `${currentYear}-${(currentMonth + 1).toString().padStart(2, "0")}`;
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();

  const opts = settingTab === "yl" ? SERAGAM_YL : SERAGAM_KARYAWAN;
  const sched = settingTab === "yl" ? schedules : schedulesKaryawan;
  const setSched = settingTab === "yl" ? setSchedules : setSchedulesKaryawan;
  const monthSched = sched[monthKey] || {};

  // Teks mentah yang diketik admin (supaya koma & spasi tidak hilang saat mengetik)
  const [rawDates, setRawDates] = useState<Record<string, string>>({});
  const ready = useRef(false);

  const datesOf = (ms: any, uniformId: string) => {
    const dates: number[] = [];
    for (let i = 1; i <= daysInMonth; i++) if (ms[i] === uniformId) dates.push(i);
    return dates.join(", ");
  };

  // Isi ulang teks saat bulan/tab berganti atau data selesai dimuat
  useEffect(() => {
    if (loading) return;
    const init: Record<string, string> = {};
    opts.forEach(o => { init[o.id] = datesOf(monthSched, o.id); });
    setRawDates(init);
    ready.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey, daysInMonth, loading, settingTab]);

  const handleChange = (uniformId: string, val: string) => {
    setRawDates(prev => ({ ...prev, [uniformId]: val }));
    const parts = val.split(",").map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n) && n >= 1 && n <= daysInMonth);
    setSched((prev: any) => {
      const ms = { ...(prev[monthKey] || {}) };
      for (let i = 1; i <= daysInMonth; i++) if (ms[i] === uniformId) delete ms[i];
      parts.forEach(d => { ms[d] = uniformId; });
      return { ...prev, [monthKey]: ms };
    });
  };

  const handleBlur = (uniformId: string) => {
    setRawDates(prev => ({ ...prev, [uniformId]: datesOf(sched[monthKey] || {}, uniformId) }));
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await fetch("/api/saveSeragam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schedules, schedulesKaryawan })
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      alert("Jadwal berhasil disimpan!");
    } catch (e) {
      alert("Gagal menyimpan jadwal.");
    }
    setSaving(false);
  };

  if (loading) return <div className="p-8 text-center text-neutral-500 dark:text-neutral-400">Memuat data...</div>;

  return (
    <div className="p-4 sm:p-8 w-full max-w-none mx-auto pb-32">
      <div className="flex items-center gap-3 mb-6">
        <h1 className="font-bold text-2xl text-neutral-800 dark:text-neutral-100 flex items-center gap-2">
          <MenuTitleIcon id="seragam" className="w-6 h-6 text-brand-600 dark:text-brand-400" />
          Jadwal Seragam
        </h1>
      </div>

      <div className="flex bg-neutral-200/50 dark:bg-neutral-800 p-1 rounded-xl mb-6">
        <button
          onClick={() => setSettingTab("karyawan")}
          className={`flex-1 py-2.5 text-sm font-bold rounded-lg transition-colors ${settingTab === "karyawan" ? "bg-white dark:bg-neutral-900 text-brand-600 dark:text-brand-400 shadow-sm" : "text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"}`}
        >
          Seragam Karyawan
        </button>
        <button
          onClick={() => setSettingTab("yl")}
          className={`flex-1 py-2.5 text-sm font-bold rounded-lg transition-colors ${settingTab === "yl" ? "bg-white dark:bg-neutral-900 text-brand-600 dark:text-brand-400 shadow-sm" : "text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"}`}
        >
          Seragam YL
        </button>
      </div>

      <div className="bg-white dark:bg-neutral-900 rounded-xl shadow-sm border border-neutral-200 dark:border-neutral-700 overflow-hidden">
        <div className="bg-neutral-50 dark:bg-neutral-800 border-b border-neutral-200 dark:border-neutral-700 p-4 flex items-center justify-between">
          <button
            onClick={() => {
              if (currentMonth === 0) { setCurrentMonth(11); setCurrentYear(y => y - 1); }
              else setCurrentMonth(m => m - 1);
            }}
            className="p-2 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-full"
            aria-label="Bulan sebelumnya"
          >
            <ChevronLeft className="w-5 h-5 text-neutral-600 dark:text-neutral-400" />
          </button>
          <h2 className="font-bold text-lg text-neutral-800 dark:text-neutral-100">
            {MTHS[currentMonth]} {currentYear}
          </h2>
          <button
            onClick={() => {
              if (currentMonth === 11) { setCurrentMonth(0); setCurrentYear(y => y + 1); }
              else setCurrentMonth(m => m + 1);
            }}
            className="p-2 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-full"
            aria-label="Bulan berikutnya"
          >
            <ChevronRight className="w-5 h-5 text-neutral-600 dark:text-neutral-400" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-6">
          <div className="mb-2 bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 rounded-xl p-4 flex gap-3 text-brand-800 dark:text-brand-400">
            <Info className="w-6 h-6 shrink-0" />
            <p className="text-sm">
              <strong>Petunjuk:</strong> Masukkan tanggal (pisahkan koma) untuk jadwal seragam di bulan ini.
              {settingTab === "karyawan"
                ? " Seragam Biasa tidak perlu diisi tanggalnya (otomatis jika tidak ada jadwal)."
                : " Jadwal Seragam YL otomatis tampil di apk BK."}
              {" "}Jadwal hari ini & besok tampil di Dashboard.
            </p>
          </div>

          {opts.map((o, i) => {
            const t = THEMES[i % THEMES.length];
            return (
              <div key={o.id} className={`p-4 rounded-xl border ${t.box}`}>
                <h3 className={`font-bold mb-2 flex items-center gap-2 ${t.title}`}>
                  <div className={`w-4 h-4 rounded-full border ${t.dot}`}></div>
                  {o.name}
                </h3>
                <input
                  type="text"
                  inputMode="numeric"
                  value={rawDates[o.id] ?? datesOf(monthSched, o.id)}
                  onChange={(e) => handleChange(o.id, e.target.value)}
                  onBlur={() => handleBlur(o.id)}
                  className={`w-full bg-white dark:bg-neutral-800 border rounded-lg px-4 py-2.5 text-neutral-800 dark:text-neutral-100 font-medium focus:outline-none focus:ring-2 ${t.input}`}
                  placeholder={PLACEHOLDERS[i % PLACEHOLDERS.length]}
                />
              </div>
            );
          })}
        </div>
        <div className="bg-neutral-50 dark:bg-neutral-800 border-t border-neutral-200 dark:border-neutral-700 p-4 flex justify-end">
          <button
            onClick={save}
            disabled={saving}
            className="bg-brand-600 hover:bg-brand-700 text-white px-8 py-2.5 rounded-xl font-bold flex items-center gap-2 transition-colors disabled:opacity-50 shadow-md shadow-brand-900/20 cursor-pointer"
          >
            <Save className="w-5 h-5" />
            {saving ? "Menyimpan..." : "Simpan Jadwal"}
          </button>
        </div>
      </div>
    </div>
  );
}
