import React from "react";
import { NumberInput } from "./NumberInput";
import { SetoranHarga, SetoranPeriode, hargaSetoranPada, normalizeCompConfig } from "../lib/compensation";

interface SetoranHargaCardProps {
  compConfig: any;
  setCompConfig: React.Dispatch<React.SetStateAction<any>>;
  onSave: () => Promise<void>;
}

const VARIAN: { key: keyof SetoranHarga; warna: string }[] = [
  { key: "YO", warna: "#dc2626" },
  { key: "OM", warna: "#eab308" },
  { key: "OS", warna: "#ec4899" },
  { key: "YT", warna: "#2563eb" },
];

const inputCls =
  "w-full min-w-0 text-center tabular-nums font-semibold text-sm py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 outline-none focus:border-red-600";

const hariIni = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const fmtTgl = (iso: string): string => {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

const rp = (n: number) => "Rp " + n.toLocaleString("id-ID");

export function SetoranHargaCard({ compConfig, setCompConfig, onSave }: SetoranHargaCardProps) {
  const cfg = normalizeCompConfig(compConfig);
  const [menyimpan, setMenyimpan] = React.useState(false);
  const [pesan, setPesan] = React.useState("");

  const aktif = hargaSetoranPada(cfg, hariIni());

  const ubah = (fn: (list: SetoranPeriode[]) => void) =>
    setCompConfig((prev: any) => {
      const next = normalizeCompConfig(prev);
      const list = next.setoran.map((p) => ({ mulai: p.mulai, harga: { ...p.harga } }));
      fn(list);
      return { ...next, setoran: list };
    });

  const setTanggal = (i: number, mulai: string) => ubah((l) => void (l[i].mulai = mulai));
  const setHarga = (i: number, key: keyof SetoranHarga, n: number) => ubah((l) => void (l[i].harga[key] = n));
  const hapus = (i: number) => ubah((l) => void l.splice(i, 1));
  const tambah = () =>
    ubah((l) => {
      const terakhir = l[l.length - 1];
      l.push({ mulai: hariIni(), harga: { ...terakhir.harga } });
    });

  const simpan = async () => {
    // Satu tanggal tidak boleh dipakai dua kali, dan tanggal harus terisi.
    const tgl = cfg.setoran.map((p) => p.mulai);
    if (tgl.some((t) => !/^\d{4}-\d{2}-\d{2}$/.test(t))) {
      setPesan("Tanggal mulai berlaku belum lengkap.");
      return;
    }
    if (new Set(tgl).size !== tgl.length) {
      setPesan("Ada dua baris dengan tanggal mulai yang sama. Ubah salah satunya.");
      return;
    }
    setMenyimpan(true);
    setPesan("");
    try {
      await onSave();
      setPesan("Harga setoran tersimpan.");
      setTimeout(() => setPesan(""), 3000);
    } catch {
      setPesan("Gagal menyimpan. Coba lagi.");
    } finally {
      setMenyimpan(false);
    }
  };

  return (
    <div className="bd-card p-3.5 sm:p-4 space-y-3">
      <div className="border-b border-[var(--line)] pb-3">
        <h3 className="bd-title uppercase">Harga Setoran Yakult</h3>
        <p className="bd-sub">
          Harga setoran per botol. Kalau harga naik/turun, tambah baris baru dengan tanggal mulai berlaku. Tanggal sebelumnya tetap
          memakai harga lama, jadi arsip dan LHPP lama tidak berubah.
        </p>
      </div>

      <div className="rounded-xl bg-violet-50/70 dark:bg-violet-950/20 border border-violet-200 dark:border-violet-900/50 p-2.5 space-y-1">
        <div className="text-xs font-bold text-violet-900 dark:text-violet-200">Harga berlaku hari ini</div>
        <div className="grid grid-cols-4 gap-2 text-center">
          {VARIAN.map(({ key, warna }) => (
            <div key={key} className="text-xs font-bold" style={{ color: warna }}>
              {key}
              <div className="tabular-nums text-sm text-neutral-900 dark:text-neutral-100">{rp(aktif[key])}</div>
            </div>
          ))}
        </div>
      </div>

      {cfg.setoran.map((p, i) => {
        const pertama = i === 0;
        return (
          <div
            key={i}
            className="rounded-xl border border-neutral-200 dark:border-neutral-700 p-2.5 space-y-2 bg-white/60 dark:bg-neutral-900/40"
          >
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-2">
                Berlaku mulai
                <input
                  type="date"
                  value={p.mulai}
                  disabled={pertama && p.mulai === "2000-01-01"}
                  onChange={(e) => setTanggal(i, e.target.value)}
                  className="text-xs font-semibold rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 px-2 py-1 disabled:opacity-60"
                />
              </label>
              {pertama && p.mulai === "2000-01-01" ? (
                <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">harga awal</span>
              ) : (
                <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">sejak {fmtTgl(p.mulai)}</span>
              )}
              {cfg.setoran.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Hapus baris harga mulai ${fmtTgl(p.mulai)}?`)) hapus(i);
                  }}
                  aria-label="Hapus baris harga"
                  className="h-7 w-7 shrink-0 rounded-lg bg-white dark:bg-neutral-800 border border-rose-200 dark:border-rose-900 text-rose-700 text-sm font-bold cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {VARIAN.map(({ key, warna }) => (
                <label key={key} className="text-center text-xs font-bold" style={{ color: warna }}>
                  {key}
                  <NumberInput
                    min={0}
                    value={p.harga[key]}
                    onFocus={(e) => e.target.select()}
                    onChange={(n) => setHarga(i, key, n)}
                    className={inputCls + " mt-1"}
                  />
                </label>
              ))}
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={tambah}
        className="w-full py-1.5 rounded-lg bg-white dark:bg-neutral-800 border border-violet-300 dark:border-violet-800 text-violet-800 dark:text-violet-300 text-xs font-bold cursor-pointer"
      >
        + Tambah perubahan harga
      </button>

      <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
        Kalau harga setoran berubah, cek juga Laba Harian (Rp / botol) di kartu Pengaturan Kompensasi di bawah, karena laba YL ikut berubah.
      </p>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={simpan}
          disabled={menyimpan}
          className="px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {menyimpan ? "Menyimpan..." : "Simpan Harga Setoran"}
        </button>
        {pesan && <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">{pesan}</span>}
      </div>
    </div>
  );
}
