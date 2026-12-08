import { test } from "node:test";
import assert from "node:assert/strict";
import { konvensiNormalisasi, konvensiTampilUntuk, hitungKonvensi } from "../src/lib/konvensi.ts";

test("saklar Konvensi: OFF = tidak tampil untuk siapa pun", () => {
  const c = konvensiNormalisasi({ aktif: false, ylAktif: ["01", "02"] });
  assert.equal(konvensiTampilUntuk(c, "01"), false);
});

test("saklar Konvensi: ON hanya untuk YL yang dipilih", () => {
  const c = konvensiNormalisasi({ aktif: true, ylAktif: ["1", "201", "03"] });
  assert.deepEqual(c.ylAktif.sort(), ["01", "03"]);
  assert.equal(konvensiTampilUntuk(c, "01"), true);
  assert.equal(konvensiTampilUntuk(c, "Area 03"), true);
  assert.equal(konvensiTampilUntuk(c, "02"), false);
  assert.equal(konvensiTampilUntuk(c, ""), false);
});

test("saklar Konvensi: ON tanpa YL dipilih = tidak ada yang melihat; bawaan OFF", () => {
  assert.equal(konvensiTampilUntuk(konvensiNormalisasi({ aktif: true }), "01"), false);
  assert.equal(konvensiNormalisasi(undefined).aktif, false);
});

test("hitungKonvensi bisa dijalankan dari data mentah satu YL (dipakai BK)", () => {
  const c = konvensiNormalisasi({ tahun: 2026, aktif: true, ylAktif: ["01"] });
  const h = hitungKonvensi(c, { sales: { "2026-01-05": 300 }, botol: {} }, "center", [1, 2, 3, 4, 5, 6], { "2026-01-05": true }, "2026-01-10", null);
  assert.ok(["BELUM", "SEMENTARA", "GUGUR", "LULUS", "TIDAK LULUS"].includes(h.status));
  assert.equal(h.bulan.length, 12);
});

test("hitungKonvensi: akm arsip masuk ke rata2 kumulatif Jan..Okt & bulan tanpa data botol dikecualikan", () => {
  const c = konvensiNormalisasi({
    tahun: 2026,
    aktif: true,
    ylAktif: ["01"],
    syaratDefault: 300,
    rataBulan: { on: true, min: 250 },
    botol: { bulan: { on: true, min: 600 }, tahun: { on: true, min: 600 }, mulaiBulan: 1, kecualiTanpaData: true },
  });
  // Jan..Sep ada arsip AKM (tanpa data botol), Okt berjalan 310/hari + botol 650
  const arsipBulan: Record<string, { akm: number }> = {
    "2026-01": { akm: 9600 },
    "2026-02": { akm: 8680 },
    "2026-03": { akm: 9610 },
    "2026-04": { akm: 9300 },
    "2026-05": { akm: 9610 },
    "2026-06": { akm: 9300 },
    "2026-07": { akm: 9610 },
    "2026-08": { akm: 9610 },
    "2026-09": { akm: 9300 },
  };
  const sales: Record<string, number> = {};
  const botol: Record<string, number> = {};
  for (let d = 1; d <= 10; d++) {
    const t = `2026-10-${String(d).padStart(2, "0")}`;
    sales[t] = 310;
    botol[t] = 65;
  }
  const h = hitungKonvensi(
    c,
    { sales, botol, arsipBulan, bulanAdaBotol: { 10: true } },
    "center",
    [1, 2, 3, 4, 5, 6],
    {},
    "2026-10-11",
    305
  );
  assert.equal(h.status, "SEMENTARA");
  assert.equal(h.gugur.length, 0);
  assert.equal(h.bulan[0].botolDikecualikan, true);
  assert.equal(h.bulan[9].botolDikecualikan, false);
  assert.ok(h.bulan[9].rataKum >= 305);
});

test("hitungKonvensi: matikan sampah botol & cek gugur rata2 < 250 serta batas absen dropping/center", () => {
  const c = konvensiNormalisasi({
    tahun: 2026,
    aktif: true,
    ylAktif: ["01"],
    rataBulan: { on: true, min: 250 },
    botol: { bulan: { on: false, min: 600 }, tahun: { on: false, min: 600 } },
    absen: { on: true, center: { batas: 200, maks: 2 }, ganjil: { batas: 400, maks: 1 }, genap: { batas: 400, maks: 1 } },
  });
  // Uji dropping ganjil: < 400 sebanyak 2 kali kunjungan -> melebihi maks 1 -> GUGUR
  const sales: Record<string, number> = {
    "2026-01-05": 350, // Senin (ganjil) < 400 -> absen 1
    "2026-01-07": 390, // Rabu (ganjil) < 400 -> absen 2 (gugur!)
  };
  const hariBuka = { "2026-01-05": true, "2026-01-07": true };
  const h = hitungKonvensi(
    c,
    { sales, botol: {}, arsipBulan: { "2026-01": { akm: 8000 } } },
    "ganjil",
    [1, 3, 5],
    hariBuka,
    "2026-02-01",
    250
  );
  assert.equal(h.bulan[0].botolDikecualikan, true);
  assert.equal(h.absenTotal, 2);
  assert.equal(h.status, "GUGUR");

  // Uji rata2 bulan < 250 -> GUGUR meski absen aman
  const h2 = hitungKonvensi(
    c,
    { sales: {}, botol: {}, arsipBulan: { "2026-01": { akm: 7000 } } },
    "center",
    [1, 2, 3, 4, 5, 6],
    {},
    "2026-02-01",
    250
  );
  assert.equal(h2.bulan[0].gagalRata, true);
  assert.equal(h2.status, "GUGUR");
});
