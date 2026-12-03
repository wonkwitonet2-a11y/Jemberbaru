import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import {
  createMemoryBkAdminRepo,
  mountBkAdminApi,
  syncBkMastersForDb,
} from "../bkAdminApi.js";
import { mountBkApi } from "../bkApi.js";
import {
  JDEF,
  createJossSync,
  jossDirty,
  localIso,
  jejakEnqueue,
  jejakPending,
} from "../src/bk/jossSync.js";

function installLocalStorageShim() {
  const store = new Map<string, string>();
  const prev = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  return () => {
    if (prev === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prev;
  };
}

async function startSyncTestHarness(pin = "1111") {
  const app = express();
  const repo = createMemoryBkAdminRepo({});
  let jossDb: any = {
    managerPin: pin,
    ylList: [
      {
        area: "Area 01",
        nama: "SITI",
        kodeYl: "Y2100001",
        pin: "2222",
        status: "Aktif",
      },
    ],
    transactions: [],
    lhppPdm: {},
    targetYL: { "Area 01_2026-12": { target: 250, bln_lalu: 230, thn_lalu: 210 } },
    compensationConfig: {
      tiers: [[0, 0.2], [200, 0.25]],
      pphRate: 0,
      jkkJkm: 5000,
      jht: 10000,
      jhtOn: true,
      laba: { OM: 500, OS: 500, YO: 500, YT: 500 },
    },
    motivasi: {
      enabled: true,
      intervalDetik: 10,
      terpilih: ["Semangat melayani pelanggan!"],
    },
    pk: { v: 1, items: [{ judul: "Yakult Original", isi: ["L. casei Shirota strain"] }] },
  };

  const mounted = await mountBkAdminApi(app, express, {
    repo,
    getManagerPin: async () => pin,
    getJossDb: async () => jossDb,
  });

  await mountBkApi(app, express, {
    repo: mounted.bkApiRepo,
    getMotivasi: () => jossDb.motivasi,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function adminReq(method: string, path: string, body?: any) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "x-joss-role": "manager",
        "x-joss-pin": pin,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  }

  return {
    baseUrl,
    repo,
    mounted,
    jossDb,
    adminReq,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test("Sinkronisasi penuh BK <-> Admin: bootstrap, push, delta egress, koreksi 409 pull-first, sesi, jejak, dan 401", async () => {
  const restoreLs = installLocalStorageShim();
  const ctx = await startSyncTestHarness("1111");
  try {
    const today = localIso();
    const ym = today.slice(0, 7);

    // 1. Admin mendaftarkan YL, menyetel jadwal, seragam, master, dan memulai sesi
    const reg = await ctx.adminReq("POST", "/api/bk-admin/yl", {
      yl_id: "Y2100001",
      nama: "SITI",
      area: "Area 01",
      aktif: true,
    });
    assert.equal(reg.status, 201);
    const token = reg.json.token as string;
    assert.ok(token && token.length >= 16);

    const jadRes = await ctx.adminReq("PUT", "/api/bk-admin/yl/Y2100001/jadwal", {
      cfg: { mode: "genap", span: "pagi_sore" },
      skip: {},
      add: {},
    });
    assert.equal(jadRes.status, 200);

    await syncBkMastersForDb(ctx.repo, ctx.jossDb, { bulan: ym, oleh: "admin_test" });

    const sesiStart = await ctx.adminReq("POST", "/api/bk-admin/sesi", {
      yl_id: "Y2100001",
      aksi: "mulai",
    });
    assert.equal(sesiStart.status, 200);

    // 2. Siapkan instance klien BK (createJossSync) seperti di HP YL
    let jcState: any = { ...JDEF, on: true, url: ctx.baseUrl, yl: "Y2100001", token };
    let bkState: any = {
      activeYm: ym,
      customers: [
        { id: "c1", name: "IBU ANI", cats: ["Rumah"], block: "Senin Pagi", active: true },
      ],
      days: {},
      pdms: {},
    };
    let authFailCount = 0;

    const jsync = createJossSync({
      getJ: () => jcState,
      patchJ: (p: any) => {
        jcState = { ...jcState, ...p };
      },
      getS: () => bkState,
      updS: (fn: (s: any) => void) => {
        const next = JSON.parse(JSON.stringify(bkState));
        fn(next);
        bkState = next;
      },
      replaceS: (nx: any) => {
        bkState = nx;
      },
      rekapRows: () => [],
      onAuthFail: () => {
        authFailCount++;
      },
      schedule: (() => 0) as any,
    });

    // 3. Bootstrap -> tarik master, jadwal, seragam, PK, motivasi, dan sesi mulai
    const bootOk = await jsync.bootstrap();
    assert.equal(bootOk, true);
    assert.ok(jcState.masterRev >= 1);
    assert.equal(bkState.bdCfg?.mode, "genap");
    assert.equal(bkState.mot?.items?.[0], "Semangat melayani pelanggan!");
    assert.ok(Array.isArray(bkState.pk?.items) && bkState.pk.items.length > 0);

    // 4. Ubah transaksi di HP -> jossDirty harus true -> sync() kirim ke server & naikkan rev
    bkState = {
      ...bkState,
      days: {
        ...bkState.days,
        [today]: {
          ...(bkState.days?.[today] || {}),
          sv: {
            Pagi: {
              at: Date.now(),
              data: {
                tx: { c1: { OM: 5, OS: 0, YO: 5, YT: 0, st: "" } },
                ib: [],
              },
            },
          },
          tx: { "Pagi|c1": { OM: 5, OS: 0, YO: 5, YT: 0, st: "" } },
          ib: [],
        },
      },
    };
    assert.equal(jossDirty(bkState, jcState), true);

    await jsync.sync(true);
    assert.equal(jcState.rev, 1);
    assert.equal(jcState.lastErr, "");
    assert.equal(jossDirty(bkState, jcState), false);

    // 5. Uji hemat egress: pull kedua dengan master_rev & mot_v sama tidak kirim payload master/mot ulang
    const pullDeltaRes = await fetch(`${ctx.baseUrl}/api/bk/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        yl: "Y2100001",
        token,
        since_op: jcState.appliedOp,
        master_rev: jcState.masterRev,
        seragam_v: jcState.seragamV,
        pk_v: jcState.pkV,
        mot_v: jcState.motV,
      }),
    });
    const pullDeltaJson: any = await pullDeltaRes.json();
    assert.equal(pullDeltaRes.status, 200);
    assert.equal(pullDeltaJson.master, null);
    assert.equal(pullDeltaJson.mot ?? null, null);

    // 6. Admin kirim koreksi -> HP tetap punya perubahan lokal baru -> sync() wajib pull-first lalu push
    const korRes = await ctx.adminReq("POST", "/api/bk-admin/koreksi", {
      yl_id: "Y2100001",
      tgl: today,
      sesi: "Pagi",
      cust_id: "c1",
      field: "tx.YO",
      value: 10,
      oleh: "admin_test",
    });
    assert.equal(korRes.status, 201);

    // Tambah ubahan lokal lain sekaligus agar client benar-benar masuk fase push dan menerapkan koreksi
    bkState = {
      ...bkState,
      customers: [...bkState.customers, { id: "c2", name: "PAK BUDI", cats: ["Rumah"], block: "Senin Pagi", active: true }],
    };
    await jsync.sync(true);
    assert.equal(bkState.days[today].sv.Pagi.data.tx.c1.YO, 10);
    assert.equal(bkState.days[today].tx["Pagi|c1"].YO, 10);
    assert.ok(Array.isArray(bkState.koreksiLog) && bkState.koreksiLog.length === 1);
    assert.equal(jcState.rev, 2);

    // 7. Admin menghentikan sesi -> /api/bk/sesi mengembalikan status berhenti & sesiPoll() berjalan mulus
    const sesiStop = await ctx.adminReq("POST", "/api/bk-admin/sesi", {
      yl_id: "Y2100001",
      aksi: "berhenti",
    });
    assert.equal(sesiStop.status, 200);
    const pollOk = await jsync.sesiPoll();
    assert.equal(pollOk, true);
    const sesiWire = await fetch(`${ctx.baseUrl}/api/bk/sesi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yl: "Y2100001", token }),
    });
    const sesiWireJson: any = await sesiWire.json();
    assert.equal(sesiWireJson.ok, true);
    assert.equal(sesiWireJson.sesi.status, "berhenti");
    assert.ok(sesiWireJson.sesi.end);
    const wibToday = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    if (today === wibToday) {
      assert.equal(bkState.days[today].session.on, false);
      assert.ok(bkState.days[today].session.end);
    }

    // 8. Jejak GPS antrean offline -> flushJejak -> tersimpan di server & antrean bersih
    assert.equal(jejakEnqueue("Y2100001", -8.172345, 113.702345, 8, Date.now()), true);
    assert.equal(jejakPending("Y2100001"), 1);
    const flushed = await jsync.flushJejak();
    assert.equal(flushed, 1);
    assert.equal(jejakPending("Y2100001"), 0);

    const jejakAdmin = await ctx.adminReq("GET", `/api/bk-admin/yl/Y2100001/jejak?tgl=${wibToday}`);
    assert.equal(jejakAdmin.status, 200);
    assert.equal(jejakAdmin.json.points.length, 1);

    // 9. Token invalid -> 401 memicu onAuthFail()
    jcState = { ...jcState, token: "token_salah_banget", sessionToken: "" };
    bkState = { ...bkState, owner: "ubah-paksa" };
    await jsync.sync(true);
    assert.ok(authFailCount >= 1);
  } finally {
    await ctx.close();
    restoreLs();
  }
});
