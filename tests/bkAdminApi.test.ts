import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import {
  createMemoryBkAdminRepo,
  createFailRateLimiter,
  mountBkAdminApi,
  syncBkMastersForDb,
  buildBkMasterDataForYl,
  hashToken,
  MEMORY_MODE_WARNING,
} from "../bkAdminApi.js";
import { mountBkApi } from "../bkApi.js";

async function startTestApp({ pin = "4321", seed = {}, maxAttempts = 3, getJossDb = undefined, withBkApi = false }: any = {}) {
  const app = express();
  const repo = createMemoryBkAdminRepo(seed);
  const rateLimiter = createFailRateLimiter({ maxAttempts, windowMs: 60_000 });
  const mounted = await mountBkAdminApi(app, express, {
    repo,
    getManagerPin: async () => pin,
    getJossDb,
    rateLimiter,
  });
  if (withBkApi) {
    mountBkApi(app, express, { repo: mounted.bkApiRepo });
  }

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method: string, path: string, body?: any, headers: Record<string, string> = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  return {
    repo,
    mounted,
    req,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test("Autentikasi: PIN salah ditolak (401), role YL ditolak (403), PIN benar diterima", async () => {
  const ctx = await startTestApp({ pin: "9876" });
  try {
    // 1. Tanpa header -> 401
    const rNoAuth = await ctx.req("GET", "/api/bk-admin/yl");
    assert.equal(rNoAuth.status, 401);
    assert.equal(rNoAuth.json.ok, false);

    // 2. Role YL -> 403
    const rYl = await ctx.req("GET", "/api/bk-admin/yl", undefined, {
      "x-joss-role": "yl",
      "x-joss-pin": "9876",
    });
    assert.equal(rYl.status, 403);
    assert.equal(rYl.json.code, "forbidden");

    // 3. PIN salah -> 401 dan tidak membocorkan PIN
    const rWrongPin = await ctx.req("GET", "/api/bk-admin/yl", undefined, {
      "x-joss-role": "manager",
      "x-joss-pin": "0000",
    });
    assert.equal(rWrongPin.status, 401);
    assert.equal(rWrongPin.json.code, "invalid_pin");
    assert.ok(!JSON.stringify(rWrongPin.json).includes("9876"));

    // 4. PIN benar -> 200 dengan peringatan mode memori
    const rOk = await ctx.req("GET", "/api/bk-admin/yl", undefined, {
      "x-joss-role": "manager",
      "x-joss-pin": "9876",
    });
    assert.equal(rOk.status, 200);
    assert.equal(rOk.json.ok, true);
    assert.equal(rOk.json.mode, "memory");
    assert.equal(rOk.json.warning, MEMORY_MODE_WARNING);
  } finally {
    await ctx.close();
  }
});

test("Rate limiter: memblokir IP setelah melebihi batas percobaan PIN gagal (429)", async () => {
  const ctx = await startTestApp({ pin: "5555", maxAttempts: 3 });
  try {
    for (let i = 0; i < 3; i++) {
      const r = await ctx.req("GET", "/api/bk-admin/yl", undefined, {
        "x-joss-role": "manager",
        "x-joss-pin": "1111",
      });
      assert.equal(r.status, 401);
    }

    // Percobaan ke-4 meski pakai PIN benar tetap diblokir (429)
    const rBlocked = await ctx.req("GET", "/api/bk-admin/yl", undefined, {
      "x-joss-role": "manager",
      "x-joss-pin": "5555",
    });
    assert.equal(rBlocked.status, 429);
    assert.equal(rBlocked.json.code, "rate_limited");
  } finally {
    await ctx.close();
  }
});

test("Pendaftaran YL, reset token, dan aktif/nonaktif: token tampil sekali & hanya hash tersimpan", async () => {
  const ctx = await startTestApp({ pin: "1111" });
  const headers = { "x-joss-role": "manager", "x-joss-pin": "1111" };
  try {
    // 1. Daftar YL baru
    const rCreate = await ctx.req(
      "POST",
      "/api/bk-admin/yl",
      { yl_id: "Y21000083", nama: "Endang Setiowati", area: "207" },
      headers
    );
    assert.equal(rCreate.status, 201);
    assert.equal(rCreate.json.ok, true);
    assert.equal(rCreate.json.created, true);
    const token1 = rCreate.json.token;
    assert.equal(typeof token1, "string");
    assert.ok(token1.length >= 12, "Token harus >= 12 karakter");

    // Pastikan repo hanya menyimpan SHA-256 hash, bukan plaintext token
    const dump1 = ctx.repo._dump();
    assert.equal(dump1.yl.length, 1);
    assert.equal(dump1.yl[0].token_hash, hashToken(token1));
    assert.notEqual(dump1.yl[0].token_hash, token1);
    assert.ok(!("tku_id" in dump1.yl[0]), "Kolom tku_id tidak boleh ada");

    // Log tercatat tanpa token
    assert.equal(dump1.logs.length, 1);
    assert.equal(dump1.logs[0].aksi, "daftar_yl");
    assert.ok(!JSON.stringify(dump1.logs[0]).includes(token1));

    // 2. Update nama/area tidak mengembalikan ulang token lama
    const rUpdate = await ctx.req(
      "POST",
      "/api/bk-admin/yl",
      { yl_id: "Y21000083", nama: "Endang S.", area: "207" },
      headers
    );
    assert.equal(rUpdate.status, 200);
    assert.equal(rUpdate.json.created, false);
    assert.equal(rUpdate.json.token, undefined);

    // 3. GET /yl tidak membocorkan token_hash
    const rList = await ctx.req("GET", "/api/bk-admin/yl", undefined, headers);
    assert.equal(rList.status, 200);
    assert.equal(rList.json.items.length, 1);
    assert.equal(rList.json.items[0].nama, "Endang S.");
    assert.equal(rList.json.items[0].token_hash, undefined);

    // 4. Reset token -> menghasilkan token baru & hash berubah
    const rReset = await ctx.req("POST", "/api/bk-admin/yl/Y21000083/token", {}, headers);
    assert.equal(rReset.status, 200);
    const token2 = rReset.json.token;
    assert.ok(typeof token2 === "string" && token2.length >= 12);
    assert.notEqual(token2, token1);
    const dump2 = ctx.repo._dump();
    assert.equal(dump2.yl[0].token_hash, hashToken(token2));

    // 5. Nonaktifkan YL
    const rAktif = await ctx.req("POST", "/api/bk-admin/yl/Y21000083/aktif", { aktif: false }, headers);
    assert.equal(rAktif.status, 200);
    assert.equal(rAktif.json.aktif, false);

    // Log mencatat semua aksi
    assert.equal(ctx.repo._dump().logs.length, 4);
  } finally {
    await ctx.close();
  }
});

test("State, rekap, dan riwayat koreksi YL + stub 501 untuk tahap lanjutan", async () => {
  const ymNow = new Date().toISOString().slice(0, 7);
  const ctx = await startTestApp({
    pin: "2222",
    seed: {
      yl: [{ yl_id: "Y201", nama: "Gusrina", area: "201", token_hash: "abc", aktif: true }],
      states: [
        {
          yl_id: "Y201",
          rev: 3,
          applied_op: 10,
          updated_at: "2026-11-28T05:00:00Z",
          data: { customers: [{ id: "c1", nama: "Ibu Sari" }], days: {} },
        },
      ],
      rekap: [
        { yl_id: "Y201", ym: ymNow, plg: 42, rk: 30, ra: 28, rb: 25, pjl: { Rumah: { YO: 120 } } },
        { yl_id: "Y201", ym: "2026-01", plg: 35, rk: 25, ra: 22, rb: 20, pjl: { Rumah: { YO: 100 } } },
      ],
      koreksi: [
        { id: 9, yl_id: "Y201", tgl: "2026-11-20", sesi: "Pagi", cust_id: "c1", field: "tx.YO", value: 5, old_value: 3, oleh: "manager", created_at: "2026-11-20T08:00:00Z" },
        { id: 12, yl_id: "Y201", tgl: "2026-11-25", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 2, old_value: 1, oleh: "manager", created_at: "2026-11-25T09:00:00Z" },
      ],
    },
  });
  const headers = { "x-joss-role": "manager", "x-joss-pin": "2222" };
  try {
    // Daftar YL menampilkan pending count (id > 10 => 1) & rekap bulan berjalan
    const rList = await ctx.req("GET", "/api/bk-admin/yl", undefined, headers);
    assert.equal(rList.status, 200);
    assert.equal(rList.json.items[0].jumlah_koreksi_menunggu, 1);
    assert.equal(rList.json.items[0].rekap_bulan_ini.plg, 42);

    // State + pending koreksi
    const rState = await ctx.req("GET", "/api/bk-admin/yl/Y201/state", undefined, headers);
    assert.equal(rState.status, 200);
    assert.equal(rState.json.rev, 3);
    assert.equal(rState.json.pending_koreksi.length, 1);
    assert.equal(rState.json.pending_koreksi[0].id, 12);

    // Rekap urut terbaru dulu
    const rRekap = await ctx.req("GET", "/api/bk-admin/yl/Y201/rekap", undefined, headers);
    assert.equal(rRekap.status, 200);
    assert.equal(rRekap.json.items.length, 2);
    assert.equal(rRekap.json.items[0].ym, ymNow);

    // Riwayat koreksi terbaru dulu + status
    const rKor = await ctx.req("GET", "/api/bk-admin/yl/Y201/koreksi?limit=10&offset=0", undefined, headers);
    assert.equal(rKor.status, 200);
    assert.equal(rKor.json.total, 2);
    assert.equal(rKor.json.items[0].id, 12);
    assert.equal(rKor.json.items[0].status, "menunggu");
    assert.equal(rKor.json.items[1].id, 9);
    assert.equal(rKor.json.items[1].status, "diterapkan");

    // YL tidak ada -> 404
    const rMissing = await ctx.req("GET", "/api/bk-admin/yl/TIDAK_ADA/state", undefined, headers);
    assert.equal(rMissing.status, 404);

    // Semua endpoint Tahap A-E sudah aktif (validasi input kosong -> 400)
    assert.equal((await ctx.req("POST", "/api/bk-admin/koreksi", {}, headers)).status, 400);
    assert.equal((await ctx.req("PUT", "/api/bk-admin/seragam", {}, headers)).status, 400);
    assert.equal((await ctx.req("PUT", "/api/bk-admin/master/Y201", {}, headers)).status, 400);
  } finally {
    await ctx.close();
  }
});

test("Koreksi transaksi: validasi ketat input, tolak tanggal/sesi/pelanggan tidak ada, dan catat log server", async () => {
  const ctx = await startTestApp({
    pin: "7777",
    seed: {
      yl: [{ yl_id: "Y207", nama: "Endang Setiowati", area: "207", token_hash: "h1", aktif: true }],
      states: [
        {
          yl_id: "Y207",
          rev: 1,
          applied_op: 0,
          updated_at: "2026-11-20T10:00:00Z",
          data: {
            customers: [
              { id: "c1", name: "Ibu Ani", block: "Jumat Sore", inst: false, active: true },
              { id: "c2", name: "Ibu Budi", block: "Sabtu Pagi", inst: false, active: true },
            ],
            days: {
              "2026-11-20": {
                // 2026-11-20 adalah hari Jumat
                sv: {
                  Sore: {
                    at: 1763632800000,
                    data: {
                      tx: {
                        c1: { OM: 10, OS: 0, YO: 5, YT: 0, st: "" },
                      },
                      ib: [],
                    },
                  },
                },
              },
            },
          },
        },
      ],
    },
  });
  const headers = { "x-joss-role": "manager", "x-joss-pin": "7777" };

  try {
    // 1. Role YL ditolak (403)
    const rYl = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 20 },
      { "x-joss-role": "yl", "x-joss-pin": "7777" }
    );
    assert.equal(rYl.status, 403);

    // 2. YL tidak ada -> 404
    const rNoYl = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y999", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 20 },
      headers
    );
    assert.equal(rNoYl.status, 404);

    // 3. Tanggal kalender invalid (2026-02-30), sesi salah, field tidak didukung
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-02-30", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 20 }, headers)).status,
      400
    );
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-11-20", sesi: "Malam", cust_id: "c1", field: "tx.OM", value: 20 }, headers)).status,
      400
    );
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.m", value: "catatan" }, headers)).status,
      400
    );

    // 4. Nilai tx.* tidak valid (negatif, pecahan, teks) dan st tidak valid ('x', 'Z')
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: -1 }, headers)).status,
      400
    );
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 1.5 }, headers)).status,
      400
    );
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "st", value: "x" }, headers)).status,
      400
    );
    assert.equal(
      (await ctx.req("POST", "/api/bk-admin/koreksi", { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "st", value: "Z" }, headers)).status,
      400
    );

    // 5. Tanggal, sesi, atau pelanggan tidak ada di salinan BK terakhir -> ditolak (400)
    const rMissingDate = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y207", tgl: "2026-11-21", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 20 },
      headers
    );
    assert.equal(rMissingDate.status, 400);
    assert.equal(rMissingDate.json.code, "date_not_found");

    const rMissingSesi = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y207", tgl: "2026-11-20", sesi: "Pagi", cust_id: "c1", field: "tx.OM", value: 20 },
      headers
    );
    assert.equal(rMissingSesi.status, 400);
    assert.equal(rMissingSesi.json.code, "sesi_not_found");

    const rMissingCust = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c_tidak_ada", field: "tx.OM", value: 20 },
      headers
    );
    assert.equal(rMissingCust.status, 400);
    assert.equal(rMissingCust.json.code, "customer_not_found");

    const rWrongBlock = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c2", field: "tx.OM", value: 20 },
      headers
    );
    assert.equal(rWrongBlock.status, 400);
    assert.equal(rWrongBlock.json.code, "customer_not_in_session");

    // 6. Koreksi valid tx.OM (10 -> 20) + server isi created_at + log tercatat
    const rOk = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      {
        yl: "Y207",
        tgl: "2026-11-20",
        sesi: "Sore",
        cust_id: "c1",
        field: "tx.OM",
        value: 20,
        old_value: 10,
        oleh: "Manajer A",
        created_at: "1999-01-01T00:00:00Z", // harus diabaikan oleh server
      },
      headers
    );
    assert.equal(rOk.status, 201);
    assert.equal(rOk.json.ok, true);
    assert.equal(rOk.json.koreksi.value, 20);
    assert.equal(rOk.json.koreksi.old_value, 10);
    assert.equal(rOk.json.koreksi.status, "menunggu");
    assert.ok(!String(rOk.json.koreksi.created_at).startsWith("1999"));

    // 7. Koreksi valid st ("X" dan kosong "")
    for (const stVal of ["X", "-", "N", ""]) {
      const rSt = await ctx.req(
        "POST",
        "/api/bk-admin/koreksi",
        { yl: "Y207", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "st", value: stVal, old_value: "" },
        headers
      );
      assert.equal(rSt.status, 201);
      assert.equal(rSt.json.koreksi.value, stVal);
    }

    // Audit log tercatat
    const dump = ctx.repo._dump();
    assert.equal(dump.logs.length, 5);
    assert.equal(dump.logs[0].aksi, "koreksi");
    assert.equal(dump.logs[0].yl_id, "Y207");
    assert.equal(dump.logs[0].detail.value, 20);
  } finally {
    await ctx.close();
  }
});

test("Skenario koreksi lalu BK pull+push: need_pull melindungi koreksi dan status berubah diterapkan/dilewati", async () => {
  const ctx = await startTestApp({
    pin: "3333",
    seed: {
      yl: [{ yl_id: "Y21000083", nama: "Endang Setiowati", area: "207", token_hash: "tok", aktif: true }],
      states: [
        {
          yl_id: "Y21000083",
          rev: 1,
          applied_op: 0,
          updated_at: "2026-11-20T09:00:00Z",
          data: {
            customers: [{ id: "c1", name: "Ibu X", block: "Jumat Sore", inst: false, active: true }],
            days: {
              "2026-11-20": {
                sv: {
                  Sore: {
                    at: 1763629200000,
                    data: { tx: { c1: { OM: 10, OS: 0, YO: 0, YT: 0, st: "" } }, ib: [] },
                  },
                },
              },
            },
          },
        },
      ],
    },
  });
  const headers = { "x-joss-role": "manager", "x-joss-pin": "3333" };

  try {
    // 1. Admin koreksi OM 10 -> 20
    const rKor = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y21000083", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.OM", value: 20, old_value: 10, oleh: "Admin" },
      headers
    );
    assert.equal(rKor.status, 201);
    const korId = rKor.json.koreksi.id;

    // 2. Cek sebelum BK online: status menunggu
    const rStateBefore = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/state", undefined, headers);
    assert.equal(rStateBefore.json.pending_koreksi.length, 1);
    assert.equal(rStateBefore.json.pending_koreksi[0].id, korId);

    const rHistBefore = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/koreksi", undefined, headers);
    assert.equal(rHistBefore.json.items[0].status, "menunggu");

    // 3. Simulasi kontrak sinkronisasi BK (pull + proteksi need_pull + push):
    // Jika BK push tanpa menarik koreksi terbaru (base_rev <= server_rev dan masih ada koreksi > applied_op),
    // server sinkron wajib menolak dengan need_pull agar nilai OM=20 tidak tertimpa nilai lama OM=10.
    const dump = ctx.repo._dump();
    const serverState = dump.states.find((s: any) => s.yl_id === "Y21000083")!;
    const pendingOps = dump.koreksi.filter((k: any) => k.yl_id === "Y21000083" && k.id > serverState.applied_op);

    const simulateBkPush = (clientBaseRev: number, clientAppliedOp: number, clientData: any) => {
      const hasUnpulledKoreksi = dump.koreksi.some((k: any) => k.yl_id === "Y21000083" && k.id > clientAppliedOp);
      if (clientBaseRev < serverState.rev || hasUnpulledKoreksi) {
        return { ok: false, status: 409, code: "need_pull" };
      }
      serverState.rev += 1;
      serverState.applied_op = clientAppliedOp;
      serverState.updated_at = new Date().toISOString();
      serverState.data = clientData;
      return { ok: true, status: 200, rev: serverState.rev };
    };

    // Push lama (applied_op masih 0) ditolak need_pull!
    const stalePush = simulateBkPush(1, 0, JSON.parse(JSON.stringify(serverState.data)));
    assert.equal(stalePush.ok, false);
    assert.equal(stalePush.code, "need_pull");

    // BK melakukan pull -> menerapkan koreksi ke salinan lokal -> push rev baru + applied_op = korId
    const localData = JSON.parse(JSON.stringify(serverState.data));
    for (const op of pendingOps) {
      if (op.field === "tx.OM") {
        localData.days[op.tgl].sv[op.sesi].data.tx[op.cust_id].OM = op.value;
      }
    }
    const freshPush = simulateBkPush(serverState.rev, korId, localData);
    assert.equal(freshPush.ok, true);
    assert.equal(freshPush.rev, 2);

    // 4. Cek di Joss setelah BK sinkron: pending habis & status berubah menjadi "diterapkan"
    const rStateAfter = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/state", undefined, headers);
    assert.equal(rStateAfter.json.rev, 2);
    assert.equal(rStateAfter.json.applied_op, korId);
    assert.equal(rStateAfter.json.pending_koreksi.length, 0);
    assert.equal(rStateAfter.json.data.days["2026-11-20"].sv.Sore.data.tx.c1.OM, 20);

    const rHistAfter = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/koreksi", undefined, headers);
    assert.equal(rHistAfter.json.items[0].status, "diterapkan");

    // 5. Cek status "dilewati" jika sebuah op tercatat dilewati di state
    const rKorSkip = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      { yl: "Y21000083", tgl: "2026-11-20", sesi: "Sore", cust_id: "c1", field: "tx.OS", value: 3, old_value: 0 },
      headers
    );
    const skipId = rKorSkip.json.koreksi.id;
    serverState.applied_op = skipId;
    serverState.data._skippedOps = [skipId];

    const rHistSkipped = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/koreksi", undefined, headers);
    const skippedRow = rHistSkipped.json.items.find((x: any) => x.id === skipId);
    assert.equal(skippedRow.status, "dilewati");
  } finally {
    await ctx.close();
  }
});

test("Master Joss ke BK (PUT /master/:id): pemetaan lengkap, bebas rahasia PIN/NIK, rev hanya naik bila isi berubah, dan auto-sync LHPP", async () => {
  const jossDb: any = {
    motivasi: { tkuName: "DP Jember 1" },
    ylList: [
      {
        area: "201",
        nama: "201 Gusrina",
        pin: "201",
        nik: "3509000001",
        foto: "data:image/png;base64,AAA",
        kodeYl: "Y201",
        status: "Aktif",
      },
      {
        area: "207",
        nama: "207 Endang Setiowati",
        pin: "207",
        nik: "3509000007",
        tglLahir: "1985-05-05",
        foto: "data:image/png;base64,BBB",
        kodeYl: "Y21000083",
        status: "Aktif",
        tanggalMasuk: "2021-01-25",
      },
    ],
    targetYLByMonth: {
      "2026-11": {
        "207": { target: 250, bln_lalu: 230, thn_lalu: 210, e6: 22 },
      },
    },
    breakdownPlan: {
      "2026-11": {
        "207": {
          pembagiTanggal: 24,
          days: {
            "20": { yo: 180, om: 30, os: 20, yt: 10 },
          },
        },
      },
    },
    breakdownRealisasi: {
      "2026-11": {
        "207": {
          pembagiTanggal: 24,
          days: {
            "20": { yo: 175, om: 25, os: 15, yt: 10 },
          },
        },
      },
    },
    transactions: [
      {
        tanggal: "2026-11-20",
        area: "207",
        nama: "207 - Endang Setiowati",
        tot_yo: 175,
        tot_om: 25,
        tot_os: 15,
        tot_yt: 10,
        bb_yo: 5,
        bb_om: 2,
        bb_os: 0,
        bb_yt: 1,
      },
    ],
    lhppPdm: {
      "2026-11-20": {
        "207": {
          pdmSebelum: { yo: 180, om: 27, os: 15, yt: 11 },
          bb: { yo: 5, om: 2, os: 0, yt: 1 },
          pdmHariIni: { yo: 185, om: 25, os: 15, yt: 10 },
        },
      },
    },
  };

  const ctx = await startTestApp({
    pin: "5555",
    getJossDb: async () => jossDb,
    seed: {
      yl: [
        { yl_id: "Y201", nama: "Gusrina", area: "201", token_hash: "h201", aktif: true },
        { yl_id: "Y21000083", nama: "Endang Setiowati", area: "207", token_hash: "h207", aktif: true },
      ],
    },
  });
  const headers = { "x-joss-role": "manager", "x-joss-pin": "5555" };

  try {
    // 1. Role YL tetap ditolak (403)
    const rYlForbidden = await ctx.req(
      "PUT",
      "/api/bk-admin/master/Y21000083",
      { bulan: "2026-11" },
      { "x-joss-role": "yl", "x-joss-pin": "207" }
    );
    assert.equal(rYlForbidden.status, 403);

    // 2. Tolak penyisipan kunci sensitif jika dikirim langsung ke API
    const rSecret = await ctx.req(
      "PUT",
      "/api/bk-admin/master/Y21000083",
      { data: { bulan: "2026-11", profil: { yl_id: "Y21000083", pin: "207" } } },
      headers
    );
    assert.equal(rSecret.status, 400);
    assert.equal(rSecret.json.code, "forbidden_field");

    // 3. Simpan pertama kali dari data Joss -> rev = 1, changed = true, tanpa field rahasia
    const rPut1 = await ctx.req("PUT", "/api/bk-admin/master/Y21000083", { bulan: "2026-11", oleh: "Manager" }, headers);
    assert.equal(rPut1.status, 200);
    assert.equal(rPut1.json.ok, true);
    assert.equal(rPut1.json.changed, true);
    assert.equal(rPut1.json.rev, 1);

    const mData = rPut1.json.data;
    assert.equal(mData.bulan, "2026-11");
    assert.equal(mData.profil.nama, "Endang Setiowati");
    assert.equal(mData.profil.area, "207");
    assert.equal(mData.profil.tku, "DP Jember 1");
    assert.equal(mData.target.target, 250);
    assert.equal(mData.target.pembagi, 24);
    assert.equal(mData.breakdown.total.sum, 475);
    assert.equal(mData.realisasi.total.sum, 225);
    assert.equal(mData.terjual_asli.days["2026-11-20"].YO, 175);
    assert.equal(mData.bb.total.sum, 8);
    assert.equal(mData.pdm_sebelum.days["2026-11-20"].YO, 180);
    assert.equal(mData.pdm_hari_ini.days["2026-11-20"].YO, 185);
    assert.equal(mData.pdm_hari_ini.prev, null);

    const serialized = JSON.stringify(mData);
    assert.ok(!serialized.includes("3509000007"));
    assert.ok(!serialized.includes("data:image"));
    assert.equal((mData.profil as any).pin, undefined);
    assert.equal((mData.profil as any).nik, undefined);

    // 4. Kirim ulang dengan isi identik -> changed = false, rev tetap 1
    const rPutSame = await ctx.req("PUT", "/api/bk-admin/master/Y21000083", { bulan: "2026-11", oleh: "Manager" }, headers);
    assert.equal(rPutSame.status, 200);
    assert.equal(rPutSame.json.changed, false);
    assert.equal(rPutSame.json.rev, 1);

    // 5. GET /yl/:id/master mengembalikan rev=1 & data yang sama
    const rGet = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/master", undefined, headers);
    assert.equal(rGet.status, 200);
    assert.equal(rGet.json.rev, 1);
    assert.equal(rGet.json.data.realisasi.total.sum, 225);

    // 6. Simulasi simpan LHPP tanggal 2026-11-21 untuk area 207 -> auto-sync menaikkan rev ke 2 hanya untuk Y21000083
    jossDb.lhppPdm["2026-11-21"] = {
      "207": {
        pdmSebelum: { yo: 185, om: 25, os: 15, yt: 10 },
        bb: { yo: 10, om: 0, os: 0, yt: 0 },
        pdmHariIni: { yo: 190, om: 25, os: 15, yt: 10 },
      },
    };
    const syncRes = await syncBkMastersForDb(ctx.repo, jossDb, {
      bulan: "2026-11",
      areas: ["207"],
      oleh: "auto_lhpp",
    });
    assert.equal(syncRes.synced, 1);
    assert.equal(syncRes.changed, 1);

    const rGetAfter = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/master", undefined, headers);
    assert.equal(rGetAfter.json.rev, 2);
    assert.equal(rGetAfter.json.data.terjual_asli.days["2026-11-21"].YO, 175);
    assert.equal(rGetAfter.json.data.bb.total.YO, 15);
    assert.equal(rGetAfter.json.data.pdm_sebelum.days["2026-11-21"].YO, 185);
    assert.equal(rGetAfter.json.data.pdm_hari_ini.days["2026-11-21"].YO, 190);

    const rGetOther = await ctx.req("GET", "/api/bk-admin/yl/Y201/master", undefined, headers);
    assert.equal(rGetOther.json.rev, 0);

    // Audit log mencatat 2 perubahan master (tidak ada log palsu saat unchanged)
    const dump = ctx.repo._dump();
    assert.equal(dump.logs.filter((l: any) => l.aksi === "update_master").length, 2);

    // Pastikan helper buildBkMasterDataForYl menghasilkan ukuran kecil (< 64 KB) & bawa pdm_hari_ini.prev lintas bulan
    const built = buildBkMasterDataForYl(jossDb, { yl_id: "Y21000083", area: "207", nama: "Endang Setiowati" }, "2026-11");
    assert.equal(built.ok, true);
    assert.ok(built.bytes < 4096);

    const builtDec = buildBkMasterDataForYl(jossDb, { yl_id: "Y21000083", area: "207", nama: "Endang Setiowati" }, "2026-12");
    assert.equal(builtDec.ok, true);
    assert.deepEqual(builtDec.data.pdm_hari_ini.prev, {
      date: "2026-11-21",
      YO: 190,
      OM: 25,
      OS: 15,
      YT: 10,
    });
  } finally {
    await ctx.close();
  }
});

test("Jadwal seragam BK (Tahap E): teks per tanggal, tolak YL/foto/tanggal salah, v +1 tiap simpan, items diganti utuh", async () => {
  const ctx = await startTestApp({
    pin: "8888",
    seed: {
      yl: [{ yl_id: "Y201", nama: "Siti Aminah", area: "201", token_hash: "h1", aktif: true }],
      seragam: {
        v: 2,
        items: { "2026-11-26": "Batik" },
        updated_at: "2026-11-25T10:00:00.000Z",
      },
    },
  });

  try {
    const headers = { "x-joss-role": "manager", "x-joss-pin": "8888" };

    // 1. Role yl wajib ditolak 403
    const ylGet = await ctx.req("GET", "/api/bk-admin/seragam", undefined, {
      "x-joss-role": "yl",
      "x-joss-pin": "8888",
    });
    assert.equal(ylGet.status, 403);
    const ylPut = await ctx.req(
      "PUT",
      "/api/bk-admin/seragam",
      { items: { "2026-11-27": "Putih" } },
      { "x-joss-role": "yl", "x-joss-pin": "8888" }
    );
    assert.equal(ylPut.status, 403);

    // 2. GET awal mengembalikan seed v=2
    const rInit = await ctx.req("GET", "/api/bk-admin/seragam", undefined, headers);
    assert.equal(rInit.status, 200);
    assert.equal(rInit.json.seragam.v, 2);
    assert.equal(rInit.json.seragam.items["2026-11-26"], "Batik");

    // 3. Validasi input ketat: array, tanggal kalender invalid, nilai bukan string, data:image/URL ditolak 400
    assert.equal((await ctx.req("PUT", "/api/bk-admin/seragam", { items: [] }, headers)).status, 400);
    assert.equal(
      (await ctx.req("PUT", "/api/bk-admin/seragam", { items: { "2026-02-30": "Batik" } }, headers)).status,
      400
    );
    assert.equal(
      (await ctx.req("PUT", "/api/bk-admin/seragam", { items: { "2026-11-27": 123 } }, headers)).status,
      400
    );
    assert.equal(
      (
        await ctx.req(
          "PUT",
          "/api/bk-admin/seragam",
          { items: { "2026-11-27": "data:image/png;base64,AAA" } },
          headers
        )
      ).status,
      400
    );
    assert.equal(
      (
        await ctx.req(
          "PUT",
          "/api/bk-admin/seragam",
          { items: { "2026-11-27": "https://cdn.example.com/foto.jpg" } },
          headers
        )
      ).status,
      400
    );

    // 4. Simpan pertama mengganti items utuh (2026-11-26 hilang, nilai kosong diabaikan) dan menaikkan v -> 3
    const rSave1 = await ctx.req(
      "PUT",
      "/api/bk-admin/seragam",
      {
        items: {
          "2026-11-27": "  Putih  ",
          "2026-11-28": "Batik Nasional",
          "2026-11-29": "   ",
        },
        oleh: "Manager",
      },
      headers
    );
    assert.equal(rSave1.status, 200);
    assert.equal(rSave1.json.ok, true);
    assert.equal(rSave1.json.seragam.v, 3);
    assert.deepEqual(rSave1.json.seragam.items, {
      "2026-11-27": "Putih",
      "2026-11-28": "Batik Nasional",
    });

    // 5. Simpan ulang dengan isi sama tetap menaikkan v +1 -> 4 sesuai spesifikasi
    const rSave2 = await ctx.req(
      "PUT",
      "/api/bk-admin/seragam",
      {
        items: {
          "2026-11-27": "Putih",
          "2026-11-28": "Batik Nasional",
        },
        oleh: "Manager",
      },
      headers
    );
    assert.equal(rSave2.status, 200);
    assert.equal(rSave2.json.seragam.v, 4);

    // 6. Log audit mencatat update_seragam
    const dump = ctx.repo._dump();
    const sLogs = dump.logs.filter((l: any) => l.aksi === "update_seragam");
    assert.equal(sLogs.length, 2);
    assert.equal(sLogs[1].detail.v, 4);
    assert.equal(sLogs[1].detail.count, 2);
  } finally {
    await ctx.close();
  }
});

test("Perbandingan Rekap semua YL (Tahap F): per bulan, PLG/RK/RA/RB, PJL per potensi + total, tanpa bocor state.data", async () => {
  const freshSync = new Date(Date.now() - 2 * 3600_000).toISOString();
  const staleSync = new Date(Date.now() - 72 * 3600_000).toISOString();

  const ctx = await startTestApp({
    pin: "9999",
    seed: {
      yl: [
        { yl_id: "Y201", nama: "Siti Aminah", area: "201", token_hash: "h1", aktif: true },
        { yl_id: "Y202", nama: "Dewi Lestari", area: "202", token_hash: "h2", aktif: true },
        { yl_id: "Y203", nama: "Rina Nonaktif", area: "203", token_hash: "h3", aktif: false },
      ],
      states: [
        {
          yl_id: "Y201",
          rev: 4,
          applied_op: 0,
          updated_at: freshSync,
          data: { secretMarker: "TIDAK_BOLEH_TERKIRIM_DI_REKAP", customers: [] },
        },
        {
          yl_id: "Y202",
          rev: 2,
          applied_op: 0,
          updated_at: staleSync,
          data: { customers: [] },
        },
      ],
      rekap: [
        {
          yl_id: "Y201",
          ym: "2026-11",
          plg: 40,
          rk: 120,
          ra: 95,
          rb: 80,
          pjl: {
            Rumah: { OM: 20, OS: 10, YO: 100, YT: 5 },
            Pasar: { OM: 5, OS: 5, YO: 20, YT: 0 },
            Sekolah: { OM: 0, OS: 0, YO: 15, YT: 0 },
            Kantor: { OM: 2, OS: 0, YO: 10, YT: 0 },
            Ruko: { OM: 3, OS: 2, YO: 10, YT: 0 },
            Toko: { OM: 5, OS: 5, YO: 15, YT: 5 },
            IB: { OM: 1, OS: 0, YO: 4, YT: 0 },
          },
          updated_at: freshSync,
        },
        {
          yl_id: "Y202",
          ym: "2026-11",
          plg: 25,
          rk: 80,
          ra: 60,
          rb: 50,
          pjl: {
            Rumah: { OM: 10, OS: 5, YO: 60, YT: 5 },
            Pasar: { OM: 0, OS: 0, YO: 10, YT: 0 },
            Lain: { OM: 0, OS: 0, YO: 3, YT: 0 },
          },
          updated_at: staleSync,
        },
        {
          yl_id: "Y201",
          ym: "2026-10",
          plg: 35,
          rk: 100,
          ra: 80,
          rb: 65,
          pjl: { Rumah: { OM: 10, OS: 10, YO: 90, YT: 0 } },
          updated_at: staleSync,
        },
      ],
    },
  });

  try {
    const headers = { "x-joss-role": "manager", "x-joss-pin": "9999" };

    // 1. Role YL wajib ditolak 403 & format bulan invalid ditolak 400
    assert.equal(
      (await ctx.req("GET", "/api/bk-admin/rekap?ym=2026-11", undefined, { "x-joss-role": "yl", "x-joss-pin": "9999" })).status,
      403
    );
    assert.equal((await ctx.req("GET", "/api/bk-admin/rekap?ym=2026-13", undefined, headers)).status, 400);

    // 2. Filter aktif=true mengembalikan 2 YL aktif dan total akurat
    const rNov = await ctx.req("GET", "/api/bk-admin/rekap?ym=2026-11&aktif=true", undefined, headers);
    assert.equal(rNov.status, 200);
    assert.equal(rNov.json.ok, true);
    assert.equal(rNov.json.ym, "2026-11");
    assert.equal(rNov.json.items.length, 2);

    // Pastikan state.data & token_hash tidak pernah bocor di respons rekap
    const bodyText = JSON.stringify(rNov.json);
    assert.ok(!bodyText.includes("TIDAK_BOLEH_TERKIRIM_DI_REKAP"));
    assert.ok(!bodyText.includes("token_hash"));

    const y1 = rNov.json.items[0];
    const y2 = rNov.json.items[1];
    assert.equal(y1.yl_id, "Y201");
    assert.equal(y1.has_rekap, true);
    assert.equal(y1.pjl.Rumah.total, 135);
    assert.equal(y1.pjl_total, 242); // 135+30+15+12+15+30+5
    assert.equal(y2.yl_id, "Y202");
    assert.equal(y2.last_sync_at, staleSync);
    assert.equal(y2.pjl_total, 93); // 80+10+3

    assert.equal(rNov.json.totals.yl_count, 2);
    assert.equal(rNov.json.totals.synced_rekap_count, 2);
    assert.equal(rNov.json.totals.plg, 65);
    assert.equal(rNov.json.totals.rk, 200);
    assert.equal(rNov.json.totals.ra, 155);
    assert.equal(rNov.json.totals.rb, 130);
    assert.equal(rNov.json.totals.pjl.Rumah.total, 215);
    assert.equal(rNov.json.totals.pjl.Lain.total, 3);
    assert.equal(rNov.json.totals.pjl_total, 335);

    // 3. Tanpa filter aktif -> Y203 nonaktif ikut muncul (belum sinkron & has_rekap=false), available_months mencakup 2026-10
    assert.ok(rNov.json.available_months.includes("2026-11"));
    assert.ok(rNov.json.available_months.includes("2026-10"));

    const rOctAll = await ctx.req("GET", "/api/bk-admin/rekap?ym=2026-10", undefined, headers);
    assert.equal(rOctAll.status, 200);
    assert.equal(rOctAll.json.items.length, 3);
    assert.equal(rOctAll.json.totals.synced_rekap_count, 1);
    assert.equal(rOctAll.json.totals.pjl_total, 110);
    assert.equal(rOctAll.json.items[2].last_sync_at, null);
    assert.equal(rOctAll.json.items[2].has_rekap, false);
  } finally {
    await ctx.close();
  }
});

test("Layar pendaftaran YL (Tahap G): tambah YL, ubah nama/area tanpa ganti token, reset token, nonaktifkan & aktifkan", async () => {
  const ctx = await startTestApp({ pin: "1234" });

  try {
    const mgr = { "x-joss-role": "manager", "x-joss-pin": "1234" };
    const ylHdr = { "x-joss-role": "yl", "x-joss-pin": "1234" };

    // 1. Role YL selalu ditolak 403 di seluruh endpoint pendaftaran/token/aktif
    assert.equal((await ctx.req("POST", "/api/bk-admin/yl", { yl_id: "Y210", nama: "Uji", area: "210" }, ylHdr)).status, 403);
    assert.equal((await ctx.req("POST", "/api/bk-admin/yl/Y210/token", {}, ylHdr)).status, 403);
    assert.equal((await ctx.req("POST", "/api/bk-admin/yl/Y210/aktif", { aktif: false }, ylHdr)).status, 403);

    // 2. Tambah YL baru -> 201, token >= 12 karakter tampil sekali, dan hanya hash tersimpan
    const rCreate = await ctx.req(
      "POST",
      "/api/bk-admin/yl",
      { yl_id: "Y21000083", nama: "Endang Setiowati", area: "207" },
      mgr
    );
    assert.equal(rCreate.status, 201);
    assert.equal(rCreate.json.created, true);
    assert.ok(typeof rCreate.json.token === "string" && rCreate.json.token.length >= 12);
    const initialToken = rCreate.json.token;

    // 3. Edit nama/area memakai POST /yl yang sama -> 200, created=false, token tidak dikirim & hash tetap sama
    const hashBeforeEdit = ctx.repo._dump().yl[0].token_hash;
    const rEdit = await ctx.req(
      "POST",
      "/api/bk-admin/yl",
      { yl_id: "Y21000083", nama: "Endang S. Baru", area: "208" },
      mgr
    );
    assert.equal(rEdit.status, 200);
    assert.equal(rEdit.json.created, false);
    assert.equal(rEdit.json.token, undefined);
    assert.equal(ctx.repo._dump().yl[0].token_hash, hashBeforeEdit);

    // 4. Reset token -> menghasilkan token baru & mengganti hash
    const rReset = await ctx.req("POST", "/api/bk-admin/yl/Y21000083/token", {}, mgr);
    assert.equal(rReset.status, 200);
    assert.ok(typeof rReset.json.token === "string" && rReset.json.token.length >= 12);
    assert.notEqual(rReset.json.token, initialToken);
    assert.notEqual(ctx.repo._dump().yl[0].token_hash, hashBeforeEdit);

    // 5. Nonaktifkan lalu aktifkan kembali (tidak pernah menghapus akun)
    const rOff = await ctx.req("POST", "/api/bk-admin/yl/Y21000083/aktif", { aktif: false }, mgr);
    assert.equal(rOff.status, 200);
    assert.equal(rOff.json.aktif, false);

    const rListAfterOff = await ctx.req("GET", "/api/bk-admin/yl", undefined, mgr);
    assert.equal(rListAfterOff.json.items.length, 1);
    assert.equal(rListAfterOff.json.items[0].aktif, false);
    assert.equal(rListAfterOff.json.items[0].nama, "Endang S. Baru");

    const rOn = await ctx.req("POST", "/api/bk-admin/yl/Y21000083/aktif", { aktif: true }, mgr);
    assert.equal(rOn.status, 200);
    assert.equal(rOn.json.aktif, true);
  } finally {
    await ctx.close();
  }
});

test("Integrasi bkApi.js + bkAdminApi.js mode memori: daftar YL -> BK pull & push -> seragam & koreksi", async () => {
  const ctx = await startTestApp({ pin: "1111", withBkApi: true });

  try {
    const mgr = { "x-joss-role": "manager", "x-joss-pin": "1111" };

    // 1. Admin mendaftarkan YL dan mengatur seragam
    const rCreate = await ctx.req(
      "POST",
      "/api/bk-admin/yl",
      { yl_id: "Y21000083", nama: "Gusrina", area: "201" },
      mgr
    );
    assert.equal(rCreate.status, 201);
    const token = rCreate.json.token;

    const rSeragam = await ctx.req(
      "PUT",
      "/api/bk-admin/seragam",
      { items: { "2026-11-29": "Batik" } },
      mgr
    );
    assert.equal(rSeragam.status, 200);

    // 2. APK BK melakukan pull pertama kali memakai token hasil pendaftaran
    const rPull1 = await ctx.req("POST", "/api/bk/pull", {
      yl: "Y21000083",
      token,
      since_op: 0,
      seragam_v: 0,
    });
    assert.equal(rPull1.status, 200);
    assert.equal(rPull1.json.ok, true);
    assert.equal(rPull1.json.rev, 0);
    assert.equal(rPull1.json.seragam.v, 1);
    assert.equal(rPull1.json.seragam.items["2026-11-29"], "Batik");

    // 3. APK BK mengirim push awal (base_rev=0) + rekap
    const rPush1 = await ctx.req("POST", "/api/bk/push", {
      yl: "Y21000083",
      token,
      base_rev: 0,
      applied_through: 0,
      state: {
        customers: [{ id: "c1", nama: "Ibu Sari", cats: ["Rumah"], block: "Minggu Pagi", active: true }],
        days: {
          "2026-11-29": {
            sv: { Pagi: { data: { tx: { c1: { OM: 5, OS: 0, YO: 0, YT: 0, st: "X" } } } } },
          },
        },
      },
      rekap: [
        {
          ym: "2026-11",
          plg: 1,
          rk: 1,
          ra: 1,
          rb: 1,
          pjl: { Rumah: { OM: 5, OS: 0, YO: 0, YT: 0 } },
        },
      ],
    });
    assert.equal(rPush1.status, 200);
    assert.equal(rPush1.json.ok, true);
    assert.equal(rPush1.json.rev, 1);

    // 4. Admin melihat state & rekap di Joss lalu mengirim koreksi OM 5 -> 10
    const rState = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/state", undefined, mgr);
    assert.equal(rState.status, 200);
    assert.equal(rState.json.rev, 1);

    const rRekap = await ctx.req("GET", "/api/bk-admin/rekap?ym=2026-11", undefined, mgr);
    assert.equal(rRekap.status, 200);
    assert.equal(rRekap.json.totals.pjl_total, 5);

    const rKor = await ctx.req(
      "POST",
      "/api/bk-admin/koreksi",
      {
        yl: "Y21000083",
        tgl: "2026-11-29",
        sesi: "Pagi",
        cust_id: "c1",
        field: "tx.OM",
        value: 10,
        old_value: 5,
        oleh: "Manager",
      },
      mgr
    );
    assert.equal(rKor.status, 201);
    const opId = rKor.json.koreksi.id;

    // 5. BK pull lagi untuk mengambil koreksi, lalu push kembali
    const rPull2 = await ctx.req("POST", "/api/bk/pull", {
      yl: "Y21000083",
      token,
      since_op: 0,
      seragam_v: 1,
    });
    assert.equal(rPull2.status, 200);
    assert.equal(rPull2.json.ops.length, 1);
    assert.equal(rPull2.json.ops[0].value, 10);

    const rPush2 = await ctx.req("POST", "/api/bk/push", {
      yl: "Y21000083",
      token,
      base_rev: 1,
      applied_through: opId,
      state: {
        customers: [{ id: "c1", nama: "Ibu Sari", cats: ["Rumah"], block: "Minggu Pagi", active: true }],
        days: {
          "2026-11-29": {
            sv: { Pagi: { data: { tx: { c1: { OM: 10, OS: 0, YO: 0, YT: 0, st: "X" } } } } },
          },
        },
      },
      rekap: [],
    });
    assert.equal(rPush2.status, 200);
    assert.equal(rPush2.json.rev, 2);

    const rKorList = await ctx.req("GET", "/api/bk-admin/yl/Y21000083/koreksi", undefined, mgr);
    assert.equal(rKorList.status, 200);
    assert.equal(rKorList.json.items[0].status, "diterapkan");
  } finally {
    await ctx.close();
  }
});

test("Fallback mode memori saat tabel public.bk_yl belum ada di schema cache Supabase (PGRST205)", async () => {
  const app = express();
  const fakeMissingSupabase = {
    from(table: string) {
      return {
        select() {
          return {
            async limit() {
              return {
                data: null,
                error: {
                  code: "PGRST205",
                  message: `Could not find the table 'public.${table}' in the schema cache`,
                },
              };
            },
          };
        },
      };
    },
  };

  const mounted = await mountBkAdminApi(app, express, {
    supabaseClient: fakeMissingSupabase,
    getManagerPin: async () => "1111",
    getJossDb: async () => ({
      ylList: [{ area: "201", kodeYl: "Y14000206", nama: "Area 201 - Santi", status: "Aktif" }],
    }),
  });
  mountBkApi(app, express, { repo: mounted.bkApiRepo });

  assert.equal(mounted.repo.mode, "memory");
  assert.match(String(mounted.repo.warning || ""), /bk_yl/);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${baseUrl}/api/bk-admin/yl?aktif=true`, {
      headers: { "x-joss-role": "manager", "x-joss-pin": "1111" },
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.mode, "memory");
    assert.equal(json.items.length, 1);
    assert.equal(json.items[0].yl_id, "Y14000206");
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test("GET /yl/:id/master melakukan self-heal saat master kosong & mendukung ?bulan=YYYY-MM tanpa menimpa bulan aktif", async () => {
  const curYm = new Date().toISOString().slice(0, 7);
  const jossDb: any = {
    motivasi: { tkuName: "DP Jember 1" },
    ylList: [{ area: "201", kodeYl: "Y14000206", nama: "201 Gusrina", status: "Aktif" }],
    breakdownPlan: {
      [curYm]: { "201": { pembagiTanggal: 24, days: { "02": { yo: 500, om: 50, os: 30, yt: 20 } } } },
      "2026-10": { "201": { pembagiTanggal: 26, days: { "15": { yo: 200, om: 10, os: 0, yt: 0 } } } },
    },
    breakdownRealisasi: {
      [curYm]: { "201": { pembagiTanggal: 24, days: { "02": { yo: 480, om: 40, os: 20, yt: 10 } } } },
      "2026-10": { "201": { pembagiTanggal: 26, days: { "15": { yo: 190, om: 10, os: 0, yt: 0 } } } },
    },
    lhppPdm: {},
    transactions: [],
  };

  const ctx = await startTestApp({
    pin: "1111",
    getJossDb: async () => jossDb,
    seed: {
      yl: [{ yl_id: "Y14000206", nama: "Gusrina", area: "201", token_hash: "h201", aktif: true }],
      masters: [
        {
          yl_id: "Y14000206",
          rev: 8,
          updated_at: "2026-12-02T00:00:00Z",
          data: {
            bulan: curYm,
            breakdown: { total: { sum: 0 }, days: {} },
            realisasi: { total: { sum: 0 }, days: {} },
            terjual_asli: { total: { sum: 0 }, days: {} },
          },
        },
      ],
    },
  });

  const headers = { "x-joss-role": "manager", "x-joss-pin": "1111" };
  try {
    // 1. Master bulan berjalan yang sempat kosong (total 0) otomatis di-heal dari jossDb
    const rHeal = await ctx.req("GET", "/api/bk-admin/yl/Y14000206/master", undefined, headers);
    assert.equal(rHeal.status, 200);
    assert.equal(rHeal.json.ok, true);
    assert.equal(rHeal.json.data.bulan, curYm);
    assert.equal(rHeal.json.data.breakdown.total.sum, 600);
    assert.equal(rHeal.json.data.realisasi.total.sum, 550);
    assert.ok(rHeal.json.rev >= 9);

    // 2. Request ?bulan=2026-10 membangun data bulan tersebut secara dinamis tanpa menimpa master bulan berjalan di repo
    const revBeforeHist = rHeal.json.rev;
    const rHist = await ctx.req("GET", "/api/bk-admin/yl/Y14000206/master?bulan=2026-10", undefined, headers);
    assert.equal(rHist.status, 200);
    assert.equal(rHist.json.data.bulan, "2026-10");
    assert.equal(rHist.json.data.breakdown.total.sum, 210);
    assert.equal(rHist.json.data.realisasi.total.sum, 200);

    const storedAfter = await ctx.repo.getYlMaster("Y14000206");
    assert.equal(storedAfter.rev, revBeforeHist);
    assert.equal(storedAfter.data.bulan, curYm);
    assert.equal(storedAfter.data.breakdown.total.sum, 600);
  } finally {
    await ctx.close();
  }
});

test("buildBkMasterDataForYl: PDM Hari Ini tanggal D mengganti Breakdown tanggal kunjungan berikutnya (bukan Realisasi)", () => {
  const jossDb: any = {
    ylList: [{ kodeYl: "Y201", area: "201", nama: "Gusrina" }],
    breakdownPlan: {
      "2026-12": {
        "201": {
          pembagiTanggal: 25,
          days: {
            "7": { yo: 5000, om: 3000, os: 1500, yt: 500 },
            "9": { yo: 5000, om: 3000, os: 1500, yt: 500 }, // breakdown awal = 10000
          },
        },
      },
    },
    breakdownPlanAtArea: {
      "2026-12": {
        "201": { "9": 1000 },
      },
    },
    breakdownRealisasi: {
      "2026-12": {
        "201": {
          pembagiTanggal: 25,
          days: {
            "7": { yo: 4800, om: 2800, os: 1400, yt: 400 },
          },
        },
      },
    },
    lhppPdm: {
      "2026-12-07": {
        "201": {
          pdmSebelum: { yo: 5000, om: 3000, os: 1500, yt: 500 },
          bb: { yo: 200, om: 200, os: 100, yt: 100 },
          pdmHariIni: { yo: 4500, om: 2700, os: 1300, yt: 500 }, // total = 9000
          pdmUpdatedAt: 2000,
        },
      },
    },
  };

  const built = buildBkMasterDataForYl(
    jossDb,
    { yl_id: "Y201", area: "201", nama: "Gusrina" },
    "2026-12",
    { jadwal: { cfg: { mode: "ganjil" }, skip: {}, add: {} } }
  );
  assert.equal(built.ok, true);
  // Tgl 9 Breakdown terganti PDM Hari Ini Tgl 7 (10000 -> 9000)
  assert.deepEqual(built.data.breakdown.days["2026-12-09"], {
    YO: 4500,
    OM: 2700,
    OS: 1300,
    YT: 500,
  });
  assert.equal(built.data.breakdown.total.sum, 19000);
  // Realisasi tgl 9 tetap kosong (tidak boleh tertimpa)
  assert.equal(built.data.realisasi.days["2026-12-09"], undefined);
});


