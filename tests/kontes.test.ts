import { test } from "node:test";
import assert from "node:assert/strict";
import { hitungKontes, kontesTerapkanKoreksi, kontesRuleBawaan, kontesYlBawaan, kontesRentang, kontesNormalisasi } from "../src/lib/kontes.ts";

const buka = (r: ReturnType<typeof kontesRuleBawaan>, tgls: string[]) => Object.fromEntries(tgls.map(t => [t, true]));

test("poin harian center: baris tertinggi tercapai, kolom Senin beda, pengali double", () => {
  const r = kontesRuleBawaan("center");
  const s = { ...kontesYlBawaan(), basic: 300 };
  const sales = { "2027-01-04": 450, "2027-01-05": 300, "2027-01-12": 330, "2027-01-11": 475, "2027-01-13": 299 };
  const h = hitungKontes(r, s, { sales, pb: {}, botol: {} }, buka(r, Object.keys(sales)));
  const p = (t: string) => h.hari.find(x => x.tgl === t)!.poin;
  assert.equal(p("2027-01-04"), 40); // Senin 450 -> 20, double x2
  assert.equal(p("2027-01-05"), 40); // Selasa 300 -> 20, double x2
  assert.equal(p("2027-01-12"), 25); // Selasa 330 tanpa double
  assert.equal(p("2027-01-11"), 50); // Senin 475 -> 25, double x2
  assert.equal(p("2027-01-13"), 0);  // 299 di bawah 300
  assert.equal(h.poinHarian, 155);
});

test("pengali kedua (1,5) dan tanggal tanpa poin", () => {
  const r = kontesRuleBawaan("center");
  r.dbl2 = ["2027-01-12"];
  const s = { ...kontesYlBawaan(), basic: 300, skip: { "2027-01-05": true } };
  const sales = { "2027-01-12": 330, "2027-01-05": 400 };
  const h = hitungKontes(r, s, { sales, pb: {}, botol: {} }, buka(r, Object.keys(sales)));
  assert.equal(h.hari.find(x => x.tgl === "2027-01-12")!.poin, 37.5);
  assert.equal(h.hari.find(x => x.tgl === "2027-01-05")!.poin, 0);
  assert.equal(h.hari.find(x => x.tgl === "2027-01-05")!.tanpaPoin, true);
});

test("absen: di bawah batas pada hari buka; lewat maks = GUGUR; hari libur tidak dihitung", () => {
  const r = kontesRuleBawaan("center"); // batas 200, maks 2
  const s = { ...kontesYlBawaan(), basic: 100 };
  const sales = { "2027-01-04": 100, "2027-01-05": 150, "2027-01-06": 50 };
  let h = hitungKontes(r, s, { sales, pb: {}, botol: {} }, { "2027-01-04": true, "2027-01-05": true, "2027-01-06": true });
  assert.equal(h.absenKali, 3);
  assert.equal(h.status, "GUGUR");
  assert.equal(h.poinDiakui, 0);
  h = hitungKontes(r, s, { sales, pb: {}, botol: {} }, { "2027-01-04": true, "2027-01-05": true }); // 06 libur
  assert.equal(h.absenKali, 2);
  assert.notEqual(h.status, "GUGUR");
});

test("rata-rata, kenaikan, botol, dan lulus", () => {
  const r = kontesRuleBawaan("center"); // pembagi 34 hari
  const s = { ...kontesYlBawaan(), basic: 300 };
  const sales: Record<string, number> = {};
  const tg = kontesRentang(r.mulai, r.selesai).filter(t => r.hari.includes(new Date(t + "T00:00:00Z").getUTCDay()));
  tg.forEach(t => { sales[t] = 340; }); // 340 per hari kunjungan
  const pdm = Object.fromEntries(tg.map(t => [t, { yo: 1, om: 1, os: 1, yt: 1 }]));
  const h = hitungKontes(r, s, { sales, pb: { "2027-01-10": 70 }, botol: { "2027-01-10": 1200, "2027-02-02": 999 }, pdm }, buka(r, tg));
  assert.equal(h.pembagi, 34);
  assert.equal(h.totalBotol, 1200); // Februari di luar periode botol
  assert.equal(h.poinBotol, 100);
  assert.equal(h.totalPb, 70);
  const exp = Math.floor(h.rata2 - 300);
  assert.equal(h.poinKenaikan, exp >= 16 ? 300 : exp >= 11 ? 250 : 0);
  assert.equal(h.status, h.rata2 >= 300 ? "LULUS" : "BELUM LULUS");
});

test("Baru B: tidak dapat bonus botol & kenaikan, dapat bonus lain; Baru A pakai basis 280", () => {
  const r = kontesRuleBawaan("center");
  const tg = ["2027-01-04"];
  const data = { sales: { "2027-01-04": 450 }, pb: {}, botol: { "2027-01-10": 1600 } };
  const b = hitungKontes(r, { ...kontesYlBawaan(), prof: "baruB", ex: { "0": true, "1": true } }, data, buka(r, tg));
  assert.equal(b.poinBotol, 0);
  assert.equal(b.poinKenaikan, 0);
  assert.equal(b.poinExtra, 100);
  r.botol.baruB = true;
  assert.equal(hitungKontes(r, { ...kontesYlBawaan(), prof: "baruB" }, data, buka(r, tg)).poinBotol, 150);
  const a = hitungKontes(kontesRuleBawaan("center"), { ...kontesYlBawaan(), prof: "baruA" }, { sales: {}, pb: {}, botol: {} }, {});
  assert.equal(a.basic, 250);
});

test("Dropping ganjil: periode 33 hari, hari Sen/Rab/Jum, Senin kolom B", () => {
  const r = kontesRuleBawaan("ganjil");
  assert.equal(kontesRentang(r.mulai, r.selesai).length, 33); // kalender 33 hari, pembagi kontes diisi 34
  const s = { ...kontesYlBawaan(), tku: "ganjil" as const, basic: 500 };
  const sales = { "2027-01-04": 850, "2027-01-06": 550 };
  const h = hitungKontes(r, s, { sales, pb: {}, botol: {} }, buka(r, Object.keys(sales)));
  assert.equal(h.hari.find(x => x.tgl === "2027-01-04")!.poin, 80); // Senin >=850 -> 40, x2
  assert.equal(h.hari.find(x => x.tgl === "2027-01-06")!.poin, 80); // Rabu >=550 -> 40, x2
  assert.equal(h.hari.find(x => x.tgl === "2027-01-05")!.kunjungan, false); // Selasa bukan hari ganjil
});

test("normalisasi config lama/kosong tidak error", () => {
  assert.equal(kontesNormalisasi(null).rules.center.dblX, 2);
  const n = kontesNormalisasi({ judul: "X", rules: { center: { dblX: 3 } }, yl: { "01": { prof: "baruA" } } });
  assert.equal(n.rules.center.dblX, 3);
  assert.equal(n.rules.center.absen.batas, 200);
  assert.equal(n.yl["01"].tku, "center");
});

test("kontesRentang setahun penuh tidak terpotong di 120 hari", () => {
  const days = kontesRentang("2026-01-01", "2026-12-31");
  assert.equal(days.length, 365);
  assert.equal(days[0], "2026-01-01");
  assert.equal(days[days.length - 1], "2026-12-31");
});

test("normalisasi breakdown serta totalBonus terpisah dan pb/botol harian", () => {
  const norm = kontesNormalisasi({
    breakdown: { "01": { "2027-01-04": 350, "2027-01-05": 0, invalid: 100 } },
  });
  assert.deepEqual(norm.breakdown, { "01": { "2027-01-04": 350 } });

  const r = kontesRuleBawaan("center");
  const s = { ...kontesYlBawaan(), basic: 300 };
  const tg = kontesRentang(r.mulai, r.selesai).filter(t => r.hari.includes(new Date(t + "T00:00:00Z").getUTCDay()));
  const sales: Record<string, number> = {};
  tg.forEach(t => { sales[t] = 350; });
  const h = hitungKontes(
    r,
    s,
    { sales, pb: { "2027-01-04": 12 }, botol: { "2027-01-04": 1200 } },
    buka(r, tg),
  );
  const row = h.hari.find(x => x.tgl === "2027-01-04")!;
  assert.equal(row.pb, 12);
  assert.equal(row.botol, 1200);
  assert.equal(h.totalBonus, h.poinKenaikan + h.poinBotol + h.poinExtra);
  assert.equal(h.totalPoin, h.poinHarian + h.totalBonus);
});


test("DP1 ganjil: pembagi 34, pengali 2 hanya tanggal revisi, syarat PDM 4 varian otomatis", () => {
  const r = kontesRuleBawaan("ganjil");
  assert.equal(r.pembagi, 34);
  assert.deepEqual(r.dbl, ["2027-01-04", "2027-01-06", "2027-01-08", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"]);
  const s = { ...kontesYlBawaan(), tku: "ganjil" as const, basic: 50 };
  const tgls = ["2027-01-04", "2027-01-06", "2027-01-08"];
  const sales = { "2027-01-04": 1100, "2027-01-06": 650, "2027-01-08": 650 };
  const pdmOk = { yo: 1, om: 1, os: 1, yt: 1 };
  const lengkap = hitungKontes(r, s, { sales, pb: { "2027-01-04": 70 }, botol: { "2027-01-10": 700 }, pdm: { "2027-01-04": pdmOk, "2027-01-06": pdmOk, "2027-01-08": pdmOk } }, buka(r, tgls));
  assert.equal(lengkap.pembagi, 34);
  assert.equal(lengkap.status, "LULUS");
  const kurang = hitungKontes(r, s, { sales, pb: { "2027-01-04": 70 }, botol: { "2027-01-10": 700 }, pdm: { "2027-01-04": pdmOk, "2027-01-06": { ...pdmOk, yt: 0 }, "2027-01-08": pdmOk } }, buka(r, tgls));
  assert.equal(kurang.status, "BELUM LULUS");
  assert.ok(kurang.syarat.some(x => x.teks.includes("2 dari 3") && !x.ok));
});

test("koreksi realisasi menimpa otomatis dan progres berjalan seperti sheet", () => {
  const r = kontesRuleBawaan("ganjil");
  const s = { ...kontesYlBawaan(), tku: "ganjil" as const, basic: 600 };
  const d = { sales: { "2027-01-04": 500 }, pb: {}, botol: {} };
  const kor = { "2027-01-04": 900, "2027-01-06": 700 };
  const { data, hariBuka } = kontesTerapkanKoreksi(d, { "2027-01-04": true }, kor);
  assert.equal(data.sales["2027-01-04"], 900);
  assert.equal(hariBuka["2027-01-06"], true);
  const h = hitungKontes(r, s, data, hariBuka);
  assert.equal(h.hariBerjalan, 3); // kunjungan 4 Jan (hari 1) dan 6 Jan (hari 3)
  assert.equal(h.targetBerjalan, 1800);
  assert.equal(h.selisihBerjalan, -200);
  assert.equal(h.statusBerjalan, "DI BAWAH BASIC");
  assert.equal(hitungKontes(r, s, { sales: {}, pb: {}, botol: {} }, {}).statusBerjalan, "BELUM MULAI");
  const n = kontesNormalisasi({ koreksi: { "201": { "2027-01-04": 800, "bukan-tgl": 5, "2027-01-05": -3 } } });
  assert.deepEqual(n.koreksi, { "201": { "2027-01-04": 800 } });
});

test("koreksi PB, botol, dan rincian varian", () => {
  const r = kontesRuleBawaan("ganjil");
  const s = { ...kontesYlBawaan(), tku: "ganjil" as const, basic: 100 };
  const d = { sales: { "2027-01-04": 500 }, salesV: { "2027-01-04": { yo: 300, om: 100, os: 50, yt: 50 } }, pb: { "2027-01-04": 5 }, botol: { "2027-01-04": 10 } };
  const { data, hariBuka } = kontesTerapkanKoreksi(d, { "2027-01-04": true },
    { "2027-01-04": { yo: 400, om: 100, os: 50, yt: 80 } },
    { pb: { "2027-01-04": 70 }, botol: { "2027-01-04": 1200 } });
  assert.equal(data.sales["2027-01-04"], 630);
  assert.equal(data.salesV!["2027-01-04"].yt, 80);
  const h = hitungKontes(r, s, data, hariBuka);
  assert.equal(h.totalPb, 70);
  assert.equal(h.totalBotol, 1200);
  const n = kontesNormalisasi({ koreksi: { "201": { "2027-01-04": { yo: 1, om: "2", os: -4, yt: 3 } } }, koreksiPb: { "201": { "2027-01-04": 9, "x": 1 } }, koreksiBotol: { "201": { "2027-01-05": "" } } });
  assert.deepEqual(n.koreksi, { "201": { "2027-01-04": { yo: 1, om: 2, os: 0, yt: 3 } } });
  assert.deepEqual(n.koreksiPb, { "201": { "2027-01-04": 9 } });
  assert.equal(n.koreksiBotol, undefined);
});
