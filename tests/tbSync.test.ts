import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanTbServerData,
  findDuplicateTbEntry,
  reconcileBkTbState,
  tbMatchYl,
  tbNormNama,
} from "../tbSyncUtils.js";

const SAMPLE_YLS = [
  { yl_id: "Y21000083", nama: "Endang Setiowati" },
  { yl_id: "Y21000099", nama: "Suyik Rahmawati" },
  { yl_id: "Y14000206", nama: "Gusrina" },
];

test("tbNormNama dan tbMatchYl menormalkan nama pelanggan dan mencocokkan YL dengan akurat", () => {
  assert.equal(tbNormNama("Mbk. Evi Jm!"), "mbkevijm");
  assert.equal(tbMatchYl(SAMPLE_YLS, "Area 207 - Endang Setiowati")?.yl_id, "Y21000083");
  assert.equal(tbMatchYl(SAMPLE_YLS, "Y21000099")?.nama, "Suyik Rahmawati");
  assert.equal(tbMatchYl(SAMPLE_YLS, "Suyik")?.yl_id, "Y21000099");
});

test("cleanTbServerData melengkapi yl_id/yl_nama dan menggabungkan duplikat scan/impor + app tanpa menghapus twin batch scan yang sah", () => {
  const db: any = {
    tukarBotol: [
      // Kasus nyata: Mbk evi jm masuk dua kali untuk Endang (scan tanpa yl_id + app tanpa yl_nama), harus jadi 1 baris versi app
      {
        id: "scan1796700000_001",
        ts: 1796700000000,
        tgl: "2026-12-08",
        yl_id: "",
        yl_nama: "Endang Setiowati",
        nama: "Mbk evi jm",
        jml: 250,
        scan: true,
      },
      {
        id: "tb_app_evi_1",
        ts: 1796703600000,
        tgl: "2026-12-08",
        yl_id: "Y21000083",
        yl_nama: "",
        telp: "08123456789",
        nama: "Mbk evi jm",
        jenis: "Biasa",
        jml: 250,
      },
      // Kasus sah: 2 baris kembar dari SATU batch scan yang sama (tidak boleh digabung)
      {
        id: "scan1796800000_001",
        ts: 1796800000001,
        tgl: "2026-12-09",
        yl_id: "Y14000206",
        yl_nama: "Gusrina",
        nama: "Dr Hadi",
        jml: 10,
        scan: true,
      },
      {
        id: "scan1796800000_002",
        ts: 1796800000002,
        tgl: "2026-12-09",
        yl_id: "Y14000206",
        yl_nama: "Gusrina",
        nama: "Dr Hadi",
        jml: 10,
        scan: true,
      },
      // Jumlah botol berbeda di hari yang sama -> tidak boleh digabung
      {
        id: "tb_app_hadi_20",
        ts: 1796805000000,
        tgl: "2026-12-09",
        yl_id: "Y14000206",
        yl_nama: "Gusrina",
        nama: "Dr Hadi",
        jml: 20,
      },
    ],
    tbPlgBaru: [
      { id: "reg1", ts: 1796700000000, tgl: "2026-12-06", yl_id: "", yl_nama: "Suyik Rahmawati", nama: "Mitha", telp: "0811111111" },
    ],
    tbPlgDaftar: [
      { id: "df1", tgl: "2026-12-01", yl_id: "Y21000083", yl_nama: "", nama: "Mbk evi jm" },
    ],
  };

  const res = cleanTbServerData(db, SAMPLE_YLS);
  assert.equal(res.changed, true);
  assert.equal(res.removedDupes, 1);
  assert.equal(db.tukarBotol.length, 4);

  const evi = db.tukarBotol.find((x: any) => x.nama === "Mbk evi jm");
  assert.ok(evi);
  assert.equal(evi.id, "tb_app_evi_1");
  assert.equal(evi.yl_id, "Y21000083");
  assert.equal(evi.yl_nama, "Endang Setiowati");
  assert.equal(evi.telp, "08123456789");
  assert.equal(evi.scan, undefined);

  // Twin scan batch tetap 2 baris + beda jumlah tetap ada
  const hadiRows = db.tukarBotol.filter((x: any) => x.nama === "Dr Hadi");
  assert.equal(hadiRows.length, 3);

  // Backfill yl_id & yl_nama di daftar & plgBaru
  assert.equal(db.tbPlgBaru[0].yl_id, "Y21000099");
  assert.equal(db.tbPlgDaftar[0].yl_nama, "Endang Setiowati");
});

test("findDuplicateTbEntry mendeteksi double-submit 5 menit dan lintas scan/impor, namun meloloskan transaksi wajar terpisah", () => {
  const existing = [
    {
      id: "tb_1",
      ts: 1_700_000_000_000,
      tgl: "2026-12-08",
      yl_id: "Y21000083",
      yl_nama: "Endang Setiowati",
      nama: "Mbk evi jm",
      jml: 250,
    },
    {
      id: "imp2612-01",
      ts: 1_700_000_000_000,
      tgl: "2026-12-06",
      yl_id: "Y14000206",
      yl_nama: "Gusrina",
      nama: "Dr Hadi",
      jml: 5,
      impor: true,
    },
  ];

  // Double tap dalam 2 menit -> duplikat semantik
  const rapidDup = findDuplicateTbEntry(
    existing,
    {
      id: "tb_2",
      ts: 1_700_000_120_000,
      tgl: "2026-12-08",
      yl_id: "Y21000083",
      nama: "Mbk. Evi JM",
      jml: 250,
    },
    SAMPLE_YLS
  );
  assert.equal(rapidDup?.kind, "semantic");
  assert.equal(rapidDup?.entry.id, "tb_1");

  // Lewat 10 menit dari app -> bukan duplikat
  const laterLegit = findDuplicateTbEntry(
    existing,
    {
      id: "tb_3",
      ts: 1_700_000_600_000,
      tgl: "2026-12-08",
      yl_id: "Y21000083",
      nama: "Mbk evi jm",
      jml: 250,
    },
    SAMPLE_YLS
  );
  assert.equal(laterLegit, null);

  // Dari app menimpa entri impor meski beda jam (> 5 menit) -> duplikat semantik
  const importVsApp = findDuplicateTbEntry(
    existing,
    {
      id: "tb_4",
      ts: 1_700_003_600_000,
      tgl: "2026-12-06",
      yl_id: "Y14000206",
      nama: "Dr Hadi",
      jml: 5,
    },
    SAMPLE_YLS
  );
  assert.equal(importVsApp?.kind, "semantic");
  assert.equal(importVsApp?.entry.id, "imp2612-01");

  // Pemilik berbeda tidak boleh dianggap duplikat
  const otherYl = findDuplicateTbEntry(
    existing,
    {
      id: "tb_5",
      ts: 1_700_000_010_000,
      tgl: "2026-12-08",
      yl_id: "Y21000099",
      nama: "Mbk evi jm",
      jml: 250,
    },
    SAMPLE_YLS
  );
  assert.equal(otherYl, null);
});

test("reconcileBkTbState membersihkan entri nyasar lintas YL & data terhapus server, dan mendukung plgBaru non-impor", () => {
  // Endang (Y21000083) sebelumnya punya Mitha (milik Suyik / nyasar dari cache global lama) + 1 data yg sudah dihapus di server
  const currentTb = [
    { id: "evi_1", ts: 1000, tgl: "2026-12-08", nama: "Mbk evi jm", telp: "", alamat: "", jenis: "", jml: 250 },
    { id: "mitha_leak", ts: 900, tgl: "2026-12-06", nama: "Mitha", telp: "", alamat: "", jenis: "", jml: 5 },
    { id: "deleted_srv", ts: 950, tgl: "2026-12-05", yl_id: "Y21000083", nama: "Lama Terhapus", telp: "", alamat: "", jenis: "", jml: 12 },
    // Bulan lama (belum tersinkron) milik Endang tetap dipertahankan
    { id: "aug_own", ts: 500, tgl: "2026-08-10", yl_id: "Y21000083", nama: "Plg Agustus", telp: "", alamat: "", jenis: "", jml: 30 },
    // Bulan lama tapi eksplisit milik YL lain -> tetap dibuang
    { id: "aug_other", ts: 501, tgl: "2026-08-11", yl_id: "Y21000099", nama: "Nyasar Agustus", telp: "", alamat: "", jenis: "", jml: 7 },
  ];

  const mirrorEntries = [
    { id: "evi_1", ts: 1000, tgl: "2026-12-08", yl_id: "Y21000083", nama: "Mbk evi jm", jml: 250 },
    { id: "new_1", ts: 2000, tgl: "2026-12-09", yl_id: "Y21000083", nama: "Bu Sari", jml: 40 },
    // Sedang antre hapus lokal -> tidak boleh muncul lagi
    { id: "pend_del", ts: 2100, tgl: "2026-12-09", yl_id: "Y21000083", nama: "Akan Dihapus", jml: 15 },
    // Entri milik YL lain jika terbawa di mirror -> diabaikan
    { id: "mitha_suyik", ts: 900, tgl: "2026-12-06", yl_id: "Y21000099", nama: "Mitha", jml: 5 },
    // Register pelanggan baru langsung dari app (non-impor) -> harus ikut masuk ke tbReg
    { id: "reg_app_1", type: "reg", ts: 2200, tgl: "2026-12-09", yl_id: "Y21000083", nama: "Ibu Baru", telp: "081234567890", jenis: "FS" },
  ];

  const r1 = reconcileBkTbState({
    currentTb,
    currentTbReg: [],
    mirrorEntries,
    syncedMonths: ["2026-12"],
    pendingDeleteIds: ["pend_del"],
    ylId: "Y21000083",
  });

  assert.equal(r1.changed, true);
  assert.equal(r1.tbChanged, true);
  assert.equal(r1.tbRegChanged, true);
  assert.deepEqual(
    r1.tb.map((x: any) => x.id),
    ["aug_own", "evi_1", "new_1"]
  );
  assert.equal(r1.tbReg.length, 1);
  assert.equal(r1.tbReg[0].id, "reg_app_1");
  assert.equal(r1.tbReg[0].jenis, "FS");

  // Panggilan kedua dengan state yang sudah direkonsiliasi -> changed: false (tidak mengotori dirty flag BK)
  const r2 = reconcileBkTbState({
    currentTb: r1.tb,
    currentTbReg: r1.tbReg,
    mirrorEntries,
    syncedMonths: ["2026-12"],
    pendingDeleteIds: ["pend_del"],
    ylId: "Y21000083",
  });
  assert.equal(r2.changed, false);
});
