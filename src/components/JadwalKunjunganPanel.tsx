import React, { useCallback, useEffect, useMemo, useState } from "react";
import { getStoredManagerPin } from "../lib/storage";

interface JadwalKunjunganPanelProps {
  managerPin?: string;
  /** Bulan awal kalender, format YYYY-MM (biasanya bulan aktif Joss). */
  bulan?: string;
  /** Dipanggil setelah jadwal berhasil disimpan agar grid Breakdown admin ikut segar. */
  onSaved?: () => void;
}

type Mode = "ganjil" | "genap" | "center" | "manual";
type Span = "sore_pagi" | "pagi_sore";
interface Cfg {
  mode: Mode;
  span: Span;
  days?: number[] | null;
}
interface Jadwal {
  rev: number;
  cfg: Cfg;
  skip: Record<string, boolean>;
  add: Record<string, boolean>;
  oleh?: string;
  updated_ms?: number | null;
  dariBk?: boolean;
}
interface YlItem {
  yl_id: string;
  nama?: string;
  area?: string;
  aktif?: boolean;
}

const BLN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const PRESET_DAYS: Record<string, number[]> = { center: [1, 2, 3, 4, 5, 6], ganjil: [1, 3, 5], genap: [2, 4, 6] };
const SEMUA = "__semua__";
const DEFAULT_CFG: Cfg = { mode: "ganjil", span: "sore_pagi" };

// Logika yang sama dengan Buku Kunjung (src/bk/App.jsx) supaya hasil kalender identik.
const effDays = (cfg: Cfg): number[] => (Array.isArray(cfg.days) ? cfg.days : PRESET_DAYS[cfg.mode] || []);
const dowOf = (d: string) => new Date(d + "T00:00:00").getDay();
const isDropDow = (cfg: Cfg, dow: number) => (cfg.mode === "manual" ? false : effDays(cfg).includes(dow));
const isSchedDate = (cfg: Cfg, skip: Record<string, boolean>, add: Record<string, boolean>, d: string) => {
  if (add[d]) return true;
  if (skip[d]) return false;
  if (cfg.mode === "manual") return false;
  return isDropDow(cfg, dowOf(d));
};

const pad = (n: number) => String(n).padStart(2, "0");
const geser = (ym: string, delta: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1);
};
const bulanIni = () => {
  const d = new Date();
  return d.getFullYear() + "-" + pad(d.getMonth() + 1);
};
const sama = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function JadwalKunjunganPanel({ managerPin, bulan, onSaved }: JadwalKunjunganPanelProps) {
  const [yls, setYls] = useState<YlItem[]>([]);
  const [ylId, setYlId] = useState("");
  const [loadingYl, setLoadingYl] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const [cfg, setCfg] = useState<Cfg>({ ...DEFAULT_CFG });
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [add, setAdd] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState<Jadwal | null>(null);
  const [ym, setYm] = useState(/^\d{4}-\d{2}$/.test(bulan || "") ? (bulan as string) : bulanIni());

  const headers = useCallback(
    () => ({ "x-joss-role": "manager", "x-joss-pin": (managerPin || getStoredManagerPin() || "").trim() }),
    [managerPin]
  );

  // Daftar YL aktif
  useEffect(() => {
    let batal = false;
    (async () => {
      try {
        const res = await fetch("/api/bk-admin/yl?aktif=true", { headers: headers() });
        const j = await res.json().catch(() => null);
        if (batal) return;
        if (!res.ok || !j?.ok) {
          setErr(j?.error || "Gagal memuat daftar YL.");
          return;
        }
        const list: YlItem[] = Array.isArray(j.items) ? j.items : [];
        setYls(list);
        setYlId((cur) => cur || list[0]?.yl_id || "");
      } catch {
        if (!batal) setErr("Tidak bisa menghubungi server.");
      } finally {
        if (!batal) setLoadingYl(false);
      }
    })();
    return () => {
      batal = true;
    };
  }, [headers]);

  const terapkan = (j: Jadwal) => {
    setSaved(j);
    setCfg({ mode: j.cfg?.mode || "ganjil", span: j.cfg?.span || "sore_pagi", days: Array.isArray(j.cfg?.days) ? j.cfg.days : null });
    setSkip({ ...(j.skip || {}) });
    setAdd({ ...(j.add || {}) });
  };

  // Jadwal YL terpilih
  const sumberId = ylId === SEMUA ? yls[0]?.yl_id || "" : ylId;
  useEffect(() => {
    if (!sumberId) return;
    let batal = false;
    setLoading(true);
    setErr("");
    setInfo("");
    (async () => {
      try {
        const res = await fetch(`/api/bk-admin/yl/${encodeURIComponent(sumberId)}/jadwal`, { headers: headers() });
        const j = await res.json().catch(() => null);
        if (batal) return;
        if (!res.ok || !j?.ok) {
          setErr(j?.error || "Gagal memuat jadwal kunjungan.");
          return;
        }
        terapkan(j.jadwal);
      } catch {
        if (!batal) setErr("Tidak bisa menghubungi server.");
      } finally {
        if (!batal) setLoading(false);
      }
    })();
    return () => {
      batal = true;
    };
  }, [sumberId, headers]);

  const [y, m] = ym.split("-").map(Number);
  const dim = new Date(y, m, 0).getDate();
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const bulanKey = (d: number) => ym + "-" + pad(d);

  const jumlahKunjungan = useMemo(
    () => Array.from({ length: dim }, (_, i) => bulanKey(i + 1)).filter((d) => isSchedDate(cfg, skip, add, d)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg, skip, add, ym, dim]
  );
  const diubahBulanIni = useMemo(
    () => Object.keys(skip).filter((k) => k.startsWith(ym + "-")).length + Object.keys(add).filter((k) => k.startsWith(ym + "-")).length,
    [skip, add, ym]
  );

  const kotor = useMemo(() => {
    const cur = { cfg: { mode: cfg.mode, span: cfg.span, days: Array.isArray(cfg.days) ? cfg.days : null }, skip, add };
    if (ylId === SEMUA) return true;
    if (!saved) return false;
    const old = {
      cfg: { mode: saved.cfg.mode, span: saved.cfg.span, days: Array.isArray(saved.cfg.days) ? saved.cfg.days : null },
      skip: saved.skip || {},
      add: saved.add || {},
    };
    return !sama(cur, old) || !!saved.dariBk;
  }, [cfg, skip, add, saved, ylId]);

  const pilihPola = (mode: Mode) => setCfg((c) => ({ ...c, mode, days: null }));
  const pilihSpan = (span: Span) => setCfg((c) => ({ ...c, span }));

  const togTanggal = (d: string) => {
    const base = isDropDow(cfg, dowOf(d));
    const want = !isSchedDate(cfg, skip, add, d);
    const s = { ...skip };
    const a = { ...add };
    delete s[d];
    delete a[d];
    if (want !== base) {
      if (want) a[d] = true;
      else s[d] = true;
    }
    setSkip(s);
    setAdd(a);
  };

  const kembalikanBulan = () => {
    const buang = (o: Record<string, boolean>) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith(ym + "-")));
    setSkip(buang(skip));
    setAdd(buang(add));
  };

  const simpanSatu = async (id: string) => {
    const res = await fetch(`/api/bk-admin/yl/${encodeURIComponent(id)}/jadwal`, {
      method: "PUT",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({
        cfg: { mode: cfg.mode, span: cfg.span, days: Array.isArray(cfg.days) ? cfg.days : null },
        skip,
        add,
        oleh: "manager",
      }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || "Gagal menyimpan jadwal kunjungan.");
    return j.jadwal as Jadwal;
  };

  const simpan = async () => {
    if (!ylId) return;
    const semua = ylId === SEMUA;
    if (semua && !window.confirm(`Jadwal ini akan menimpa jadwal semua ${yls.length} YL aktif. Lanjutkan?`)) return;
    setSaving(true);
    setErr("");
    setInfo("");
    try {
      if (!semua) {
        terapkan(await simpanSatu(ylId));
        setInfo("Jadwal disimpan. HP YL menerimanya otomatis saat online.");
        onSaved?.();
        return;
      }
      const gagal: string[] = [];
      let terakhir: Jadwal | null = null;
      for (const x of yls) {
        try {
          terakhir = await simpanSatu(x.yl_id);
        } catch {
          gagal.push(x.nama || x.yl_id);
        }
      }
      if (terakhir) terapkan(terakhir);
      if (gagal.length) setErr("Gagal disimpan untuk: " + gagal.join(", "));
      else setInfo(`Jadwal disimpan untuk ${yls.length} YL. HP YL menerimanya otomatis saat online.`);
      onSaved?.();
    } catch (e: any) {
      setErr(e?.message || "Tidak bisa menghubungi server.");
    } finally {
      setSaving(false);
    }
  };

  const edays = effDays(cfg);
  const ket =
    "Hari kunjungan: " +
    ([1, 2, 3, 4, 5, 6, 0].filter((x) => edays.includes(x)).map((x) => HARI[x]).join(", ") || "belum dipilih") +
    ". " +
    (cfg.span === "pagi_sore"
      ? "Periode dihitung dari Pagi sehari setelah kunjungan sebelumnya sampai Sore di hari kunjungan."
      : "Periode dihitung dari Sore di hari kunjungan sebelumnya sampai Pagi di hari kunjungan.");

  const kartu = "rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3";

  return (
    <div className="space-y-4">
      <div className={kartu}>
        <div>
          <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">Jadwal Kunjungan YL</h2>
          <p className="text-xs text-neutral-500 leading-relaxed">
            Admin mengatur pola hari dan tanggal kunjungan tiap YL di sini. Buku Kunjung (BK) di HP hanya membaca jadwal ini
            dan memakainya untuk tabel BD &amp; Real, RRK, dan rute.
          </p>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Pilih YL</span>
          <select
            value={ylId}
            onChange={(e) => setYlId(e.target.value)}
            disabled={loadingYl || saving}
            className="w-full h-10 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100"
          >
            {!yls.length && <option value="">{loadingYl ? "Memuat…" : "Belum ada YL aktif"}</option>}
            {yls.length > 1 && <option value={SEMUA}>Semua YL ({yls.length})</option>}
            {yls.map((x) => (
              <option key={x.yl_id} value={x.yl_id}>
                {(x.area ? x.area + " · " : "") + (x.nama || x.yl_id)}
              </option>
            ))}
          </select>
        </label>

        {ylId === SEMUA && (
          <div className="text-xs rounded-lg border border-sky-200 bg-sky-50 text-sky-900 px-3 py-2">
            Mode semua YL: pengaturan di bawah (diambil dari {yls[0]?.nama || "YL pertama"}) akan disimpan ke seluruh YL aktif.
          </div>
        )}
        {err && <div className="text-xs rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2">{err}</div>}
        {info && <div className="text-xs rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 px-3 py-2">{info}</div>}
        {saved?.dariBk && !loading && (
          <div className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">
            Jadwal YL ini belum pernah disimpan di Joss. Tampilan di bawah diambil dari pengaturan lama di BK. Tekan Simpan untuk
            menjadikannya jadwal resmi.
          </div>
        )}
        {saved && !saved.dariBk && saved.updated_ms ? (
          <p className="text-[11px] text-neutral-500">
            Tersimpan revisi #{saved.rev}
            {saved.updated_ms ? " · " + new Date(saved.updated_ms).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }) : ""}
          </p>
        ) : null}
      </div>

      {ylId && (
        <div className={kartu + (loading ? " opacity-60 pointer-events-none" : "")}>
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-200">1. Pilih pola</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ["ganjil", "DP Ganjil", "Sen · Rab · Jum"],
                  ["genap", "DP Genap", "Sel · Kam · Sab"],
                  ["center", "Center", "Tiap hari Sen–Sab"],
                ] as [Mode, string, string][]
              ).map(([k, t, sub]) => {
                const on = cfg.mode === k && !Array.isArray(cfg.days);
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => pilihPola(k)}
                    className={
                      "rounded-xl border px-2 py-2 text-center active:scale-[0.98] transition-colors " +
                      (on ? "bg-red-700 border-red-700 text-white" : "bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100")
                    }
                  >
                    <div className="text-xs font-bold leading-tight">{t}</div>
                    <div className={"text-[10px] mt-0.5 " + (on ? "text-red-100" : "text-neutral-500")}>{sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-200">2. Pilih urutan sesi</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ["sore_pagi", "Sore → Pagi", "Mulai dari Sore, selesai di Pagi"],
                  ["pagi_sore", "Pagi → Sore", "Mulai dari Pagi, selesai di Sore"],
                ] as [Span, string, string][]
              ).map(([k, t, sub]) => {
                const on = cfg.span === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => pilihSpan(k)}
                    className={
                      "rounded-xl border px-2.5 py-2 text-left active:scale-[0.98] transition-colors " +
                      (on ? "bg-neutral-900 border-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900" : "bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100")
                    }
                  >
                    <div className="text-xs font-bold leading-tight">{t}</div>
                    <div className="text-[10px] mt-0.5 opacity-70">{sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-2 text-[11px] text-sky-950 leading-relaxed">{ket}</div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => setYm(geser(ym, -1))} aria-label="Bulan sebelumnya" className="h-8 w-8 rounded-lg border border-neutral-300 dark:border-neutral-700 text-sm font-bold">
                ‹
              </button>
              <div className="text-center">
                <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-200">
                  3. Centang tanggal kunjungan · {BLN[m - 1]} {y}
                </div>
                <div className="text-[11px] font-bold text-red-700">{jumlahKunjungan} hari kunjungan</div>
              </div>
              <button type="button" onClick={() => setYm(geser(ym, 1))} aria-label="Bulan berikutnya" className="h-8 w-8 rounded-lg border border-neutral-300 dark:border-neutral-700 text-sm font-bold">
                ›
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((h) => (
                <div key={h} className={"text-[10px] font-bold " + (h === "Min" ? "text-red-600" : "text-neutral-500")}>
                  {h}
                </div>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <div key={"b" + i} />
              ))}
              {Array.from({ length: dim }, (_, i) => {
                const d = bulanKey(i + 1);
                const on = isSchedDate(cfg, skip, add, d);
                const custom = !!(skip[d] || add[d]);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => togTanggal(d)}
                    aria-label={"Tanggal " + d + (on ? " kunjungan" : " libur")}
                    className={
                      "h-10 rounded-lg border text-xs font-bold tabular-nums active:scale-95 transition-colors " +
                      (on ? "bg-red-700 border-red-700 text-white" : "bg-white dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200") +
                      (custom ? " ring-2 ring-amber-400" : "")
                    }
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-neutral-500">
              <span><b className="text-red-700">✓</b> kunjungan</span>
              <span><b className="text-neutral-400">□</b> libur</span>
              <span><b className="text-amber-500">◻</b> diubah manual</span>
            </div>
          </div>

          {diubahBulanIni > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-950">
              <span>
                Ada <b>{diubahBulanIni}</b> tanggal yang diubah manual bulan ini.
              </span>
              <button type="button" onClick={kembalikanBulan} className="font-bold underline text-amber-900 shrink-0">
                Kembalikan ke pola
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void simpan()}
              disabled={saving || loading || !kotor}
              className="flex-1 h-11 rounded-xl bg-red-700 hover:bg-red-800 text-white text-sm font-bold disabled:opacity-40"
            >
              {saving ? "Menyimpan…" : kotor ? `Simpan jadwal ${ylId === SEMUA ? "semua YL" : yls.find((x) => x.yl_id === ylId)?.nama || ylId}` : "Tidak ada perubahan"}
            </button>
            {saved && kotor && (
              <button
                type="button"
                onClick={() => terapkan(saved)}
                disabled={saving}
                className="h-11 px-3 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
              >
                Batal
              </button>
            )}
          </div>
          <p className="text-[11px] text-neutral-500 leading-relaxed">
            Bila periode BD &amp; Real lama di HP YL dibuat manual (ikon pensil versi sebelumnya), periode itu tidak ikut berubah.
            Admin bisa mengembalikannya lewat Buku Kunjung YL &gt; Pengaturan.
          </p>
        </div>
      )}
    </div>
  );
}

export default JadwalKunjunganPanel;
