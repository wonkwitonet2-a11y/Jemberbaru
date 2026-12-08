import test from "node:test";
import assert from "node:assert/strict";
import { createBkService, memoryRepo, sha256 } from "../bkApi.js";
import { createJadwalService, sanitizeJadwal, jadwalFromState } from "../bkJadwal.js";
import { applyJadwal, needsJadwal } from "../src/bk/jossSync.js";

const TOKEN = "tokentoken123";
let nowMs = Date.UTC(2026, 11, 1, 20, 0, 0);

function setup() {
  const repo: any = memoryRepo({ yl: [{ yl_id: "YL207", token_hash: sha256(TOKEN), aktif: true }] });
  const bk = createBkService(repo, { now: () => new Date(nowMs) });
  const admin = createJadwalService(repo, { now: () => nowMs });
  const call = (name: string, extra: any = {}) => (bk as any)[name]({ yl: "YL207", token: TOKEN, ...extra });
  return { repo, admin, call };
}

test("sanitizeJadwal: menerima pola valid dan menyaring tanggal", () => {
  const r: any = sanitizeJadwal({ cfg: { mode: "genap", span: "pagi_sore" }, skip: { "2026-12-02": true, "2026-12-03": false }, add: { "2026-12-05": true } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { cfg: { mode: "genap", span: "pagi_sore" }, skip: { "2026-12-02": true }, add: { "2026-12-05": true } });
});

test("sanitizeJadwal: default bila cfg kosong, hari kustom diurutkan tanpa duplikat", () => {
  const a: any = sanitizeJadwal({});
  assert.deepEqual(a.value.cfg, { mode: "ganjil", span: "sore_pagi" });
  const b: any = sanitizeJadwal({ cfg: { mode: "ganjil", span: "sore_pagi", days: [5, 1, 1, 3] } });
  assert.deepEqual(b.value.cfg.days, [1, 3, 5]);
});

test("sanitizeJadwal: menolak masukan tidak valid", () => {
  for (const bad of [
    null,
    { cfg: { mode: "acak" } },
    { cfg: { span: "malam" } },
    { cfg: { days: [9] } },
    { cfg: { days: "1,3" } },
    { skip: { "bukan-tanggal": true } },
    { add: { "2026-13-45": true } },
    { skip: [] },
  ]) {
    assert.equal((sanitizeJadwal(bad as any) as any).ok, false, JSON.stringify(bad));
  }
});

test("Belum ada jadwal: HP menerima jadwal null; admin mendapat cadangan dari state BK", async () => {
  const { admin, call } = setup();
  assert.equal((await call("sesi")).body.jadwal, null);
  assert.equal((await call("pull", { since_op: 0, seragam_v: 0 })).body.jadwal, null);
  const fb: any = await admin.getForAdmin("YL207", { bdCfg: { mode: "center", span: "pagi_sore" }, bdSkip: { "2026-12-04": true }, bdAdd: {} });
  assert.deepEqual([fb.rev, fb.dariBk, fb.cfg.mode, fb.cfg.span, fb.skip["2026-12-04"]], [0, true, "center", "pagi_sore", true]);
  assert.equal((jadwalFromState(null) as any).cfg.mode, "ganjil");
});

test("Admin simpan -> rev naik, HP menerima lewat sesi, pull, dan bootstrap", async () => {
  const { admin, call } = setup();
  const r1: any = await admin.save("YL207", { cfg: { mode: "genap", span: "pagi_sore" }, skip: {}, add: { "2026-12-05": true } }, "manager");
  assert.equal(r1.ok, true);
  assert.equal(r1.jadwal.rev, 1);
  const r2: any = await admin.save("YL207", { cfg: { mode: "center", span: "sore_pagi" }, skip: { "2026-12-07": true }, add: {} }, "manager");
  assert.equal(r2.jadwal.rev, 2);
  assert.equal(r2.prev.rev, 1);
  for (const [name, extra] of [["sesi", {}], ["pull", { since_op: 0, seragam_v: 0 }], ["bootstrap", {}]] as any) {
    const j = (await call(name, extra)).body.jadwal;
    assert.equal(j.rev, 2, name);
    assert.equal(j.cfg.mode, "center", name);
    assert.deepEqual(j.skip, { "2026-12-07": true }, name);
  }
});

test("Simpan dengan masukan salah ditolak dan tidak mengubah jadwal", async () => {
  const { admin, call } = setup();
  await admin.save("YL207", { cfg: { mode: "ganjil", span: "sore_pagi" } }, "manager");
  const bad: any = await admin.save("YL207", { cfg: { mode: "ngawur" } }, "manager");
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "invalid_input");
  assert.equal((await call("sesi")).body.jadwal.rev, 1);
});

test("Tabel bk_jadwal belum ada: sinkron lain tetap jalan (jadwal null)", async () => {
  const { repo, call } = setup();
  repo.getJadwal = async () => {
    const e: any = new Error('relation "bk_jadwal" does not exist');
    e.code = "42P01";
    throw e;
  };
  const r = await call("sesi");
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.jadwal, null);
});

test("Jadwal satu YL tidak bocor ke YL lain", async () => {
  const { repo, admin } = setup();
  await admin.save("YL208", { cfg: { mode: "genap", span: "sore_pagi" } }, "manager");
  assert.equal(await repo.getJadwal("YL207"), null);
  assert.equal((await repo.getJadwal("YL208")).cfg.mode, "genap");
});

test("needsJadwal / applyJadwal: menimpa pengaturan HP, idempoten, null tidak mengubah apa pun", () => {
  const jadwal = { rev: 3, cfg: { mode: "genap", span: "pagi_sore" }, skip: { "2026-12-02": true }, add: { "2026-12-05": true } };
  const S: any = { bdCfg: { mode: "ganjil", span: "sore_pagi" }, bdSkip: { "2026-11-02": true }, bdAdd: {} };
  assert.equal(needsJadwal(S, jadwal), true);
  assert.equal(applyJadwal(S, jadwal), true);
  assert.deepEqual(S.bdCfg, { mode: "genap", span: "pagi_sore" });
  assert.deepEqual(S.bdSkip, { "2026-12-02": true });
  assert.deepEqual(S.bdAdd, { "2026-12-05": true });
  assert.equal(needsJadwal(S, jadwal), false);
  const before = JSON.stringify(S);
  assert.equal(applyJadwal(S, null), false);
  assert.equal(needsJadwal(S, null), false);
  assert.equal(JSON.stringify(S), before);
  // salinan, bukan referensi: mengubah state tidak mengubah jadwal sumber
  S.bdSkip["2026-12-09"] = true;
  assert.deepEqual(jadwal.skip, { "2026-12-02": true });
});

test("needsJadwal: urutan kunci tidak berpengaruh, days null sama dengan tanpa days", () => {
  const jadwal = { rev: 1, cfg: { mode: "ganjil", span: "sore_pagi" }, skip: { "2026-12-02": true, "2026-12-04": true }, add: {} };
  const S: any = { bdCfg: { mode: "ganjil", span: "sore_pagi", days: null }, bdSkip: { "2026-12-04": true, "2026-12-02": true }, bdAdd: {} };
  assert.equal(needsJadwal(S, jadwal), false);
});

test("saveAll / getGlobal: satu jadwal berlaku otomatis ke seluruh YL aktif", async () => {
  const repo: any = memoryRepo({
    yl: [
      { yl_id: "YL201", token_hash: sha256(TOKEN), aktif: true },
      { yl_id: "YL202", token_hash: sha256(TOKEN), aktif: true },
      { yl_id: "YL203", token_hash: sha256(TOKEN), aktif: true },
    ],
  });
  const admin = createJadwalService(repo, { now: () => nowMs });
  const fb: any = await admin.getGlobal(["YL201", "YL202", "YL203"], { bdCfg: { mode: "center", span: "sore_pagi" } });
  assert.equal(fb.dariBk, true);
  assert.equal(fb.cfg.mode, "center");

  const r: any = await admin.saveAll(
    ["YL201", "YL202", "YL203", "YL201"],
    { cfg: { mode: "genap", span: "pagi_sore" }, skip: { "2026-12-10": true }, add: { "2026-12-11": true } },
    "manager"
  );
  assert.equal(r.ok, true);
  assert.equal(r.count, 3);
  assert.equal(r.jadwal.cfg.mode, "genap");

  for (const id of ["YL201", "YL202", "YL203"]) {
    const j: any = await admin.jadwalForYl(id);
    assert.equal(j.rev, 1);
    assert.equal(j.cfg.mode, "genap");
    assert.equal(j.cfg.span, "pagi_sore");
    assert.deepEqual(j.skip, { "2026-12-10": true });
    assert.deepEqual(j.add, { "2026-12-11": true });
  }
  const glob: any = await admin.getGlobal(["YL201", "YL202", "YL203"]);
  assert.equal(glob.cfg.mode, "genap");
  assert.equal(Boolean(glob.dariBk), false);
});
