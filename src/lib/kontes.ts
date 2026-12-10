// Mesin hitung Kontes YL (dipindah dari artefak Menu_Kontes_YL).
// Fungsi murni: tidak membaca server/DOM, jadi dipakai sama persis oleh Joss (admin) dan BK (akun YL).
// Semua aturan (syarat, poin, pengali double, bonus) ada di KontesRule dan bisa diedit admin per kontes.

export type KontesTku = "center" | "ganjil" | "genap";
export type KontesProfil = "lama" | "baruA" | "baruB" | "helper";

export interface KontesPoinRow { a: number; b: number; p: number }
export interface KontesTier { min: number; p: number }
export interface KontesLulusItem {
  k: "avg" | "pb" | "botol" | "cek";
  l: string;
  v?: number;
  on: boolean;
  /** true = wajib (tidak terpenuhi -> BELUM LULUS). Rata-rata (avg) selalu wajib. */
  w?: boolean;
}
export interface KontesExtra { l: string; p: number }

export interface KontesRule {
  /** Apakah kelompok ini punya profil YL baru (Baru A/B). Hanya TKU Center & Dropping biasanya true. */
  baru: boolean;
  helper: boolean;
  mulai: string;   // YYYY-MM-DD
  selesai: string; // YYYY-MM-DD
  /** Hari kunjungan: 0=Min ... 6=Sab */
  hari: number[];
  /** Hari yang memakai kolom "Mulai B" di tabel poin (mis. Senin untuk Center). */
  grpB: number[];
  /** Pembagi rata-rata. Kosong = jumlah hari kalender periode. */
  pembagi: number | "";
  absen: { on: boolean; batas: number; maks: number };
  dblX: number;   // pengali 1
  dblY: number;   // pengali 2
  dbl: string[];  // tanggal pengali 1
  dbl2: string[]; // tanggal pengali 2
  basicBaru: number;
  poin: { lama: KontesPoinRow[]; baru: KontesPoinRow[] };
  pb: { l: string; n: number }[]; // info periode PB (tampilan saja)
  lulus: KontesLulusItem[];
  naik: { t: KontesTier[]; baseBaru: number; lama: boolean; baruA: boolean; baruB: boolean };
  botol: { baruB: boolean; dari: string; sampai: string; t: KontesTier[] };
  extra: KontesExtra[];
  note: string;
}

/** Isian manual per YL (di Pengaturan). Kunci = kode area YL (mis. "01"). */
export interface KontesYlSetting {
  tku: KontesTku;
  prof: KontesProfil;
  /** Basic (syarat lulus) untuk Lama/Helper. Baru memakai basicBaru. */
  basic: number;
  /** Tanggal yang tidak dapat poin harian. */
  skip: Record<string, boolean>;
  /** Syarat manual (indeks item lulus bertipe "cek"). */
  cek: Record<string, boolean>;
  /** Bonus lain yang dicentang (indeks extra, khusus Baru B). */
  ex: Record<string, boolean>;
}

export interface KontesConfig {
  enabled: boolean;
  judul: string;
  rules: Record<KontesTku, KontesRule>;
  yl: Record<string, KontesYlSetting>;
  /** Breakdown (target penjualan harian) kontes per area -> { YYYY-MM-DD: jumlah }. */
  breakdown?: Record<string, Record<string, number>>;
}

/** Data hasil tarik dari server (BD Realisasi + BK) untuk satu YL. */
export interface KontesYlData {
  /** Penjualan per tanggal (YO+OM+OS+YT) dari BD & Realisasi admin. */
  sales: Record<string, number>;
  /** Propaganda baru (pagi+sore) per tanggal. */
  pb: Record<string, number>;
  /** Sampah botol per tanggal. */
  botol: Record<string, number>;
}

export interface KontesHariRow {
  tgl: string;
  /** true bila tanggal ini hari kunjungan YL tersebut. */
  kunjungan: boolean;
  /** true bila hari ini sudah ada transaksi tim (bukan libur/belum terjadi). */
  buka: boolean;
  sales: number | null;
  pb: number;
  botol: number;
  poin: number;
  kali: number; // pengali yang dipakai (1 = tanpa pengali)
  absen: boolean;
  tanpaPoin: boolean;
}

export interface KontesSyaratRow { ok: boolean; teks: string; wajib: boolean }

export type KontesStatus = "LULUS" | "BELUM LULUS" | "GUGUR";

export interface KontesHasil {
  hari: KontesHariRow[];
  totalPenjualan: number;
  pembagi: number;
  rata2: number;
  basic: number;
  absenKali: number;
  totalPb: number;
  totalBotol: number;
  poinHarian: number;
  poinKenaikan: number;
  poinBotol: number;
  poinExtra: number;
  /** Total semua poin bonus (kenaikan + botol + bonus lain). */
  totalBonus: number;
  /** Grand total poin bila lulus (poin harian + total bonus). */
  totalPoin: number;
  /** Total poin yang dihitung (0 bila belum lulus/gugur). */
  poinDiakui: number;
  status: KontesStatus;
  syarat: KontesSyaratRow[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const kontesDow = (s: string) => new Date(s + "T00:00:00Z").getUTCDay();

/** Daftar tanggal a..b (inklusif), maksimal maxHari (bawaan 400 agar periode setahun penuh tidak terpotong). */
export function kontesRentang(a: string, b: string, maxHari = 400): string[] {
  const out: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return out;
  for (let d = new Date(a + "T00:00:00Z"); iso(d) <= b && out.length < maxHari; d.setUTCDate(d.getUTCDate() + 1)) out.push(iso(d));
  return out;
}

/** Poin = baris terakhir yang batasnya sudah tercapai (baris diasumsikan naik). */
export function kontesTier(arr: { p: number; [k: string]: number }[], v: number, key: string): number {
  let p = 0;
  arr.forEach(x => { if (v >= Number(x[key])) p = Number(x.p) || 0; });
  return p;
}

export const kontesPembagi = (r: KontesRule): number =>
  Number(r.pembagi) || kontesRentang(r.mulai, r.selesai).length;

/**
 * Hitung satu YL.
 * @param hariBuka tanggal -> true bila hari itu ada transaksi tim (dipakai untuk menentukan absen dan hari libur).
 */
export function hitungKontes(
  r: KontesRule,
  s: KontesYlSetting,
  d: KontesYlData,
  hariBuka: Record<string, boolean>,
): KontesHasil {
  const pr = s.prof;
  const baru = pr === "baruA" || pr === "baruB";
  const tb = baru ? r.poin.baru : r.poin.lama;
  const X = Number(r.dblX) || 1;
  const Y = Number(r.dblY) || 1;
  const rentang = kontesRentang(r.mulai, r.selesai);

  let totalPenjualan = 0, absenKali = 0, poinHarian = 0;
  const hari: KontesHariRow[] = rentang.map(tgl => {
    const kunjungan = r.hari.includes(kontesDow(tgl));
    const buka = !!hariBuka[tgl];
    const raw = d.sales[tgl];
    const sales = raw === undefined ? null : Number(raw) || 0;
    const pbVal = Number(d.pb?.[tgl]) || 0;
    const botolVal = Number(d.botol?.[tgl]) || 0;
    const v = sales ?? 0;
    const row: KontesHariRow = { tgl, kunjungan, buka, sales, pb: pbVal, botol: botolVal, poin: 0, kali: 1, absen: false, tanpaPoin: false };
    if (!kunjungan) return row;
    totalPenjualan += v;
    row.absen = buka && r.absen.on !== false && v < r.absen.batas;
    // Absen tetap dihitung walau fitur absen mati? Tidak: absenKali hanya dipakai bila absen.on.
    if (buka && v < r.absen.batas) absenKali++;
    if (s.skip?.[tgl]) { row.tanpaPoin = true; return row; }
    if (!buka) return row;
    let p = kontesTier(tb as any, v, r.grpB.includes(kontesDow(tgl)) ? "b" : "a");
    if (p && r.dbl.includes(tgl)) { p *= X; row.kali = X; }
    else if (p && (r.dbl2 || []).includes(tgl)) { p *= Y; row.kali = Y; }
    row.poin = p;
    poinHarian += p;
    return row;
  });
  if (!r.absen.on) absenKali = 0;

  const pembagi = kontesPembagi(r);
  const rata2 = pembagi > 0 ? totalPenjualan / pembagi : 0;
  const basic = baru ? Number(r.basicBaru) || 0 : Number(s.basic) || 0;

  const totalPb = Object.entries(d.pb).reduce((a, [t, v]) => (t >= r.mulai && t <= r.selesai ? a + (Number(v) || 0) : a), 0);
  const totalBotol = Object.entries(d.botol).reduce((a, [t, v]) => (t >= r.botol.dari && t <= r.botol.sampai ? a + (Number(v) || 0) : a), 0);

  let avgOk = true, wajibGagal = false;
  const syarat: KontesSyaratRow[] = [];
  r.lulus.forEach((x, i) => {
    if (!x.on) return;
    let ok: boolean;
    let teks = x.l;
    if (x.k === "avg") {
      ok = rata2 >= basic;
      avgOk = ok;
      teks += ` (${rata2.toFixed(1)} dari ${basic}, pembagi ${pembagi})`;
    } else if (x.k === "pb") {
      ok = totalPb >= (x.v || 0);
      teks += ` (${totalPb} dari ${x.v || 0})`;
    } else if (x.k === "botol") {
      ok = totalBotol >= (x.v || 0);
      teks += ` (${totalBotol} dari ${x.v || 0})`;
    } else {
      ok = !!s.cek?.[String(i)];
    }
    const wajib = x.k === "avg" ? true : !!x.w;
    if (x.k !== "avg") {
      if (wajib && !ok) wajibGagal = true;
      if (!wajib) teks += " (tidak wajib)";
    }
    syarat.push({ ok, teks, wajib });
  });
  const over = !!r.absen.on && absenKali > r.absen.maks;
  if (r.absen.on) syarat.push({ ok: !over, teks: `Absen: ${absenKali} kali di bawah ${r.absen.batas} btl (maks ${r.absen.maks})`, wajib: true });

  const status: KontesStatus = over ? "GUGUR" : (!avgOk || wajibGagal) ? "BELUM LULUS" : "LULUS";

  let poinKenaikan = 0;
  const n = r.naik;
  const pk = pr === "baruA" ? n.baruA : pr === "baruB" ? n.baruB : n.lama;
  if (pk) poinKenaikan = kontesTier(n.t as any, Math.floor(rata2 - (pr === "baruA" ? n.baseBaru : basic)), "min");

  const poinBotol = (pr === "baruB" && !r.botol.baruB) ? 0 : kontesTier(r.botol.t as any, totalBotol, "min");

  let poinExtra = 0;
  if (pr === "baruB") r.extra.forEach((x, i) => { if (s.ex?.[String(i)]) poinExtra += Number(x.p) || 0; });

  const totalBonus = poinKenaikan + poinBotol + poinExtra;
  const totalPoin = poinHarian + totalBonus;
  return {
    hari, totalPenjualan, pembagi, rata2, basic, absenKali, totalPb, totalBotol,
    poinHarian, poinKenaikan, poinBotol, poinExtra, totalBonus, totalPoin,
    poinDiakui: status === "LULUS" ? totalPoin : 0,
    status, syarat,
  };
}

// ---------------------------------------------------------------------------
// Aturan bawaan: Kontes Lebaran 2027 (sesuai ATURAN_KONTES_LEBARAN_2027.xlsx).
// Admin bisa mengubah semuanya di Pengaturan Kontes.
// ---------------------------------------------------------------------------
const rw = (a: number[], b: number[], p: number[]): KontesPoinRow[] => a.map((x, i) => ({ a: x, b: b[i], p: p[i] }));
const PT = [0, 20, 25, 30, 35];
const PD = [0, 40, 50, 60, 70];
const DBL: Record<KontesTku, string[]> = {
  center: ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"],
  ganjil: ["2027-01-04", "2027-01-06", "2027-01-08", "2027-01-11", "2027-01-13", "2027-01-15", "2027-01-18", "2027-01-20", "2027-01-25", "2027-02-01"],
  genap: ["2027-01-05", "2027-01-07", "2027-01-09", "2027-01-12", "2027-01-14", "2027-01-16", "2027-01-19", "2027-01-21", "2027-01-26", "2027-02-02"],
};

export function kontesRuleBawaan(k: KontesTku): KontesRule {
  const c = k === "center", g = k === "ganjil";
  return {
    baru: true,
    helper: true,
    mulai: k === "genap" ? "2027-01-05" : "2027-01-04",
    selesai: g ? "2027-02-05" : "2027-02-06",
    hari: c ? [1, 2, 3, 4, 5, 6] : g ? [1, 3, 5] : [2, 4, 6],
    grpB: c ? [1] : g ? [1] : [2],
    pembagi: "",
    absen: { on: true, batas: c ? 200 : 400, maks: c ? 2 : 1 },
    dblX: 2,
    dblY: 1.5,
    dbl: DBL[k].slice(),
    dbl2: [],
    basicBaru: 250,
    poin: {
      lama: c ? rw([0, 300, 330, 370, 415], [0, 450, 475, 550, 625], PT) : rw([0, 550, 600, 700, 800], [0, 850, 930, 1000, 1080], PD),
      baru: c ? rw([0, 300, 330, 370, 415], [0, 450, 475, 550, 625], PT) : rw([0, 550, 600, 700, 790], [0, 850, 900, 1000, 1090], PD),
    },
    pb: ["04 - 09 Jan", "11 - 16 Jan", "18 - 23 Jan", "25 - 30 Jan", "01 - 06 Feb"].map(l => ({ l, n: 12 })),
    lulus: [
      { k: "avg", l: "Rata-rata penjualan harian sama atau lebih dari syarat lulus (basic)", on: true },
      { k: "pb", l: "Propaganda baru minimal", v: 60, on: true, w: false },
      { k: "botol", l: "Penarikan botol APK minimal (Januari)", v: 600, on: true, w: false },
      { k: "cek", l: "PDM 4 varian setiap PDM", on: true, w: false },
      { k: "cek", l: "Pakai nampan setiap hari", on: true, w: false },
      { k: "cek", l: "Pakai tas penarikan botol setiap hari", on: true, w: false },
      { k: "cek", l: "Lulus percakapan dan 6 pertanyaan probiotik", on: true, w: false },
    ],
    naik: { t: [{ min: 0, p: 0 }, { min: 11, p: 250 }, { min: 16, p: 300 }], baseBaru: 280, lama: true, baruA: true, baruB: false },
    botol: { baruB: false, dari: "2027-01-01", sampai: "2027-01-31", t: [{ min: 0, p: 0 }, { min: 1000, p: 100 }, { min: 1500, p: 150 }] },
    extra: [
      { l: "Lulus Top 10-I, Top 10-II, 10 Pertanyaan Tambahan", p: 50 },
      { l: "Lulus Q&A YT, OM, OS dan percakapan 6 pertanyaan", p: 50 },
    ],
    note: "Helper masuk sejak 1 Okt 2026 dan sampai akhir kontes: basic 250.\nHelper masuk di tengah kontes menggantikan YL lama: basic mengikuti YL lama.\nHelper berhenti lalu dilanjutkan YL lama: basic YL lama mengikuti basic helper.\nPoin hadiah helper dan YL dibagi proporsional sesuai poin masing-masing.",
  };
}

export function kontesConfigBawaan(): KontesConfig {
  return {
    enabled: true,
    judul: "Kontes YL Lebaran 2027",
    rules: { center: kontesRuleBawaan("center"), ganjil: kontesRuleBawaan("ganjil"), genap: kontesRuleBawaan("genap") },
    yl: {},
  };
}

export const kontesYlBawaan = (): KontesYlSetting => ({ tku: "center", prof: "lama", basic: 0, skip: {}, cek: {}, ex: {} });

/** Gabungkan config dari server dengan bawaan, supaya field baru tidak undefined. */
export function kontesNormalisasi(raw: any): KontesConfig {
  const base = kontesConfigBawaan();
  if (!raw || typeof raw !== "object") return base;
  const out: KontesConfig = {
    enabled: raw.enabled !== false,
    judul: typeof raw.judul === "string" && raw.judul ? raw.judul : base.judul,
    rules: { ...base.rules },
    yl: {},
  };
  (["center", "ganjil", "genap"] as KontesTku[]).forEach(k => {
    const r = raw.rules?.[k];
    if (r && typeof r === "object") out.rules[k] = { ...base.rules[k], ...r, absen: { ...base.rules[k].absen, ...(r.absen || {}) } };
  });
  if (raw.yl && typeof raw.yl === "object") {
    Object.keys(raw.yl).forEach(a => { out.yl[a] = { ...kontesYlBawaan(), ...raw.yl[a] }; });
  }
  if (raw.breakdown && typeof raw.breakdown === "object") {
    const bd: Record<string, Record<string, number>> = {};
    Object.keys(raw.breakdown).forEach((a) => {
      const src = raw.breakdown[a];
      if (!src || typeof src !== "object") return;
      const clean: Record<string, number> = {};
      Object.entries(src).forEach(([t, v]) => {
        const n = Number(v);
        if (/^\d{4}-\d{2}-\d{2}$/.test(t) && Number.isFinite(n) && n > 0) clean[t] = n;
      });
      if (Object.keys(clean).length) bd[a] = clean;
    });
    if (Object.keys(bd).length) out.breakdown = bd;
  }
  return out;
}
