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
