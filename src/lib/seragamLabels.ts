// Label & pembaca jadwal seragam (teks saja, tanpa gambar).
// Dipakai oleh menu Seragam admin (pengaturan jadwal) dan kartu Seragam di Dashboard admin.
export type SeragamKind = "karyawan" | "yl";

export interface SeragamOpt {
  id: string;
  name: string;
  dot: string; // kelas warna titik
}

export const SERAGAM_KARYAWAN: SeragamOpt[] = [
  { id: "karyawan_yellow", name: "Yakult Mangga", dot: "bg-amber-400" },
  { id: "karyawan_blue", name: "Yakult Light", dot: "bg-brand-600" },
  { id: "karyawan_red", name: "CU Merah", dot: "bg-red-600" },
];

export const SERAGAM_YL: SeragamOpt[] = [
  { id: "yellow", name: "Yakult Mangga", dot: "bg-amber-400" },
  { id: "blue", name: "Yakult Light", dot: "bg-brand-600" },
  { id: "red", name: "Yes Everyday", dot: "bg-red-600" },
];

export const SERAGAM_DEFAULT_NAME: Record<SeragamKind, string> = {
  karyawan: "Seragam Biasa",
  yl: "Pakaian Bebas",
};

export const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

export const optsOf = (kind: SeragamKind): SeragamOpt[] => (kind === "yl" ? SERAGAM_YL : SERAGAM_KARYAWAN);

/** Nama seragam untuk 1 tanggal. schedules bentuknya { "YYYY-MM": { [hari]: idSeragam } }. */
export function seragamNameOn(kind: SeragamKind, schedules: any, d: Date): { name: string; set: boolean } {
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const id = schedules?.[ym]?.[d.getDate()];
  const hit = id ? optsOf(kind).find((o) => o.id === id) : null;
  return hit ? { name: hit.name, set: true } : { name: SERAGAM_DEFAULT_NAME[kind], set: false };
}
