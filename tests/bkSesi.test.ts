import test from "node:test";
import assert from "node:assert/strict";
import { createBkService, memoryRepo, sha256 } from "../bkApi.js";
import { createSesiService, cleanJejakPoints, wibDate } from "../bkSesi.js";
import { applySesi, needsSesi, localIso } from "../src/bk/jossSync.js";

const TOKEN = "tokentoken123";
// 2026-12-02 03:00 WIB = 2026-12-01 20:00 UTC (tanggal WIB sudah berbeda dari UTC)
let nowMs = Date.UTC(2026, 11, 1, 20, 0, 0);
const clock = () => nowMs;

function setup() {
  const repo: any = memoryRepo({ yl: [{ yl_id: "YL207", token_hash: sha256(TOKEN), aktif: true }] });
  const bk = createBkService(repo, { now: () => new Date(nowMs) });
  const admin = createSesiService(repo, { now: clock });
  const call = (name: string, extra: any = {}) => (bk as any)[name]({ yl: "YL207", token: TOKEN, ...extra });
  return { repo, bk, admin, call };
}

test("wibDate memakai UTC+7", () => {
  assert.equal(wibDate(Date.UTC(2026, 11, 1, 20, 0, 0)), "2026-12-02");
  assert.equal(wibDate(Date.UTC(2026, 11, 1, 16, 59, 0)), "2026-12-01");
});

test("Belum ada perintah: pull dan sesi mengembalikan sesi null", async () => {
  const { call } = setup();
  assert.equal((await call("sesi")).body.sesi, null);
  assert.equal((await call("pull", { since_op: 0, seragam_v: 0 })).body.sesi, null);
});

test("Admin mulai -> HP menerima lewat sesi, pull, dan bootstrap; mulai ulang tidak menaikkan rev", async () => {
  const { admin, call } = setup();
  const r = await admin.setCommand("YL207", "mulai", "manager");
  assert.equal(r.changed, true);
  const s = (await call("sesi")).body.sesi;
  assert.deepEqual([s.tgl, s.status, s.rev, s.start, s.end], ["2026-12-02", "mulai", 1, nowMs, null]);
  assert.equal((await call("pull", { since_op: 0, seragam_v: 0 })).body.sesi.rev, 1);
  assert.equal((await call("bootstrap")).body.sesi.status, "mulai");
  assert.equal((await admin.setCommand("YL207", "mulai", "manager")).changed, false);
  assert.equal((await call("sesi")).body.sesi.rev, 1);
});

test("Berhenti tanpa mulai tidak berbuat apa-apa; berhenti setelah mulai menaikkan rev; mulai lagi sehari yang sama rev 3", async () => {
  const { admin, call } = setup();
  assert.equal((await admin.setCommand("YL207", "berhenti", "m")).changed, false);
  await admin.setCommand("YL207", "mulai", "m");
  nowMs += 3600_000;
  const b = await admin.setCommand("YL207", "berhenti", "m");
  assert.equal(b.changed, true);
  const s = (await call("sesi")).body.sesi;
  assert.deepEqual([s.status, s.rev, s.end], ["berhenti", 2, nowMs]);
  nowMs += 600_000;
  await admin.setCommand("YL207", "mulai", "m");
  const s3 = (await call("sesi")).body.sesi;
  assert.deepEqual([s3.status, s3.rev, s3.end], ["mulai", 3, null]);
});

test("Konfirmasi HP (ack) tercatat hanya untuk revisi yang cocok", async () => {
  const { admin, call } = setup();
  await admin.setCommand("YL207", "mulai", "m");
  const list0 = await admin.statusList([{ yl_id: "YL207", nama: "Endang", area: "207" }], "2026-12-02");
  assert.equal(list0[0].status, "bekerja");
  assert.equal(list0[0].diterima_hp, false);
  await call("sesi", { sesi_tgl: "2026-12-02", sesi_rev: 99 });
  assert.equal((await admin.statusList([{ yl_id: "YL207" }], "2026-12-02"))[0].diterima_hp, false);
  await call("sesi", { sesi_tgl: "2026-12-02", sesi_rev: 1 });
  const l = (await admin.statusList([{ yl_id: "YL207" }], "2026-12-02"))[0];
  assert.equal(l.diterima_hp, true);
  assert.equal(l.diterima_ms, nowMs);
});

test("Jejak: diterima hanya bila ada sesi di tanggal itu, tanggal dihitung server, duplikat diabaikan, titik buruk ditolak", async () => {
  const { admin, call, repo } = setup();
  const pts = [
    { t: nowMs - 60000, lat: -8.17, lng: 113.7, acc: 12 },
    { t: nowMs - 30000, lat: -8.1701, lng: 113.7002, acc: 20 },
  ];
  // belum ada perintah -> ditolak semua
  let r = (await call("jejak", { points: pts })).body;
  assert.deepEqual([r.ok, r.diterima, r.ditolak], [true, 0, 2]);
  await admin.setCommand("YL207", "mulai", "m");
  r = (await call("jejak", { points: pts })).body;
  assert.deepEqual([r.diterima, r.ditolak], [2, 0]);
  assert.equal(r.sesi.status, "mulai"); // jawaban jejak sekaligus membawa perintah sesi
  await call("jejak", { points: pts }); // kirim ulang
  assert.equal((await repo.listJejak("YL207", "2026-12-02")).length, 2);
  const bad = [
    { t: nowMs - 60000, lat: 0, lng: 0 },
    { t: nowMs - 60000, lat: 95, lng: 113 },
    { t: nowMs - 5 * 24 * 3600_000, lat: -8.1, lng: 113.7 },
    { t: nowMs + 3600_000, lat: -8.1, lng: 113.7 },
    { t: nowMs - 1000, lat: -8.1, lng: 113.7, acc: 500 },
    "x",
  ];
  r = (await call("jejak", { points: bad })).body;
  assert.deepEqual([r.diterima, r.ditolak], [0, 6]);
  const st = (await admin.statusList([{ yl_id: "YL207" }], "2026-12-02"))[0];
  assert.equal(st.titik_terakhir_ms, nowMs - 30000);
});

test("Jejak: maksimal 300 titik per permintaan dan autentikasi wajib", async () => {
  const { admin, bk, call } = setup();
  await admin.setCommand("YL207", "mulai", "m");
  const many = Array.from({ length: 350 }, (_, i) => ({ t: nowMs - 100000 + i * 100, lat: -8.17 + i * 1e-5, lng: 113.7 }));
  const r = (await call("jejak", { points: many })).body;
  assert.deepEqual([r.diterima, r.ditolak], [300, 50]);
  const bad = await (bk as any).jejak({ yl: "YL207", token: "salahsalah", points: [] });
  assert.equal(bad.status, 401);
  const bad2 = await (bk as any).sesi({ yl: "YL207" });
  assert.equal(bad2.status, 400);
});

test("cleanJejakPoints membulatkan koordinat dan akurasi", () => {
  const { rows } = cleanJejakPoints("YL207", [{ t: nowMs, lat: -8.1234567891, lng: 113.9876543219, acc: 12.6 }], nowMs);
  assert.deepEqual([rows[0].lat, rows[0].lng, rows[0].acc], [-8.123457, 113.987654, 13]);
});

test("Sisi HP: applySesi/needsSesi menjalankan perintah, idempoten, dan mengabaikan tanggal lain", () => {
  const today = "2026-12-02";
  const S: any = { days: {} };
  const mulai = { tgl: today, status: "mulai", rev: 1, start: 1000, end: null };
  assert.equal(needsSesi(S, mulai, today), true);
  applySesi(S, mulai, today);
  assert.deepEqual(S.days[today].session, { on: true, start: 1000, end: null });
  assert.equal(needsSesi(S, mulai, today), false);
  const stop = { tgl: today, status: "berhenti", rev: 2, start: 1000, end: 5000 };
  assert.equal(needsSesi(S, stop, today), true);
  applySesi(S, stop, today);
  assert.deepEqual(S.days[today].session, { on: false, start: 1000, end: 5000 });
  assert.equal(needsSesi(S, stop, today), false);
  assert.equal(needsSesi(S, { ...mulai, tgl: "2026-12-01" }, today), false);
  assert.equal(applySesi({ days: {} }, { ...mulai, tgl: "2026-12-01" }, today), false);
  assert.match(localIso(new Date(2026, 11, 2, 8, 0)), /^2026-12-02$/);
});
