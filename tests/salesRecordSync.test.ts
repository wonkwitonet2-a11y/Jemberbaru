import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SEED_DATA_2026,
  createInitialSalesRecordForYear,
  extractSalesRecordFieldsFromArchive,
  applyArchiveFieldsToSalesRecord,
  isEmptySalesRecordMonth,
} from "../src/lib/salesRecordCore.ts";

test("extractSalesRecordFieldsFromArchive membaca dashboardData, rata2Data, breakdownPlanMap & prevYearLookup", () => {
  const snapshot = {
    monthKey: "2026-12",
    targetTKU: {
      target: 4500,
      target_yo: 3600,
      target_om: 300,
      target_os: 400,
      target_yt: 200,
      thn_lalu: 3900,
      thn_lalu_yo: 3100,
      thn_lalu_om: 250,
      thn_lalu_os: 350,
      thn_lalu_yt: 200,
    },
    dashboardData: {
      totalPenjualan: 142600,
      rataHarian: 4600,
      salesPerYl: 460,
      jwp: 310,
      ylAbsen: 2,
      frekuensiAbsen: 3,
      bbTimRaw: 6200,
      rataItem: { YO: 3700, OM: 280, OS: 410, YT: 210 },
      persenSektor: { rmh: 54.5, tk: 9.2 },
      perYL: {
        "201": { area: "201", nama: "201 Gusrina", rata2: 430, akumulasi: 13330 },
        "202": { area: "202", nama: "202 Dewi A. A", rata2: 580, akumulasi: 17980 },
      },
    },
    rata2Data: {
      pembagi: 31,
      rows: [
        { area: "201", nama: "GUSRINA", yo: 350, om: 25, os: 33, yt: 22, totalRata2: 430, total: 13330 },
        { area: "202", nama: "DEWI A. A", yo: 450, om: 40, os: 65, yt: 25, totalRata2: 580, total: 17980 },
        { area: "203", nama: "GUSRINI", yo: 610, om: 20, os: 30, yt: 20, totalRata2: 680, total: 21080 },
      ],
    },
  };

  const prevYearLookup = {
    salesPerYLTahunLalu: 390,
    jumlahYLTahunLalu: 10,
  };

  const extracted = extractSalesRecordFieldsFromArchive({ snapshot, prevYearLookup });
  assert.equal(extracted.pembagiVal, 31);
  assert.equal(extracted.incomingFields.akmPenjualan, 142600);
  assert.equal(extracted.incomingFields.ratarataPenjualanYL, 4600);
  assert.equal(extracted.incomingFields.targetRataRataPenjualan, 4500);
  assert.equal(extracted.incomingFields.ratarataPenjualanTahunLalu, 3900);
  assert.equal(extracted.incomingFields.salesPerYLTahunLalu, 390);
  assert.equal(extracted.incomingFields.absen.jumlahYL, 2);
  assert.equal(extracted.incomingFields.absen.frekuensi, 3);
  assert.equal(extracted.perYlEntries.length, 3);
});

test("applyArchiveFieldsToSalesRecord mengisi bulan arsip secara otomatis sambil menjaga bulan lain & catatan manual", () => {
  const prev = JSON.parse(JSON.stringify(SEED_DATA_2026));
  prev.bulanan.des = {
    evaluasiPlus: ["Pertahankan kunjungan pagi"],
    evaluasiMinus: ["Tambah propaganda toko"],
    targetRekrut: 2,
    jumlahYLBaru: 1,
    jumlahYLResign: 0,
  };

  const snapshot = {
    targetTKU: { target: 4500, target_yo: 3600, target_om: 300, target_os: 400, target_yt: 200 },
    dashboardData: {
      totalPenjualan: 142600,
      rataHarian: 4600,
      salesPerYl: 460,
      jwp: 310,
      bbTimRaw: 6200,
      rataItem: { YO: 3700, OM: 280, OS: 410, YT: 210 },
      perYL: {
        "201": { area: "201", nama: "201 Gusrina", rata2: 430, akumulasi: 13330 },
        "202": { area: "202", nama: "202 Dewi A. A", rata2: 240, akumulasi: 7440 },
      },
    },
    rata2Data: {
      pembagi: 31,
      rows: [
        { area: "201", nama: "GUSRINA", yo: 350, om: 25, os: 33, yt: 22, totalRata2: 430, total: 13330 },
        { area: "202", nama: "DEWI A. A", yo: 190, om: 15, os: 20, yt: 15, totalRata2: 240, total: 7440 },
      ],
    },
  };

  const extracted = extractSalesRecordFieldsFromArchive({ snapshot });
  const { record, perYlFilledCount } = applyArchiveFieldsToSalesRecord(prev, "2026", 11, extracted, {
    allowOverwrite: true,
  });

  assert.equal(perYlFilledCount, 2);
  assert.equal(isEmptySalesRecordMonth(record.bulanan.des), false);
  assert.equal(record.bulanan.des.akmPenjualan, 142600);
  assert.equal(record.bulanan.des.akmTarget, 139500); // 4500 * 31
  assert.equal(record.bulanan.des.akmSelisih, 3100);
  assert.equal(record.bulanan.des.akmPDM, 148800); // 142600 + 6200
  assert.equal(record.bulanan.des.persenCapaian, 102.22);
  // Catatan manual tetap terjaga
  assert.deepEqual(record.bulanan.des.evaluasiPlus, ["Pertahankan kunjungan pagi"]);
  assert.equal(record.bulanan.des.targetRekrut, 2);
  assert.equal(record.bulanan.des.jumlahYLBaru, 1);
  // Data perYL & rincian terpetakan akurat
  const yl201 = record.perYL.find((y: any) => y.area === "201");
  assert.equal(yl201.penjualan.des, 430);
  assert.deepEqual(yl201.rincian.des, { yo: 350, om: 25, os: 33, yt: 22 });
  // Kondisi YL strata dihitung otomatis (240 < 250 -> kurang250 = 1, 430 >= 350 -> lebih350 = 1)
  assert.equal(record.bulanan.des.kondisiYL.kurang250, 1);
  assert.equal(record.bulanan.des.kondisiYL.lebih350, 1);
  // Bulan sebelumnya tidak berubah
  assert.equal(record.bulanan.agu.akmPenjualan, 145500);
});

test("createInitialSalesRecordForYear mendukung tahun baru di luar 2026 (misal 2027)", () => {
  const rec2027 = createInitialSalesRecordForYear("2027", [
    { area: "201", nama: "201 Gusrina", status: "Aktif" },
    { area: "202", nama: "202 Dewi A. A", status: "Aktif" },
    { area: "299", nama: "Ex YL", status: "Resign" },
  ]);
  assert.equal(rec2027.tahun, 2027);
  assert.equal(rec2027.hariPerBulan.feb, 28);
  assert.equal(rec2027.perYL.length, 2);
  assert.equal(rec2027.perYL[0].nama, "Gusrina");
  assert.equal(rec2027.bulanan.jan, null);
});
