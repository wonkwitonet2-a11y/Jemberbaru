// Mesin hitung KONVENSI tahunan YL. Fungsi murni (tanpa server/DOM) supaya dipakai sama persis di admin dan server.
// Semua syarat bisa diatur admin dan berubah-ubah tiap tahun mengikuti perusahaan.

import type { KontesTku } from "./kontes";

export interface KonvensiAbsen { batas: number; maks: number }
export interface KonvensiConfig {
  judul: string;
  tahun: number;
  bulanMulai: number;   // 1..12
  bulanSelesai: number; // 1..12
  /** Pembagi rata-rata setahun. 0 = jumlah hari kalender periode (365/366). */
  pembagiTahun: number;
  /** Rata-rata tiap bulan tidak boleh di bawah min. Satu bulan saja di bawah = gugur. */
  rataBulan: { on: boolean; min: number };
  /** Syarat lulus rata-rata setahun (akm ÷ pembagi) bila YL tidak punya syarat sendiri. */
  syaratDefault: number;
  botol: {
    bulan: { on: boolean; min: number };
    tahun: { on: boolean; min: number };
    /** Mulai bulan keberapa syarat sampah botol diberlakukan (1..12). Bulan sebelumnya dikecualikan. */
    mulaiBulan: number;
    /** Kecualikan otomatis bulan arsip yang belum memiliki data sampah botol di tim. */
    kecualiTanpaData: boolean;
  };
  absen: { on: boolean; center: KonvensiAbsen; ganjil: KonvensiAbsen; genap: KonvensiAbsen };
  /** Syarat lulus per YL (kunci = kode area 2 digit). Kosong = pakai syaratDefault. */
  yl: Record<string, { syarat?: number | null }>;
  /** Saklar: ON = menu Konvensi tampil di BK untuk YL yang dipilih di ylAktif. OFF = tidak tampil untuk siapa pun. */
  aktif: boolean;
  /** Kode area (2 digit) YL yang boleh melihat menu Konvensi di BK. Kosong = tidak ada YL yang tampil. */
  ylAktif: string[];
}

export const konvensiBawaan = (): KonvensiConfig => ({
  judul: "Konvensi",
  tahun: new Date().getFullYear(),
  bulanMulai: 1,
  bulanSelesai: 12,
  pembagiTahun: 365,
  rataBulan: { on: true, min: 250 },
  syaratDefault: 250,
  botol: { bulan: { on: true, min: 600 }, tahun: { on: true, min: 600 }, mulaiBulan: 1, kecualiTanpaData: true },
  absen: { on: true, center: { batas: 200, maks: 2 }, ganjil: { batas: 400, maks: 1 }, genap: { batas: 400, maks: 1 } },
  yl: {},
  aktif: false,
  ylAktif: [],
});

const num = (v: any, d: number, lo = 0, hi = 1e9) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const bool = (v: any, d: boolean) => (typeof v === "boolean" ? v : d);

export function konvensiNormalisasi(raw: any): KonvensiConfig {
  const b = konvensiBawaan();
  const r = raw && typeof raw === "object" ? raw : {};
  const abs = (x: any, d: KonvensiAbsen): KonvensiAbsen => ({ batas: num(x?.batas, d.batas), maks: num(x?.maks, d.maks) });
  const out: KonvensiConfig = {
    judul: String(r.judul || b.judul).slice(0, 60),
    tahun: Math.round(num(r.tahun, b.tahun, 2000, 2100)),
    bulanMulai: Math.round(num(r.bulanMulai, 1, 1, 12)),
    bulanSelesai: Math.round(num(r.bulanSelesai, 12, 1, 12)),
    pembagiTahun: num(r.pembagiTahun, b.pembagiTahun, 0, 400),
    rataBulan: { on: bool(r.rataBulan?.on, true), min: num(r.rataBulan?.min, b.rataBulan.min) },
    syaratDefault: num(r.syaratDefault, b.syaratDefault),
    botol: {
      bulan: { on: bool(r.botol?.bulan?.on, true), min: num(r.botol?.bulan?.min, b.botol.bulan.min) },
      tahun: { on: bool(r.botol?.tahun?.on, true), min: num(r.botol?.tahun?.min, b.botol.tahun.min) },
      mulaiBulan: Math.round(num(r.botol?.mulaiBulan, b.botol.mulaiBulan, 1, 12)),
      kecualiTanpaData: bool(r.botol?.kecualiTanpaData, b.botol.kecualiTanpaData),
    },
    absen: { on: bool(r.absen?.on, true), center: abs(r.absen?.center, b.absen.center), ganjil: abs(r.absen?.ganjil, b.absen.ganjil), genap: abs(r.absen?.genap, b.absen.genap) },
    yl: {},
    aktif: bool(r.aktif, false),
    ylAktif: Array.isArray(r.ylAktif)
      ? (Array.from(new Set(r.ylAktif.slice(0, 300).map((k: any) => String(k).replace(/\D/g, "").slice(-2).padStart(2, "0")).filter(Boolean))) as string[])
      : [],
  };
  if (out.bulanSelesai < out.bulanMulai) out.bulanSelesai = out.bulanMulai;
  if (r.yl && typeof r.yl === "object") {
    Object.keys(r.yl).slice(0, 200).forEach((k) => {
      const a = String(k).replace(/\D/g, "").slice(-2).padStart(2, "0");
      const s = r.yl[k]?.syarat;
      if (a && s !== null && s !== undefined && s !== "" && Number.isFinite(Number(s))) out.yl[a] = { syarat: num(s, 0) };
    });
  }
  return out;
}

/** Apakah menu Konvensi tampil untuk YL (kode area)? Harus saklar ON dan YL ada di daftar. */
export const konvensiTampilUntuk = (cfg: KonvensiConfig, area: string): boolean => {
  const a = String(area || "").replace(/\D/g, "").slice(-2).padStart(2, "0");
  return !!cfg.aktif && !!a && cfg.ylAktif.includes(a);
};

const p2 = (n: number) => String(n).padStart(2, "0");
const hariDalamBulan = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dowTgl = (t: string) => new Date(t + "T00:00:00Z").getUTCDay();
const tglMin1 = (t: string) => new Date(new Date(t + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10);
const selisihHari = (a: string, b: string) => Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86400000);
export const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export type KonvensiStatus = "LULUS" | "TIDAK LULUS" | "GUGUR" | "SEMENTARA" | "BELUM";
export interface KonvensiArsipBulan {
  akm?: number;
  rata2?: number;
  hari?: number;
  botol?: number;
}
export interface KonvensiBulan {
  bulan: number; nama: string;
  selesai: boolean; mulai: boolean;
  hari: number;      // hari yang sudah dihitung (sampai kemarin / akhir bulan)
  hariPenuh: number; // jumlah hari kalender bulan itu
  akm: number; rata: number; botol: number; absen: number;
  gagalRata: boolean; gagalBotol: boolean;
  botolDikecualikan: boolean;
  /** Status kumulatif sampai akhir bulan ini (lulus sementara / belum / gugur). */
  status: KonvensiStatus;
  rataKum: number;
}
export interface KonvensiHasil {
  tku: KontesTku;
  syarat: number;
  absenCfg: KonvensiAbsen;
  bulan: KonvensiBulan[];
  akm: number; hariBerjalan: number; hariPeriode: number; sisaHari: number;
  pembagi: number;
  rataSementara: number; rataFinal: number;
  botolTotal: number; botolRata: number; bulanSelesai: number; bulanBotol: number;
  absenTotal: number; sisaAbsen: number;
  status: KonvensiStatus;
  gugur: string[];
  evaluasi: string[];
  /** Kebutuhan rata-rata harian di sisa hari agar rata-rata setahun mencapai syarat. null bila periode sudah selesai. */
  butuhPerHari: number | null;
  butuhTotal: number;
}

const fN = (n: number) => Math.round(n).toLocaleString("id-ID");

export function hitungKonvensi(
  cfg: KonvensiConfig,
  data: {
    sales: Record<string, number>;
    botol: Record<string, number>;
    arsipBulan?: Record<string, KonvensiArsipBulan>;
    bulanAdaBotol?: Record<number, boolean>;
  },
  tku: KontesTku,
  hariKunjungan: number[],
  hariBuka: Record<string, boolean>,
  hariIni: string,
  syaratYl?: number | null,
): KonvensiHasil {
  const y = cfg.tahun;
  const mulaiP = `${y}-${p2(cfg.bulanMulai)}-01`;
  const akhirP = `${y}-${p2(cfg.bulanSelesai)}-${p2(hariDalamBulan(y, cfg.bulanSelesai))}`;
  const kemarin = tglMin1(hariIni);
  const hariPeriode = selisihHari(mulaiP, akhirP) + 1;
  const pembagi = cfg.pembagiTahun > 0 ? cfg.pembagiTahun : hariPeriode;
  const syarat = syaratYl != null && Number.isFinite(Number(syaratYl)) ? Number(syaratYl) : cfg.syaratDefault;
  const ab = cfg.absen[tku] || cfg.absen.center;
  const kunj = new Set(hariKunjungan);
  const periodeSelesai = kemarin >= akhirP;

  const bulan: KonvensiBulan[] = [];
  let akm = 0, botolTotal = 0, botolNonExempt = 0, absenTotal = 0, bulanSelesai = 0, bulanBotol = 0, hariBerjalan = 0;
  let gugurSampai = false;
  const gugur: string[] = [];
  const botolRuleAktif = !!cfg.botol.bulan.on || !!cfg.botol.tahun.on;
  const mulaiBotol = Math.round(num(cfg.botol.mulaiBulan, 1, 1, 12));
  const kecualiTanpaData = cfg.botol.kecualiTanpaData !== false;

  for (let m = cfg.bulanMulai; m <= cfg.bulanSelesai; m++) {
    const hariPenuh = hariDalamBulan(y, m);
    const ym = `${y}-${p2(m)}`;
    const awal = `${ym}-01`, akhir = `${ym}-${p2(hariPenuh)}`;
    const sampai = kemarin < akhir ? kemarin : akhir;
    const mulai = sampai >= awal;
    const selesai = kemarin >= akhir;
    const hari = mulai ? selisihHari(awal, sampai) + 1 : 0;
    let a = 0, bt = 0, abs = 0;
    for (let d = 1; d <= hari; d++) {
      const t = `${ym}-${p2(d)}`;
      const s = Number(data.sales?.[t]) || 0;
      a += s;
      bt += Number(data.botol?.[t]) || 0;
      if (cfg.absen.on && kunj.has(dowTgl(t)) && hariBuka[t] && s < ab.batas) abs++;
    }
    const arsipBln = data.arsipBulan?.[ym];
    if (mulai && arsipBln) {
      if (a === 0) {
        const aArsip = Number(arsipBln.akm) > 0
          ? Number(arsipBln.akm)
          : Number(arsipBln.rata2) > 0
            ? Math.round(Number(arsipBln.rata2) * (Number(arsipBln.hari) > 0 ? Number(arsipBln.hari) : hari))
            : 0;
        if (aArsip > 0) a = aArsip;
      }
      if (bt === 0 && Number(arsipBln.botol) > 0) {
        bt = Number(arsipBln.botol);
      }
    }

    const teamHasBotol = data.bulanAdaBotol
      ? !!data.bulanAdaBotol[m]
      : bt > 0 || Object.entries(data.botol || {}).some(([t, v]) => t.startsWith(`${ym}-`) && Number(v) > 0);
    const botolDikecualikan = !botolRuleAktif || m < mulaiBotol || (kecualiTanpaData && !teamHasBotol);

    akm += a; botolTotal += bt; absenTotal += abs; hariBerjalan += hari;
    if (selesai) {
      bulanSelesai++;
      if (!botolDikecualikan) {
        bulanBotol++;
        botolNonExempt += bt;
      }
    }
    const rata = hari > 0 ? a / hari : 0;
    const gagalRata = selesai && cfg.rataBulan.on && rata < cfg.rataBulan.min;
    const gagalBotol = selesai && cfg.botol.bulan.on && !botolDikecualikan && bt < cfg.botol.bulan.min;
    if (gagalRata) { gugur.push(`${NAMA_BULAN[m - 1]}: rata-rata ${fN(rata)} di bawah ${fN(cfg.rataBulan.min)}`); gugurSampai = true; }
    if (gagalBotol) { gugur.push(`${NAMA_BULAN[m - 1]}: botol ${fN(bt)} kurang dari ${fN(cfg.botol.bulan.min)}`); gugurSampai = true; }
    if (cfg.absen.on && absenTotal > ab.maks) gugurSampai = true;
    const rataKum = hariBerjalan > 0 ? akm / hariBerjalan : 0;
    let status: KonvensiStatus = "BELUM";
    if (!mulai) status = "BELUM";
    else if (gugurSampai) status = "GUGUR";
    else if (m === cfg.bulanSelesai && periodeSelesai) {
      const rf = pembagi > 0 ? akm / pembagi : 0;
      const br = bulanBotol > 0 ? botolNonExempt / bulanBotol : 0;
      const btf = cfg.botol.tahun.on && bulanBotol > 0 && br < cfg.botol.tahun.min;
      status = rf >= syarat && !btf ? "LULUS" : "TIDAK LULUS";
    } else if (rataKum >= syarat) status = "SEMENTARA";
    bulan.push({ bulan: m, nama: NAMA_BULAN[m - 1], selesai, mulai, hari, hariPenuh, akm: a, rata, botol: bt, absen: abs, gagalRata, gagalBotol, botolDikecualikan, status, rataKum });
  }
  if (cfg.absen.on && absenTotal > ab.maks) gugur.push(`Absen ${absenTotal}x melebihi batas ${ab.maks}x`);

  const sisaHari = Math.max(0, hariPeriode - hariBerjalan);
  const rataSementara = hariBerjalan > 0 ? akm / hariBerjalan : 0;
  const rataFinal = pembagi > 0 ? akm / pembagi : 0;
  const botolRata = bulanBotol > 0 ? botolNonExempt / bulanBotol : 0;
  const butuhTotal = Math.max(0, syarat * pembagi - akm);
  const butuhPerHari = periodeSelesai ? null : sisaHari > 0 ? butuhTotal / sisaHari : null;

  const evaluasi: string[] = [];
  const botolTahunGagal = cfg.botol.tahun.on && bulanBotol > 0 && botolRata < cfg.botol.tahun.min;
  const rataKurang = (periodeSelesai ? rataFinal : rataSementara) < syarat;
  if (!periodeSelesai && rataKurang && hariBerjalan > 0) {
    evaluasi.push(`Rata-rata sementara ${fN(rataSementara)}, syarat ${fN(syarat)}. Butuh ${fN(butuhPerHari ?? 0)}/hari selama ${sisaHari} hari sisa (${butuhPerHari != null ? "naik " + fN(Math.max(0, butuhPerHari - rataSementara)) + " dari rata-rata sekarang" : ""}).`);
  }
  if (periodeSelesai && rataKurang) evaluasi.push(`Rata-rata setahun ${fN(rataFinal)} kurang ${fN(syarat - rataFinal)} dari syarat ${fN(syarat)}.`);
  bulan.forEach((b) => {
    if (b.mulai && !b.selesai) {
      if (cfg.rataBulan.on && b.rata < cfg.rataBulan.min) evaluasi.push(`${b.nama} berjalan: rata-rata ${fN(b.rata)}, harus naik ke ${fN(cfg.rataBulan.min)} agar tidak gugur.`);
      if (cfg.botol.bulan.on && !b.botolDikecualikan && b.botol < cfg.botol.bulan.min) evaluasi.push(`${b.nama} berjalan: botol ${fN(b.botol)}, masih kurang ${fN(cfg.botol.bulan.min - b.botol)} dari ${fN(cfg.botol.bulan.min)}.`);
    }
  });
  if (botolTahunGagal) evaluasi.push(`Rata-rata botol ${fN(botolRata)}/bulan, syarat ${fN(cfg.botol.tahun.min)}.`);
  if (cfg.absen.on) {
    if (absenTotal > ab.maks) evaluasi.push(`Absen ${absenTotal}x, melebihi maksimal ${ab.maks}x.`);
    else if (absenTotal === ab.maks) evaluasi.push(`Jatah absen habis (${absenTotal}/${ab.maks}). Satu absen lagi = gugur.`);
  }

  let status: KonvensiStatus;
  const gagalAkhir = periodeSelesai && (rataKurang || botolTahunGagal);
  if (gugur.length) status = "GUGUR";
  else if (periodeSelesai) status = gagalAkhir ? "TIDAK LULUS" : "LULUS";
  else if (hariBerjalan === 0) status = "BELUM";
  else status = !rataKurang && !botolTahunGagal ? "SEMENTARA" : "BELUM";
  if (!evaluasi.length && (status === "SEMENTARA" || status === "LULUS")) evaluasi.push("Semua syarat terpenuhi sejauh ini. Pertahankan.");

  return { tku, syarat, absenCfg: ab, bulan, akm, hariBerjalan, hariPeriode, sisaHari, pembagi, rataSementara, rataFinal, botolTotal, botolRata, bulanSelesai, bulanBotol, absenTotal, sisaAbsen: Math.max(0, ab.maks - absenTotal), status, gugur, evaluasi, butuhPerHari, butuhTotal };
}
