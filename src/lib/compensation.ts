// Sumber tunggal aturan kompensasi (pengali, potongan, laba harian).
// Dipakai Joss (UI + hitungan), server.ts, dan dikirim ke BK lewat data master.

export interface CompTier {
  threshold: number;
  rate: number;
}

export interface CompLaba {
  OM: number;
  OS: number;
  YO: number;
  YT: number;
}

/** Harga setoran YL ke Yakult (Rp / botol) per varian. */
export interface SetoranHarga {
  YO: number;
  OM: number;
  OS: number;
  YT: number;
}

/** Satu periode harga setoran: berlaku mulai tanggal `mulai` (YYYY-MM-DD) sampai ada periode berikutnya. */
export interface SetoranPeriode {
  mulai: string;
  harga: SetoranHarga;
}

export interface CompConfig {
  tiers: CompTier[];
  pphRate: number;
  jkkJkm: number;
  jht: number;
  laba: CompLaba;
  /** Riwayat harga setoran (urut tanggal mulai). Tanggal sebelum perubahan tetap memakai harga lama. */
  setoran: SetoranPeriode[];
}

export const DEFAULT_COMP_TIERS: CompTier[] = [
  { threshold: 0, rate: 338 },
  { threshold: 200, rate: 374 },
  { threshold: 250, rate: 409 },
  { threshold: 280, rate: 417 },
  { threshold: 300, rate: 424 },
  { threshold: 330, rate: 428 },
  { threshold: 350, rate: 432 },
];

export const DEFAULT_COMP_LABA: CompLaba = { OM: 70, OS: 70, YO: 60, YT: 260 };

export const DEFAULT_SETORAN_HARGA: SetoranHarga = { YO: 2040, OM: 2130, OS: 2130, YT: 2460 };

export const DEFAULT_SETORAN: SetoranPeriode[] = [{ mulai: "2000-01-01", harga: { ...DEFAULT_SETORAN_HARGA } }];

export const DEFAULT_COMP_CONFIG: CompConfig = {
  tiers: DEFAULT_COMP_TIERS,
  pphRate: 2.5,
  jkkJkm: 18800,
  jht: 24000,
  laba: DEFAULT_COMP_LABA,
  setoran: DEFAULT_SETORAN,
};

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === "string" ? parseFloat(v.replace(",", ".")) : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Lengkapi konfigurasi dari server/penyimpanan lama dengan nilai bawaan, dan rapikan urutan tarif. */
export function normalizeCompConfig(raw: any): CompConfig {
  const src = raw && typeof raw === "object" ? raw : {};
  const tiers = (Array.isArray(src.tiers) ? src.tiers : [])
    .map((t: any) => ({ threshold: num(t?.threshold, NaN), rate: num(t?.rate, NaN) }))
    .filter((t: CompTier) => Number.isFinite(t.threshold) && Number.isFinite(t.rate))
    .sort((a: CompTier, b: CompTier) => a.threshold - b.threshold);
  if (!tiers.length || tiers[0].threshold !== 0) {
    tiers.unshift({ threshold: 0, rate: tiers[0]?.rate ?? DEFAULT_COMP_TIERS[0].rate });
  }
  const laba = src.laba && typeof src.laba === "object" ? src.laba : {};
  const setoran: SetoranPeriode[] = (Array.isArray(src.setoran) ? src.setoran : [])
    .filter((p: any) => p && typeof p.mulai === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.mulai))
    .map((p: any) => {
      const h = p.harga && typeof p.harga === "object" ? p.harga : {};
      return {
        mulai: p.mulai as string,
        harga: {
          YO: num(h.YO, DEFAULT_SETORAN_HARGA.YO),
          OM: num(h.OM, DEFAULT_SETORAN_HARGA.OM),
          OS: num(h.OS, DEFAULT_SETORAN_HARGA.OS),
          YT: num(h.YT, DEFAULT_SETORAN_HARGA.YT),
        },
      };
    })
    .sort((a: SetoranPeriode, b: SetoranPeriode) => a.mulai.localeCompare(b.mulai));
  return {
    tiers,
    pphRate: num(src.pphRate, DEFAULT_COMP_CONFIG.pphRate),
    jkkJkm: num(src.jkkJkm, DEFAULT_COMP_CONFIG.jkkJkm),
    jht: num(src.jht, DEFAULT_COMP_CONFIG.jht),
    laba: {
      OM: num(laba.OM, DEFAULT_COMP_LABA.OM),
      OS: num(laba.OS, DEFAULT_COMP_LABA.OS),
      YO: num(laba.YO, DEFAULT_COMP_LABA.YO),
      YT: num(laba.YT, DEFAULT_COMP_LABA.YT),
    },
    setoran: setoran.length ? setoran : DEFAULT_SETORAN.map((p) => ({ mulai: p.mulai, harga: { ...p.harga } })),
  };
}

/** Harga setoran yang berlaku pada tanggal (YYYY-MM-DD). Sebelum periode pertama dipakai periode pertama. */
export function hargaSetoranPada(cfgRaw: any, tanggal: string): SetoranHarga {
  const list = normalizeCompConfig(cfgRaw).setoran;
  let pilih = list[0];
  for (const p of list) {
    if (p.mulai <= tanggal) pilih = p;
  }
  return pilih.harga;
}

/** Total setoran (Rp) dari jumlah botol terjual per varian pada tanggal tertentu. */
export function hitungSetoran(
  v: { yo?: number; om?: number; os?: number; yt?: number },
  cfgRaw: any,
  tanggal: string
): number {
  const h = hargaSetoranPada(cfgRaw, tanggal);
  return (v.yo || 0) * h.YO + (v.om || 0) * h.OM + (v.os || 0) * h.OS + (v.yt || 0) * h.YT;
}

/** Pengali (Rp/botol) untuk rata-rata penjualan per hari. */
export function pickCompRate(tiers: CompTier[], avg: number): number {
  let rate = tiers[0]?.rate ?? DEFAULT_COMP_TIERS[0].rate;
  let best = -Infinity;
  for (const t of tiers) {
    if (avg >= t.threshold && t.threshold >= best) {
      best = t.threshold;
      rate = t.rate;
    }
  }
  return rate;
}

/** Kompensasi bulanan: kotor, potongan, bersih. YL yang tidak ikut JHT tidak dipotong JHT. */
export function calcCompensation(
  total: number,
  avg: number,
  cfgRaw: any,
  ikutJht = true
): { rate: number; kotor: number; pph: number; jkk: number; jht: number; bersih: number } {
  const cfg = normalizeCompConfig(cfgRaw);
  const rate = pickCompRate(cfg.tiers, avg);
  const kotor = Math.floor(total * rate);
  const pph = Math.floor(kotor * (cfg.pphRate / 100));
  const jkk = cfg.jkkJkm;
  const jht = ikutJht ? cfg.jht : 0;
  return { rate, kotor, pph, jkk, jht, bersih: Math.max(0, kotor - pph - jkk - jht) };
}

/** Laba harian dari jumlah botol per varian. */
export function calcLabaHarian(v: { yo?: number; om?: number; os?: number; yt?: number }, cfgRaw: any): number {
  const l = normalizeCompConfig(cfgRaw).laba;
  return (v.yo || 0) * l.YO + (v.om || 0) * l.OM + (v.os || 0) * l.OS + (v.yt || 0) * l.YT;
}
