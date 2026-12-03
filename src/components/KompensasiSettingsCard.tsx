import React from "react";
import { NumberInput } from "./NumberInput";
import { CompConfig, CompTier, normalizeCompConfig } from "../lib/compensation";

interface KompensasiSettingsCardProps {
  compConfig: any;
  setCompConfig: React.Dispatch<React.SetStateAction<any>>;
  ylList: any[];
  setYlList: React.Dispatch<React.SetStateAction<any[]>>;
  onSave: () => Promise<void>;
  savedMsg?: string | null;
}

const VARIAN: { key: keyof CompConfig["laba"]; warna: string }[] = [
  { key: "OM", warna: "#eab308" },
  { key: "OS", warna: "#ec4899" },
  { key: "YO", warna: "#dc2626" },
  { key: "YT", warna: "#2563eb" },
];

const inputCls =
  "w-full min-w-0 text-center tabular-nums font-semibold text-sm py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 outline-none focus:border-red-600";

export function KompensasiSettingsCard({ compConfig, setCompConfig, ylList, setYlList, onSave, savedMsg }: KompensasiSettingsCardProps) {
  const cfg = normalizeCompConfig(compConfig);
  const aktif = ylList.filter((y) => y.status !== "nonaktif" && y.status !== "Resign");
  const semuaIkut = aktif.every((y) => y.ikutJht !== false);
  const [menyimpan, setMenyimpan] = React.useState(false);

  const ubah = (fn: (c: CompConfig) => void) =>
    setCompConfig((prev: any) => {
      const next = normalizeCompConfig(prev);
      next.tiers = next.tiers.map((t) => ({ ...t }));
      fn(next);
      return next;
    });

  const setTier = (i: number, patch: Partial<CompTier>) => ubah((c) => void Object.assign(c.tiers[i], patch));
  const hapusTier = (i: number) => ubah((c) => void c.tiers.splice(i, 1));
  const tambahTier = () =>
    ubah((c) => {
      const last = c.tiers[c.tiers.length - 1] || { threshold: 0, rate: 0 };
      c.tiers.push({ threshold: last.threshold + 10, rate: last.rate });
    });

  const setIkut = (area: string, ikut: boolean) =>
    setYlList((list) => list.map((y) => (y.area === area ? { ...y, ikutJht: ikut } : y)));

  const pilihSemua = () => {
    setYlList((list) => list.map((y) => ({ ...y, ikutJht: true })));
  };

  const simpan = async () => {
    setMenyimpan(true);
    try {
      await onSave();
    } finally {
      setMenyimpan(false);
    }
  };

  const jumlahIkut = aktif.filter((y) => y.ikutJht !== false).length;

  return (
    <div className="bd-card p-3.5 sm:p-4 space-y-3">
      <div className="border-b border-[var(--line)] pb-3">
        <h3 className="bd-title uppercase">Pengaturan Kompensasi &amp; Laba Harian</h3>
        <p className="bd-sub">
          Satu-satunya tempat mengatur pengali, potongan, dan laba harian. Berlaku untuk Joss dan otomatis diterima BK semua YL.
        </p>
      </div>

      {/* Laba harian */}
      <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-900/50 p-2.5 space-y-2">
        <div className="text-xs font-bold text-sky-900 dark:text-sky-200">Laba Harian (Rp / botol)</div>
        <div className="grid grid-cols-4 gap-2">
          {VARIAN.map(({ key, warna }) => (
            <label key={key} className="text-center text-xs font-bold" style={{ color: warna }}>
              {key}
              <NumberInput
                min={0}
                value={cfg.laba[key]}
                onFocus={(e) => e.target.select()}
                onChange={(n) => ubah((c) => void (c.laba[key] = n))}
                className={inputCls + " mt-1"}
              />
            </label>
          ))}
        </div>
      </div>

      {/* Pengali */}
      <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 p-2.5 space-y-2.5">
        <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">Kompensasi bulanan</div>
        <div className="text-[11px] text-neutral-700 dark:text-neutral-300">
          Pengali dipilih dari rata2 per hari. Kompensasi = Akm × pengali − potongan.
        </div>
        <div className="grid grid-cols-[1fr_1fr_28px] gap-1.5 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
          <span>Rata2 mulai dari</span>
          <span>Pengali (Rp/btl)</span>
          <span />
        </div>
        {cfg.tiers.map((t, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_28px] gap-1.5 items-center">
            {i === 0 ? (
              <div className="text-center text-sm font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg py-1.5">
                0 (di bawah)
              </div>
            ) : (
              <NumberInput min={0} value={t.threshold} onFocus={(e) => e.target.select()} onChange={(n) => setTier(i, { threshold: n })} className={inputCls} />
            )}
            <NumberInput min={0} value={t.rate} onFocus={(e) => e.target.select()} onChange={(n) => setTier(i, { rate: n })} className={inputCls} />
            {i > 0 ? (
              <button
                type="button"
                onClick={() => hapusTier(i)}
                aria-label="Hapus baris"
                className="h-8 rounded-lg bg-white dark:bg-neutral-800 border border-rose-200 dark:border-rose-900 text-rose-700 text-sm font-bold cursor-pointer"
              >
                ×
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={tambahTier}
          className="w-full py-1.5 rounded-lg bg-white dark:bg-neutral-800 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-bold cursor-pointer"
        >
          + Tambah baris
        </button>

        <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200 pt-1">Potongan</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
            Pajak (% dari kompensasi)
            <NumberInput
              allowDecimal
              decimalPlaces={1}
              min={0}
              value={cfg.pphRate}
              onFocus={(e) => e.target.select()}
              onChange={(n) => ubah((c) => void (c.pphRate = n))}
              className={inputCls + " mt-1"}
            />
          </label>
          <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
            JKK/JKM (Rp)
            <NumberInput min={0} value={cfg.jkkJkm} onFocus={(e) => e.target.select()} onChange={(n) => ubah((c) => void (c.jkkJkm = n))} className={inputCls + " mt-1"} />
          </label>
        </div>
        <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
          JHT (Rp)
          <NumberInput min={0} value={cfg.jht} onFocus={(e) => e.target.select()} onChange={(n) => ubah((c) => void (c.jht = n))} className={inputCls + " mt-1"} />
        </label>

        {/* Peserta JHT */}
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-bold text-neutral-800 dark:text-neutral-200">
            Peserta JHT · {jumlahIkut} dari {aktif.length} YL ikut
          </div>
          <button
            type="button"
            onClick={pilihSemua}
            className={
              "w-full rounded-lg border px-2 py-2 text-xs font-bold cursor-pointer " +
              (semuaIkut ? "bg-emerald-700 border-emerald-700 text-white" : "bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100")
            }
          >
            Centang semua YL ikut
          </button>
          <p className="text-[11px] text-neutral-600 dark:text-neutral-400">Hilangkan centang pada YL yang tidak ikut JHT, lalu tekan Simpan Pengaturan Kompensasi.</p>
          {(
            <div className="rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 divide-y divide-neutral-100 dark:divide-neutral-800">
              {aktif.map((y) => (
                <label key={y.area} className="flex items-center gap-2 px-2.5 py-2 text-xs font-semibold text-neutral-800 dark:text-neutral-100 cursor-pointer">
                  <input type="checkbox" checked={y.ikutJht !== false} onChange={(e) => setIkut(y.area, e.target.checked)} />
                  <span className="flex-1 min-w-0 truncate">
                    {y.area} · {y.nama}
                  </span>
                  <span className={y.ikutJht !== false ? "text-emerald-700" : "text-neutral-400"}>{y.ikutJht !== false ? "Ikut" : "Tidak ikut"}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {savedMsg && (
        <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 p-2 rounded-xl border border-emerald-200 dark:border-emerald-800">{savedMsg}</p>
      )}
      <button type="button" onClick={simpan} disabled={menyimpan} className="bd-btn w-full justify-center">
        {menyimpan ? "Menyimpan..." : "💾 Simpan Pengaturan Kompensasi"}
      </button>
    </div>
  );
}
