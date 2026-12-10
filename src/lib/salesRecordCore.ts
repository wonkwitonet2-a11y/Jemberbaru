import { cleanYlName } from "../types.ts";

export const SALES_RECORD_MONTHS = ["jan", "feb", "mar", "apr", "mei", "jun", "jul", "agu", "sep", "okt", "nov", "des"] as const;
export const SALES_RECORD_MONTH_LABELS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

export const SEED_DATA_2026 = {
  tahun: 2026,
  tku: "DP JEMBER 1",
  cabang: "JEMBER",
  jumlahYL: 10,
  hariPerBulan: { jan: 31, feb: 28, mar: 31, apr: 30, mei: 31, jun: 30, jul: 31, agu: 31, sep: 30, okt: 31, nov: 30, des: 31 },
  bulanan: {
    jan: {
      ratarataYO: 2852, ratarataOM: 205, ratarataOS: null, ratarataYT: 153,
      ratarataPenjualanYL: 3211,
      targetYO: 2720, targetOM: 265, targetOS: null, targetYT: 155,
      targetRataRataPenjualan: 3140, persenCapaian: 102.3,
      ratarataYOTahunLalu: 3050, ratarataOMTahunLalu: null, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 174,
      ratarataPenjualanTahunLalu: 3224, persenTahunLalu: 99.6,
      akmPenjualan: 99540, akmTarget: 97340, akmSelisih: 2200,
      jwp: 310, salesPerYL: 321, salesPerYLTahunLalu: 322, salesSelisih: -1,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 1, r250_279: 3, r280_299: 1, r300_329: 1, r330_349: 1, lebih350: 3, persenYLKurang250: 10.0 },
      absen: { jumlahYL: 4, frekuensi: 5, ewpPersen: 0.0 },
      akmPDM: 107820, akmKembaliBotol: 8280, persenKembaliBotol: 7.7,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3140, evaluasiPlus: [], evaluasiMinus: [],
    },
    feb: {
      ratarataYO: 2761, ratarataOM: 205, ratarataOS: null, ratarataYT: 148,
      ratarataPenjualanYL: 3115,
      targetYO: 2760, targetOM: 275, targetOS: null, targetYT: 175,
      targetRataRataPenjualan: 3210, persenCapaian: 97.1,
      ratarataYOTahunLalu: 3423, ratarataOMTahunLalu: null, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 173,
      ratarataPenjualanTahunLalu: 3596, persenTahunLalu: 86.6,
      akmPenjualan: 87230, akmTarget: 89880, akmSelisih: -2650,
      jwp: 280, salesPerYL: 312, salesPerYLTahunLalu: 359, salesSelisih: -47,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 1, r250_279: 3, r280_299: 2, r300_329: 0, r330_349: 2, lebih350: 2, persenYLKurang250: 10.0 },
      absen: { jumlahYL: 1, frekuensi: 3, ewpPersen: 0.0 },
      akmPDM: 92295, akmKembaliBotol: 5065, persenKembaliBotol: 5.5,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3115, evaluasiPlus: [], evaluasiMinus: [],
    },
    mar: {
      ratarataYO: 3468, ratarataOM: 335, ratarataOS: null, ratarataYT: 184,
      ratarataPenjualanYL: 3988,
      targetYO: 3000, targetOM: 315, targetOS: null, targetYT: 180,
      targetRataRataPenjualan: 3495, persenCapaian: 114.1,
      ratarataYOTahunLalu: 2914, ratarataOMTahunLalu: null, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 184,
      ratarataPenjualanTahunLalu: 3098, persenTahunLalu: 128.7,
      akmPenjualan: 123640, akmTarget: 108345, akmSelisih: 15295,
      jwp: 310, salesPerYL: 399, salesPerYLTahunLalu: 311, salesSelisih: 88,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 2, r280_299: 0, r300_329: 2, r330_349: 0, lebih350: 6, persenYLKurang250: 0.0 },
      absen: { jumlahYL: 1, frekuensi: 0, ewpPersen: 0.0 },
      akmPDM: 133355, akmKembaliBotol: 9715, persenKembaliBotol: 7.3,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3495, evaluasiPlus: [], evaluasiMinus: [],
    },
    apr: {
      ratarataYO: 3297, ratarataOM: 191, ratarataOS: null, ratarataYT: 145,
      ratarataPenjualanYL: 3755,
      targetYO: 2810, targetOM: 415, targetOS: null, targetYT: 200,
      targetRataRataPenjualan: 3425, persenCapaian: 109.6,
      ratarataYOTahunLalu: 3587, ratarataOMTahunLalu: null, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 169,
      ratarataPenjualanTahunLalu: 3756, persenTahunLalu: 100.0,
      akmPenjualan: 112650, akmTarget: 102750, akmSelisih: 9900,
      jwp: 300, salesPerYL: 376, salesPerYLTahunLalu: 375, salesSelisih: 1,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 2, r280_299: 0, r300_329: 2, r330_349: 0, lebih350: 6, persenYLKurang250: 0.0 },
      absen: { jumlahYL: 0, frekuensi: 0, ewpPersen: 0.0 },
      akmPDM: 117600, akmKembaliBotol: 4950, persenKembaliBotol: 4.2,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3425, evaluasiPlus: [], evaluasiMinus: [],
    },
    mei: {
      ratarataYO: 3058, ratarataOM: 185, ratarataOS: null, ratarataYT: 139,
      ratarataPenjualanYL: 3380,
      targetYO: 3335, targetOM: 300, targetOS: null, targetYT: 180,
      targetRataRataPenjualan: 3815, persenCapaian: 88.6,
      ratarataYOTahunLalu: 3118, ratarataOMTahunLalu: null, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 168,
      ratarataPenjualanTahunLalu: 3286, persenTahunLalu: 102.9,
      akmPenjualan: 104775, akmTarget: 118265, akmSelisih: -13490,
      jwp: 310, salesPerYL: 338, salesPerYLTahunLalu: 328, salesSelisih: 10,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 4, r280_299: 0, r300_329: 2, r330_349: 1, lebih350: 3, persenYLKurang250: 0.0 },
      absen: { jumlahYL: 0, frekuensi: 0, ewpPersen: 0.0 },
      akmPDM: 113585, akmKembaliBotol: 8810, persenKembaliBotol: 7.8,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3815, evaluasiPlus: [], evaluasiMinus: [],
    },
    jun: {
      ratarataYO: 2944, ratarataOM: 219, ratarataOS: 631, ratarataYT: 133,
      ratarataPenjualanYL: 3927,
      targetYO: 3000, targetOM: 230, targetOS: 350, targetYT: 175,
      targetRataRataPenjualan: 3755, persenCapaian: 104.6,
      ratarataYOTahunLalu: 2976, ratarataOMTahunLalu: 686, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 181,
      ratarataPenjualanTahunLalu: 3843, persenTahunLalu: 102.2,
      akmPenjualan: 117820, akmTarget: 112650, akmSelisih: 5170,
      jwp: 300, salesPerYL: 393, salesPerYLTahunLalu: 384, salesSelisih: 9,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 0, r280_299: 2, r300_329: 2, r330_349: 0, lebih350: 6, persenYLKurang250: 0.0 },
      absen: { jumlahYL: 0, frekuensi: 0, ewpPersen: 0.0 },
      akmPDM: 130600, akmKembaliBotol: 12780, persenKembaliBotol: 9.8,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3755, evaluasiPlus: [], evaluasiMinus: [],
    },
    jul: {
      ratarataYO: 2799, ratarataOM: 209, ratarataOS: 478, ratarataYT: 136,
      ratarataPenjualanYL: 3624,
      targetYO: 3025, targetOM: 300, targetOS: 350, targetYT: 185,
      targetRataRataPenjualan: 3860, persenCapaian: 93.9,
      ratarataYOTahunLalu: 2988, ratarataOMTahunLalu: 468, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 160,
      ratarataPenjualanTahunLalu: 3616, persenTahunLalu: 100.2,
      akmPenjualan: 112355, akmTarget: 119660, akmSelisih: -7305,
      jwp: 310, salesPerYL: 362, salesPerYLTahunLalu: 362, salesSelisih: 0,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 1, r280_299: 2, r300_329: 2, r330_349: 2, lebih350: 3, persenYLKurang250: 0.0 },
      absen: { jumlahYL: 0, frekuensi: 0, ewpPersen: 0.0 },
      akmPDM: 128570, akmKembaliBotol: 16215, persenKembaliBotol: 12.6,
      kondisiPotensi: { persenPJLRumah: 0.0, persenPJLToko: 0.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 3860, evaluasiPlus: [], evaluasiMinus: [],
    },
    agu: {
      ratarataYO: 3804, ratarataOM: 290, ratarataOS: 389, ratarataYT: 211,
      ratarataPenjualanYL: 4694,
      targetYO: 3800, targetOM: 300, targetOS: 400, targetYT: 200,
      targetRataRataPenjualan: 4700, persenCapaian: 99.9,
      ratarataYOTahunLalu: 3050, ratarataOMTahunLalu: null, ratarataOSTahunLalu: null, ratarataYTTahunLalu: 170,
      ratarataPenjualanTahunLalu: 3220, persenTahunLalu: 145.8,
      akmPenjualan: 145500, akmTarget: 145700, akmSelisih: -200,
      jwp: 310, salesPerYL: 469, salesPerYLTahunLalu: 322, salesSelisih: 147,
      jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0,
      jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
      jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0,
      jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: null,
      kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 0, r280_299: 0, r300_329: 0, r330_349: 1, lebih350: 9, persenYLKurang250: 0.0 },
      absen: { jumlahYL: 0, frekuensi: 0, ewpPersen: 0.0 },
      akmPDM: 150365, akmKembaliBotol: 4865, persenKembaliBotol: 3.2,
      kondisiPotensi: { persenPJLRumah: 52.3, persenPJLToko: 8.0 },
      jumlahArea: 10, persenAreaTercover: 100.0,
      targetSalesRingkasan: 4700, evaluasiPlus: [], evaluasiMinus: [],
    },
    sep: null, okt: null, nov: null, des: null,
  },
  perYL: [
    { no: 1, area: "201", nama: "GUSRINA",     tglLulus: "2014", tglDelivery: "29/01/2014", tglResign: null, keterangan: "",
      penjualan: { jan: 319, feb: 292, mar: 352, apr: 352, mei: 338, jun: 408, jul: 326, agu: 427, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:345,om:28,os:32,yt:22}, sep: null, okt: null, nov: null, des: null } },
    { no: 2, area: "202", nama: "DEWI A. A",   tglLulus: "2010", tglDelivery: "18/01/2010", tglResign: null, keterangan: "",
      penjualan: { jan: 422, feb: 342, mar: 387, apr: 475, mei: 372, jun: 485, jul: 454, agu: 597, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:459,om:42,os:73,yt:23}, sep: null, okt: null, nov: null, des: null } },
    { no: 3, area: "203", nama: "GUSRINI",     tglLulus: "2010", tglDelivery: "04/01/2010", tglResign: null, keterangan: "",
      penjualan: { jan: 461, feb: 535, mar: 516, apr: 666, mei: 580, jun: 608, jul: 541, agu: 781, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:718,om:21,os:21,yt:21}, sep: null, okt: null, nov: null, des: null } },
    { no: 4, area: "204", nama: "UMI M.",      tglLulus: "2020", tglDelivery: "14/09/2020", tglResign: null, keterangan: "",
      penjualan: { jan: 414, feb: 349, mar: 766, apr: 410, mei: 429, jun: 471, jul: 453, agu: 485, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:395,om:25,os:42,yt:23}, sep: null, okt: null, nov: null, des: null } },
    { no: 5, area: "205", nama: "SUYIK",       tglLulus: "2010", tglDelivery: "29/01/2010", tglResign: null, keterangan: "",
      penjualan: { jan: 258, feb: 250, mar: 362, apr: 260, mei: 258, jun: 282, jul: 269, agu: 400, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:340,om:20,os:20,yt:20}, sep: null, okt: null, nov: null, des: null } },
    { no: 6, area: "206", nama: "RIA RESTI W", tglLulus: "2023", tglDelivery: "09/01/2023", tglResign: null, keterangan: "",
      penjualan: { jan: 211, feb: 158, mar: 251, apr: 253, mei: 262, jun: 322, jul: 313, agu: 337, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:270,om:22,os:25,yt:20}, sep: null, okt: null, nov: null, des: null } },
    { no: 7, area: "207", nama: "ENDANG S.",   tglLulus: "2021", tglDelivery: "25/01/2021", tglResign: null, keterangan: "",
      penjualan: { jan: 338, feb: 341, mar: 464, apr: 363, mei: 316, jun: 388, jul: 343, agu: 461, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:370,om:30,os:40,yt:21}, sep: null, okt: null, nov: null, des: null } },
    { no: 8, area: "208", nama: "WAKI'AH",     tglLulus: "2021", tglDelivery: "08/02/2021", tglResign: null, keterangan: "",
      penjualan: { jan: 254, feb: 298, mar: 313, apr: 364, mei: 314, jun: 371, jul: 343, agu: 458, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:365,om:32,os:40,yt:21}, sep: null, okt: null, nov: null, des: null } },
    { no: 9, area: "209", nama: "TITIS S.",    tglLulus: "2023", tglDelivery: "19/06/2023", tglResign: null, keterangan: "",
      penjualan: { jan: 280, feb: 250, mar: 251, apr: 300, mei: 254, jun: 378, jul: 291, agu: 452, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:360,om:35,os:37,yt:20}, sep: null, okt: null, nov: null, des: null } },
    { no: 10, area: "210", nama: "ENI S.",    "tglLulus": "2011", tglDelivery: "05/08/2011", tglResign: null, keterangan: "",
      penjualan: { jan: 250, feb: 250, mar: 323, apr: 310, mei: 253, jun: 280, jul: 288, agu: 495, sep: null, okt: null, nov: null, des: null },
      rincian: { jan: {yo:0,om:0,os:0,yt:0}, feb: {yo:0,om:0,os:0,yt:0}, mar: {yo:0,om:0,os:0,yt:0}, apr: {yo:0,om:0,os:0,yt:0}, mei: {yo:0,om:0,os:0,yt:0}, jun: {yo:0,om:0,os:0,yt:0}, jul: {yo:0,om:0,os:0,yt:0}, agu: {yo:390,om:35,os:48,yt:22}, sep: null, okt: null, nov: null, des: null } },
  ],
};

export function createEmptySalesRecordMonth() {
  return {
    ratarataYO: 0, ratarataYT: 0, ratarataOM: 0, ratarataOS: 0, ratarataPenjualanYL: 0,
    targetYO: 0, targetYT: 0, targetOM: 0, targetOS: 0, targetRataRataPenjualan: 0, persenCapaian: 0,
    ratarataYOTahunLalu: 0, ratarataYTTahunLalu: 0, ratarataOMTahunLalu: 0, ratarataOSTahunLalu: 0, ratarataPenjualanTahunLalu: 0, persenTahunLalu: 0,
    akmPenjualan: 0, akmTarget: 0, akmSelisih: 0, jwp: 0, salesPerYL: 0, salesPerYLTahunLalu: 0, salesSelisih: 0,
    jumlahYL: 10, targetJumlahYL: 10, jumlahYLSelisih: 0, jumlahYLTahunLalu: 10, jumlahYLTahunLaluSelisih: 0,
    jumlahYLDelivery: 10, targetRekrut: 0, jumlahYLBaru: 0, jumlahYLBaruSelisih: 0, jumlahYLResign: 0, jumlahYLResignSelisih: 0, jumlahYLResignKurang1Tahun: 0, persenResignKurang1Tahun: 0,
    kondisiYL: { propaganda: 0, kurang250: 0, r250_279: 0, r280_299: 0, r300_329: 0, r330_349: 0, lebih350: 0, persenYLKurang250: 0 },
    absen: { jumlahYL: 0, frekuensi: 0, ewpPersen: 0 },
    akmPDM: 0, akmKembaliBotol: 0, persenKembaliBotol: 0, kondisiPotensi: { persenPJLRumah: 0, persenPJLToko: 0 },
    jumlahArea: 10, persenAreaTercover: 100, targetSalesRingkasan: 0, evaluasiPlus: [], evaluasiMinus: [],
  };
}

export function createInitialSalesRecordForYear(year: string | number, ylList?: any[]) {
  const yNum = parseInt(String(year), 10) || 2026;
  if (yNum === 2026) {
    return JSON.parse(JSON.stringify(SEED_DATA_2026));
  }
  const activeYls = (Array.isArray(ylList) && ylList.length > 0 ? ylList : SEED_DATA_2026.perYL).filter(
    (y: any) => String(y?.status || "").toLowerCase() !== "resign" && String(y?.status || "").toLowerCase() !== "nonaktif"
  );
  const perYL = activeYls.map((y: any, idx: number) => ({
    no: y.no || idx + 1,
    area: String(y.area || "").substring(0, 3),
    nama: cleanYlName(y.nama || "") || String(y.nama || ""),
    tglLulus: y.tglLulus || "",
    tglDelivery: y.tglDelivery || "",
    tglResign: null,
    keterangan: "",
    penjualan: Object.fromEntries(SALES_RECORD_MONTHS.map((m) => [m, null])),
    rincian: Object.fromEntries(SALES_RECORD_MONTHS.map((m) => [m, null])),
  }));
  const isLeap = (yNum % 4 === 0 && yNum % 100 !== 0) || yNum % 400 === 0;
  return {
    tahun: yNum,
    tku: "DP JEMBER 1",
    cabang: "JEMBER",
    jumlahYL: perYL.length || 10,
    hariPerBulan: { jan: 31, feb: isLeap ? 29 : 28, mar: 31, apr: 30, mei: 31, jun: 30, jul: 31, agu: 31, sep: 30, okt: 31, nov: 30, des: 31 },
    bulanan: Object.fromEntries(SALES_RECORD_MONTHS.map((m) => [m, null])),
    perYL,
  };
}

export function isEmptySalesRecordMonth(md: any): boolean {
  if (!md || typeof md !== "object") return true;
  return !Number(md.akmPenjualan) && !Number(md.ratarataPenjualanYL);
}

export function mergeRemoteSalesRecordIntoLocal(local: any, remote: any): { value: any; changed: boolean } {
  if (!local || !remote || !remote.bulanan) return { value: local, changed: false };
  const out = JSON.parse(JSON.stringify(local));
  let changed = false;
  if (!out.bulanan) out.bulanan = {};
  Object.keys(remote.bulanan).forEach((mk) => {
    if (isEmptySalesRecordMonth(out.bulanan[mk]) && !isEmptySalesRecordMonth(remote.bulanan[mk])) {
      out.bulanan[mk] = JSON.parse(JSON.stringify(remote.bulanan[mk]));
      changed = true;
    }
  });
  if (Array.isArray(out.perYL) && Array.isArray(remote.perYL)) {
    out.perYL.forEach((yl: any) => {
      const r = remote.perYL.find((x: any) => String(x?.area) === String(yl?.area));
      if (!r) return;
      Object.keys(r.penjualan || {}).forEach((mk) => {
        if (!Number(yl.penjualan?.[mk]) && Number(r.penjualan[mk]) > 0) {
          yl.penjualan = { ...(yl.penjualan || {}), [mk]: r.penjualan[mk] };
          if (r.rincian && r.rincian[mk]) yl.rincian = { ...(yl.rincian || {}), [mk]: r.rincian[mk] };
          changed = true;
        }
      });
    });
  }
  return { value: out, changed };
}

export function applySalesRecordAutoCalculations(md: any, perYL?: any[], currentKey?: string) {
  if (!md) return;
  const p = Number(md.kolomPembagi) || 0;
  const akm = Number(md.akmPenjualan) || 0;
  const target = Number(md.targetRataRataPenjualan) || 0;
  const jmlYl = Number(md.jumlahYL) || 10;
  const targetJmlYl = Number(md.targetJumlahYL) || 0;
  const thnLalu = Number(md.ratarataPenjualanTahunLalu) || 0;
  const jmlYlThnLalu = Number(md.jumlahYLTahunLalu) || 10;
  const botol = Number(md.akmKembaliBotol) || 0;
  const salesThnLalu = Number(md.salesPerYLTahunLalu) || 0;
  const targetRekrut = Number(md.targetRekrut) || 0;
  const ylBaru = Number(md.jumlahYLBaru) || 0;
  const ylResign = Number(md.jumlahYLResign) || 0;
  const ylResignKurang1Thn = Number(md.jumlahYLResignKurang1Tahun) || 0;

  if (p > 0) {
    if (akm > 0 && (!md.ratarataPenjualanYL || md.ratarataPenjualanYL === 0)) {
      md.ratarataPenjualanYL = Number((akm / p).toFixed(2));
    }
    md.akmTarget = Number((target * p).toFixed(2));
    md.jwp = Number((jmlYl * p).toFixed(2));
  } else if (jmlYl > 0 && Number(md.jwp) > 0) {
    md.kolomPembagi = Number((Number(md.jwp) / jmlYl).toFixed(2));
  }

  if (target > 0 && md.ratarataPenjualanYL > 0) {
    md.persenCapaian = Number(((md.ratarataPenjualanYL / target) * 100).toFixed(2));
  } else {
    md.persenCapaian = 0;
  }

  if (thnLalu > 0 && md.ratarataPenjualanYL > 0) {
    md.persenTahunLalu = Number(((md.ratarataPenjualanYL / thnLalu) * 100).toFixed(2));
  } else {
    md.persenTahunLalu = 0;
  }

  md.akmSelisih = akm - (Number(md.akmTarget) || 0);

  if (md.jwp > 0) {
    md.salesPerYL = Number((akm / md.jwp).toFixed(2));
  }
  md.salesSelisih = Number(((Number(md.salesPerYL) || 0) - salesThnLalu).toFixed(2));

  md.jumlahYLSelisih = jmlYl - targetJmlYl;
  md.jumlahYLTahunLaluSelisih = jmlYl - jmlYlThnLalu;
  md.jumlahYLDelivery = jmlYl;

  md.jumlahYLBaruSelisih = ylBaru - targetRekrut;
  md.jumlahYLResignSelisih = ylResign - ylBaru;
  if (jmlYl > 0) {
    md.persenResignKurang1Tahun = Number(((ylResignKurang1Thn / jmlYl) * 100).toFixed(1));
  } else {
    md.persenResignKurang1Tahun = 0;
  }

  if (!md.absen) md.absen = { jumlahYL: 0, frekuensi: 0, ewpPersen: 0 };
  const frekAbsen = Number(md.absen.frekuensi) || 0;
  if (md.jwp > 0) {
    md.absen.ewpPersen = Number(((frekAbsen / md.jwp) * 100).toFixed(1));
  } else {
    md.absen.ewpPersen = 0;
  }

  md.akmPDM = akm + botol;
  if (md.akmPDM > 0) {
    md.persenKembaliBotol = Number(((botol / md.akmPDM) * 100).toFixed(1));
  } else {
    md.persenKembaliBotol = 0;
  }

  md.jumlahArea = Number(md.jumlahArea) || 10;
  if (md.jumlahArea > 0) {
    md.persenAreaTercover = Number(((jmlYl / md.jumlahArea) * 100).toFixed(1));
  } else {
    md.persenAreaTercover = 100;
  }

  if (!md.kondisiYL) {
    md.kondisiYL = {
      propaganda: 0, kurang250: 0, r250_279: 0, r280_299: 0,
      r300_329: 0, r330_349: 0, lebih350: 0, persenYLKurang250: 0,
    };
  }

  const cKey = currentKey || "jan";
  const activePembagi = p || (md.jwp && jmlYl ? Math.round(md.jwp / jmlYl) : 0);
  if (!md.kondisiYL._manuallyEdited && perYL && perYL.length > 0) {
    let kurang250 = 0, r250_279 = 0, r280_299 = 0, r300_329 = 0, r330_349 = 0, lebih350 = 0;
    perYL.forEach((yl: any) => {
      const val = Number(yl.penjualan?.[cKey]) || 0;
      let rataYl = 0;
      if (val > 1000 && activePembagi > 0) {
        rataYl = Math.round(val / activePembagi);
      } else if (val > 0) {
        rataYl = Math.round(val);
      }
      if (rataYl > 0) {
        if (rataYl < 250) kurang250++;
        else if (rataYl <= 279) r250_279++;
        else if (rataYl <= 299) r280_299++;
        else if (rataYl <= 329) r300_329++;
        else if (rataYl <= 349) r330_349++;
        else lebih350++;
      }
    });
    md.kondisiYL.kurang250 = kurang250;
    md.kondisiYL.r250_279 = r250_279;
    md.kondisiYL.r280_299 = r280_299;
    md.kondisiYL.r300_329 = r300_329;
    md.kondisiYL.r330_349 = r330_349;
    md.kondisiYL.lebih350 = lebih350;
  }

  const k250 = Number(md.kondisiYL.kurang250) || 0;
  if (jmlYl > 0) {
    md.kondisiYL.persenYLKurang250 = Number(((k250 / jmlYl) * 100).toFixed(1));
  } else {
    md.kondisiYL.persenYLKurang250 = 0;
  }
}

export function extractSalesRecordFieldsFromArchive(params: {
  snapshot?: any;
  dashboardData?: any;
  planMap?: any;
  prevYearLookup?: any;
}): {
  incomingFields: Record<string, any>;
  perYlEntries: [string, any][];
  pembagiVal: number;
  rata2ByArea: Map<string, any>;
} {
  const { snapshot, dashboardData: rawDash, planMap: rawPlanMap, prevYearLookup } = params;
  const dashboardData = rawDash || snapshot?.dashboardData || snapshot?.summaryData || {};
  const planMap = rawPlanMap ?? snapshot?.breakdownPlanMap ?? snapshot?.breakdownPlan ?? null;

  let totalTargetYo = 0;
  let totalTargetOm = 0;
  let totalTargetOs = 0;
  let totalTargetYt = 0;
  let hasBreakdownPlan = false;

  if (planMap && typeof planMap === "object") {
    Object.keys(planMap).forEach((area) => {
      const areaData = planMap[area];
      if (!areaData) return;
      const days = areaData.days && typeof areaData.days === "object" ? areaData.days : areaData;
      if (days && typeof days === "object") {
        Object.values(days).forEach((d: any) => {
          if (!d || typeof d !== "object") return;
          hasBreakdownPlan = true;
          totalTargetYo += Number(d.yo) || 0;
          totalTargetOm += Number(d.om) || 0;
          totalTargetOs += Number(d.os) || 0;
          totalTargetYt += Number(d.yt) || 0;
        });
      }
    });
  }

  let pembagiVal = 0;
  if (snapshot?.rata2Data?.pembagi) {
    pembagiVal = Number(snapshot.rata2Data.pembagi);
  } else if (snapshot?.dashboardData?.pembagi) {
    pembagiVal = Number(snapshot.dashboardData.pembagi);
  } else if (snapshot?.breakdownRealisasiMap) {
    const firstArea = Object.values(snapshot.breakdownRealisasiMap)[0];
    if (firstArea && typeof firstArea === "object" && (firstArea as any).pembagiTanggal) {
      pembagiVal = Number((firstArea as any).pembagiTanggal);
    }
  } else if (snapshot?.hariKerja) {
    pembagiVal = Number(snapshot.hariKerja);
  }
  if (!pembagiVal && dashboardData?.totalPenjualan && dashboardData?.rataHarian) {
    pembagiVal = Math.round(Number(dashboardData.totalPenjualan) / Number(dashboardData.rataHarian));
  }

  let targetTot = 0;
  let targetYo = 0;
  let targetOm = 0;
  let targetOs = 0;
  let targetYt = 0;

  if (snapshot?.targetTKU) {
    targetTot = Number(snapshot.targetTKU.target) || 0;
    targetYo = Number(snapshot.targetTKU.target_yo) || 0;
    targetOm = Number(snapshot.targetTKU.target_om) || 0;
    targetOs = Number(snapshot.targetTKU.target_os) || 0;
    targetYt = Number(snapshot.targetTKU.target_yt) || 0;
    if (!targetTot && (targetYo || targetOm || targetOs || targetYt)) {
      targetTot = targetYo + targetOm + targetOs + targetYt;
    }
  }
  if (!targetTot && dashboardData?.targetTim) {
    targetTot = Math.round(
      Number(
        dashboardData.targetTim?.rata2 && dashboardData.targetTim.rata2 > 0
          ? dashboardData.targetTim.rata2
          : dashboardData.targetTim?.target || 0
      ) || 0
    );
  }
  if (hasBreakdownPlan) {
    const safeDiv = pembagiVal > 0 ? pembagiVal : 1;
    const planYo = Math.round(totalTargetYo);
    const planOm = Math.round(totalTargetOm);
    const planOs = Math.round(totalTargetOs);
    const planYt = Math.round(totalTargetYt);
    const planSum = planYo + planOm + planOs + planYt;
    const isMonthlyCumulative = planSum > 20000 && pembagiVal > 0;
    if (!targetYo) targetYo = isMonthlyCumulative ? Math.round(planYo / safeDiv) : planYo;
    if (!targetOm) targetOm = isMonthlyCumulative ? Math.round(planOm / safeDiv) : planOm;
    if (!targetOs) targetOs = isMonthlyCumulative ? Math.round(planOs / safeDiv) : planOs;
    if (!targetYt) targetYt = isMonthlyCumulative ? Math.round(planYt / safeDiv) : planYt;
    if (!targetTot) targetTot = targetYo + targetOm + targetOs + targetYt;
  }

  let thnLaluTot = 0;
  let thnLaluYo = 0;
  let thnLaluOm = 0;
  let thnLaluOs = 0;
  let thnLaluYt = 0;
  let salesPerYlThnLalu = 0;
  let jmlYlThnLalu = 10;

  if (snapshot?.targetTKU) {
    thnLaluTot = Number(snapshot.targetTKU.thn_lalu) || 0;
    thnLaluYo = Number(snapshot.targetTKU.thn_lalu_yo) || 0;
    thnLaluOm = Number(snapshot.targetTKU.thn_lalu_om) || 0;
    thnLaluOs = Number(snapshot.targetTKU.thn_lalu_os) || 0;
    thnLaluYt = Number(snapshot.targetTKU.thn_lalu_yt) || 0;
    if (!thnLaluTot && (thnLaluYo || thnLaluOm || thnLaluOs || thnLaluYt)) {
      thnLaluTot = thnLaluYo + thnLaluOm + thnLaluOs + thnLaluYt;
    }
  }

  if (prevYearLookup) {
    if (!thnLaluTot && prevYearLookup.ratarataPenjualanTahunLalu) thnLaluTot = prevYearLookup.ratarataPenjualanTahunLalu;
    if (!thnLaluYo && prevYearLookup.ratarataYOTahunLalu) thnLaluYo = prevYearLookup.ratarataYOTahunLalu;
    if (!thnLaluOm && prevYearLookup.ratarataOMTahunLalu) thnLaluOm = prevYearLookup.ratarataOMTahunLalu;
    if (!thnLaluOs && prevYearLookup.ratarataOSTahunLalu) thnLaluOs = prevYearLookup.ratarataOSTahunLalu;
    if (!thnLaluYt && prevYearLookup.ratarataYTTahunLalu) thnLaluYt = prevYearLookup.ratarataYTTahunLalu;
    if (prevYearLookup.salesPerYLTahunLalu) salesPerYlThnLalu = prevYearLookup.salesPerYLTahunLalu;
    if (prevYearLookup.jumlahYLTahunLalu) jmlYlThnLalu = prevYearLookup.jumlahYLTahunLalu;
  }

  const jmlYlAbsen = Number(dashboardData?.ylAbsen || snapshot?.rata2Data?.absen?.jumlahYL || 0);
  const frekAbsen = Number(dashboardData?.frekuensiAbsen || snapshot?.rata2Data?.absen?.frekuensi || 0);

  let persenRmh = 0;
  let persenTk = 0;
  if (dashboardData?.persenSektor) {
    persenRmh = Number(dashboardData.persenSektor.rmh || 0);
    persenTk = Number(dashboardData.persenSektor.tk || 0);
  } else if (dashboardData?.persenRmh !== undefined) {
    persenRmh = Number(dashboardData.persenRmh || 0);
    persenTk = Number(dashboardData.persenTk || 0);
  }

  const round2 = (val: any) => {
    if (val === null || val === undefined || isNaN(Number(val))) return 0;
    return Number(Number(val).toFixed(2));
  };

  const r2Rows = Array.isArray(snapshot?.rata2Data?.rows) ? snapshot.rata2Data.rows : [];
  const rata2ByArea = new Map<string, any>();
  let r2SumAkm = 0;
  let r2SumYo = 0;
  let r2SumOm = 0;
  let r2SumOs = 0;
  let r2SumYt = 0;
  r2Rows.forEach((r: any) => {
    const a = String(r?.area || "").trim();
    if (a) rata2ByArea.set(a, r);
    r2SumAkm += Number(r?.total) || 0;
    r2SumYo += Number(r?.yo) || 0;
    r2SumOm += Number(r?.om) || 0;
    r2SumOs += Number(r?.os) || 0;
    r2SumYt += Number(r?.yt) || 0;
  });

  const akmPenjualan = Number(dashboardData?.totalPenjualan) || r2SumAkm;
  const rataHarian =
    Number(dashboardData?.rataHarian) ||
    (pembagiVal > 0 && akmPenjualan > 0 ? akmPenjualan / pembagiVal : r2SumYo + r2SumOm + r2SumOs + r2SumYt);
  const rataYo = Number(dashboardData?.rataItem?.YO) || r2SumYo;
  const rataOm = Number(dashboardData?.rataItem?.OM) || r2SumOm;
  const rataOs = Number(dashboardData?.rataItem?.OS) || r2SumOs;
  const rataYt = Number(dashboardData?.rataItem?.YT) || r2SumYt;

  const incomingFields: Record<string, any> = {
    kolomPembagi: round2(pembagiVal),
    akmPenjualan: round2(akmPenjualan),
    ratarataPenjualanYL: round2(rataHarian),
    salesPerYL: round2(Number(dashboardData?.salesPerYl) || (pembagiVal > 0 ? akmPenjualan / (pembagiVal * 10) : 0)),
    jwp: round2(Number(dashboardData?.jwp) || pembagiVal * 10),
    ratarataYO: round2(rataYo),
    ratarataOM: round2(rataOm),
    ratarataOS: round2(rataOs),
    ratarataYT: round2(rataYt),
    akmKembaliBotol: round2(Number(dashboardData?.bbTimRaw) || 0),
    targetRataRataPenjualan: round2(targetTot),
    targetYO: round2(targetYo),
    targetOM: round2(targetOm),
    targetOS: round2(targetOs),
    targetYT: round2(targetYt),
    ratarataPenjualanTahunLalu: round2(thnLaluTot),
    ratarataYOTahunLalu: round2(thnLaluYo),
    ratarataOMTahunLalu: round2(thnLaluOm),
    ratarataOSTahunLalu: round2(thnLaluOs),
    ratarataYTTahunLalu: round2(thnLaluYt),
    salesPerYLTahunLalu: round2(salesPerYlThnLalu),
    jumlahYLTahunLalu: jmlYlThnLalu,
    absen: {
      jumlahYL: jmlYlAbsen,
      frekuensi: frekAbsen,
      ewpPersen: 0,
    },
    kondisiPotensi: {
      persenPJLRumah: persenRmh,
      persenPJLToko: persenTk,
    },
    jumlahArea: 10,
    persenAreaTercover: 100.0,
  };

  const perYlEntries: [string, any][] = [];
  if (dashboardData?.perYL) {
    if (Array.isArray(dashboardData.perYL)) {
      dashboardData.perYL.forEach((item: any) => {
        if (item) perYlEntries.push([item.area || "", item]);
      });
    } else if (typeof dashboardData.perYL === "object") {
      Object.entries(dashboardData.perYL).forEach(([k, v]) => {
        if (v) perYlEntries.push([k, v]);
      });
    }
  }
  const seenAreas = new Set(perYlEntries.map(([k]) => String(k).trim()));
  r2Rows.forEach((r: any) => {
    const a = String(r?.area || "").trim();
    if (a && !seenAreas.has(a)) {
      seenAreas.add(a);
      perYlEntries.push([a, { area: a, nama: r.nama, rata2: r.totalRata2, akumulasi: r.total }]);
    }
  });

  return { incomingFields, perYlEntries, pembagiVal, rata2ByArea };
}

function findPerYlIndex(perYL: any[], targetAreaStr: string, targetNamaStr: string): number {
  if (!Array.isArray(perYL)) return -1;
  let ylIdx = perYL.findIndex((yl: any) => String(yl.area).trim() === targetAreaStr);
  if (ylIdx === -1 && targetNamaStr) {
    ylIdx = perYL.findIndex(
      (yl: any) => cleanYlName(String(yl.nama || "").trim()).toLowerCase() === targetNamaStr
    );
  }
  if (ylIdx === -1 && targetAreaStr) {
    ylIdx = perYL.findIndex((yl: any) => {
      const a1 = parseInt(String(yl.area).replace(/\D/g, ""), 10) || 0;
      const a2 = parseInt(targetAreaStr.replace(/\D/g, ""), 10) || 0;
      return a1 > 0 && a2 > 0 && (a1 === a2 || (a1 > 200 && a1 - 200 === a2) || (a2 > 200 && a2 - 200 === a1));
    });
  }
  return ylIdx;
}

export function applyArchiveFieldsToSalesRecord(
  prevRecord: any,
  yearStr: string,
  monthIndex: number,
  extracted: ReturnType<typeof extractSalesRecordFieldsFromArchive>,
  opts: { allowOverwrite?: boolean; ylList?: any[] } = {}
): { record: any; perYlFilledCount: number } {
  const allowOverwrite = opts.allowOverwrite ?? true;
  const activeMonthKey = SALES_RECORD_MONTHS[monthIndex] || "jan";
  const newD = JSON.parse(
    JSON.stringify(prevRecord && prevRecord.bulanan ? prevRecord : createInitialSalesRecordForYear(yearStr, opts.ylList))
  );

  if (!newD.bulanan) newD.bulanan = {};
  if (!newD.bulanan[activeMonthKey]) {
    newD.bulanan[activeMonthKey] = createEmptySalesRecordMonth();
  }
  if (!Array.isArray(newD.perYL) || newD.perYL.length === 0) {
    newD.perYL = createInitialSalesRecordForYear(yearStr, opts.ylList).perYL;
  }

  const md = newD.bulanan[activeMonthKey];
  const { incomingFields, perYlEntries, pembagiVal, rata2ByArea } = extracted;

  Object.entries(incomingFields).forEach(([k, newVal]) => {
    const curVal = md[k];
    if (typeof newVal === "object" && newVal !== null) {
      if (!md[k] || typeof md[k] !== "object") md[k] = {};
      Object.entries(newVal).forEach(([nestedK, nestedV]) => {
        const curSubVal = md[k][nestedK];
        const isSubZeroOrEmpty = curSubVal === undefined || curSubVal === null || Number(curSubVal) === 0;
        if (isSubZeroOrEmpty || allowOverwrite) {
          if (nestedV !== 0 || isSubZeroOrEmpty) {
            md[k][nestedK] = nestedV;
          }
        }
      });
    } else {
      const isZeroOrEmpty = curVal === undefined || curVal === null || Number(curVal) === 0;
      if (isZeroOrEmpty || allowOverwrite) {
        if (newVal !== 0 || isZeroOrEmpty) {
          md[k] = newVal;
        }
      }
    }
  });

  let perYlFilledCount = 0;
  perYlEntries.forEach(([areaKey, ylInfo]: [string, any]) => {
    const targetAreaStr = String(areaKey || ylInfo?.area || "").trim();
    const targetNamaStr = cleanYlName(String(ylInfo?.nama || "").trim()).toLowerCase();
    const ylIdx = findPerYlIndex(newD.perYL, targetAreaStr, targetNamaStr);

    if (ylIdx >= 0) {
      perYlFilledCount++;
      if (!newD.perYL[ylIdx].penjualan) newD.perYL[ylIdx].penjualan = {};
      if (!newD.perYL[ylIdx].rincian) newD.perYL[ylIdx].rincian = {};
      if (!newD.perYL[ylIdx].rincian[activeMonthKey]) {
        newD.perYL[ylIdx].rincian[activeMonthKey] = { yo: 0, om: 0, os: 0, yt: 0 };
      }

      const curPjl = newD.perYL[ylIdx].penjualan[activeMonthKey];
      const isZeroOrEmpty = curPjl === undefined || curPjl === null || Number(curPjl) === 0;
      const r2Row = rata2ByArea.get(targetAreaStr) || rata2ByArea.get(String(newD.perYL[ylIdx].area || "").trim());
      const rawRata2 = Number(ylInfo?.rata2) || Number(r2Row?.totalRata2) || 0;
      const rawAkm = Number(ylInfo?.akumulasi) || Number(r2Row?.total) || 0;
      const activeDiv = pembagiVal > 0 ? pembagiVal : 31;
      const newPjl =
        rawRata2 > 0
          ? Number(rawRata2.toFixed(2))
          : rawAkm > 0
          ? Number((rawAkm / activeDiv).toFixed(2))
          : 0;

      if (isZeroOrEmpty || allowOverwrite) {
        if (newPjl > 0 || isZeroOrEmpty) {
          newD.perYL[ylIdx].penjualan[activeMonthKey] = newPjl;
        }
        if (r2Row && (Number(r2Row.yo) || Number(r2Row.om) || Number(r2Row.os) || Number(r2Row.yt))) {
          newD.perYL[ylIdx].rincian[activeMonthKey] = {
            yo: Math.round(Number(r2Row.yo) || 0),
            om: Math.round(Number(r2Row.om) || 0),
            os: Math.round(Number(r2Row.os) || 0),
            yt: Math.round(Number(r2Row.yt) || 0),
          };
        } else {
          const rawYo = Number(ylInfo?.yo) || 0;
          const rawOm = Number(ylInfo?.om) || 0;
          const rawOs = Number(ylInfo?.os) || 0;
          const rawYt = Number(ylInfo?.yt) || 0;
          newD.perYL[ylIdx].rincian[activeMonthKey] = {
            yo: rawYo > 1000 ? Math.round(rawYo / activeDiv) : Math.round(rawYo),
            om: rawOm > 1000 ? Math.round(rawOm / activeDiv) : Math.round(rawOm),
            os: rawOs > 1000 ? Math.round(rawOs / activeDiv) : Math.round(rawOs),
            yt: rawYt > 1000 ? Math.round(rawYt / activeDiv) : Math.round(rawYt),
          };
        }
      }
    }
  });

  applySalesRecordAutoCalculations(md, newD.perYL, activeMonthKey);
  return { record: newD, perYlFilledCount };
}
