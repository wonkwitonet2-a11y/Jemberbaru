import { useEffect } from "react";

// Mengambil antrean Tukar Botol dari aplikasi Android (TbQueue), mengirimnya ke server Joss,
// lalu menyimpan salinan terisolasi per akun YL di localStorage agar menu Tukar Botol di BK selalu konsisten dengan Admin.
const LEGACY_MIRROR = "tb_entries_v1";
const LEGACY_DAFTAR = "tb_daftar_v1";
const LEGACY_DELETED = "tb_deleted_v1";

export const tbMirrorKey = (ylId?: string) => (ylId ? `${LEGACY_MIRROR}_${ylId}` : LEGACY_MIRROR);
export const tbDaftarKey = (ylId?: string) => (ylId ? `${LEGACY_DAFTAR}_${ylId}` : LEGACY_DAFTAR);
export const tbPendingDelKey = (ylId?: string) => (ylId ? `tb_pending_delete_v1_${ylId}` : "tb_pending_delete_v1");
export const tbSyncedMonthsKey = (ylId?: string) => (ylId ? `tb_synced_months_v1_${ylId}` : "tb_synced_months_v1");

function readYl(): { yl_id: string; name: string; area: string; sessionToken: string } | null {
  try {
    const s = JSON.parse(localStorage.getItem("yakult_session") || "null");
    if (s && s.role === "yl" && s.yl_id) {
      return {
        yl_id: String(s.yl_id),
        name: String(s.name || s.yl_id),
        area: String(s.area || ""),
        sessionToken: String(s.sessionToken || ""),
      };
    }
  } catch {
    // sesi rusak: anggap belum login
  }
  return null;
}

function readJsonArr<T = any>(key: string): T[] {
  try {
    const a = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

function readPendingDeletes(ylId: string): string[] {
  return readJsonArr<string>(tbPendingDelKey(ylId)).map(String);
}

export function queueTbPendingDelete(ylId: string, id: string): void {
  if (!id) return;
  try {
    const delKey = tbPendingDelKey(ylId);
    const cur = readJsonArr<string>(delKey).map(String);
    if (!cur.includes(String(id))) {
      cur.push(String(id));
      localStorage.setItem(delKey, JSON.stringify(cur.slice(-500)));
    }
    const mirKey = tbMirrorKey(ylId);
    const mr = readJsonArr<any>(mirKey).filter((y) => y && String(y.id) !== String(id));
    localStorage.setItem(mirKey, JSON.stringify(mr));
  } catch {
    // abaikan jika storage penuh
  }
}

export function clearLegacyTbGlobalCache(): void {
  try {
    localStorage.removeItem(LEGACY_MIRROR);
    localStorage.removeItem(LEGACY_DAFTAR);
    localStorage.removeItem(LEGACY_DELETED);
  } catch {
    // abaikan
  }
}

// Migrasi satu kali: pindahkan HANYA entri dari cache global lama yang eksplisit milik ylId ini, lalu hapus cache global lama
// agar data antar YL tidak pernah bocor lagi.
function migrateLegacyMirrorForYl(ylId: string): void {
  if (!ylId) return;
  try {
    const legacy = localStorage.getItem(LEGACY_MIRROR);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        const mirKey = tbMirrorKey(ylId);
        const existing = readJsonArr<any>(mirKey);
        const ids = new Set(existing.map((x) => x && String(x.id)));
        const ownOnly = parsed.filter((e) => e && e.id && String(e.yl_id || "") === ylId && !ids.has(String(e.id)));
        if (ownOnly.length) {
          localStorage.setItem(mirKey, JSON.stringify([...existing, ...ownOnly].slice(-1500)));
        }
      }
    }
    clearLegacyTbGlobalCache();
  } catch {
    // abaikan
  }
}

function addMirror(ylId: string, e: any): boolean {
  if (!ylId || !e || !e.id) return false;
  try {
    if (readPendingDeletes(ylId).includes(String(e.id))) return false;
    const key = tbMirrorKey(ylId);
    const a = readJsonArr<any>(key);
    if (a.some((x) => x && String(x.id) === String(e.id))) return false;
    a.push({ ...e, yl_id: ylId });
    localStorage.setItem(key, JSON.stringify(a.slice(-1500)));
    return true;
  } catch {
    return false;
  }
}

async function flushPendingDeletes(yl: { yl_id: string; sessionToken: string }): Promise<void> {
  const key = tbPendingDelKey(yl.yl_id);
  const pending = readPendingDeletes(yl.yl_id);
  if (!pending.length) return;
  const remain: string[] = [];
  for (const id of pending) {
    try {
      const r = await fetch("/api/tbDelete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, yl_id: yl.yl_id, token: yl.sessionToken }),
      });
      if (r.ok || r.status === 400 || r.status === 403 || r.status === 404) {
        continue;
      }
      remain.push(id);
    } catch {
      remain.push(id);
    }
  }
  try {
    if (remain.length) localStorage.setItem(key, JSON.stringify(remain));
    else localStorage.removeItem(key);
  } catch {
    // abaikan
  }
}

// Tarik catatan YL ini dari server ke salinan lokal terisolasi per yl_id, lalu rekonsiliasi bulan yang ditarik.
let lastDown = 0;
let downBusy = false;
async function syncDown(yl: { yl_id: string; sessionToken: string }, force = false, extraMonths: string[] = []) {
  if (downBusy) return;
  if (!force && Date.now() - lastDown < 15000) return;
  lastDown = Date.now();
  downBusy = true;
  try {
    await flushPendingDeletes(yl);
    const wib = new Date(Date.now() + 7 * 3600 * 1000);
    const cur = wib.toISOString().slice(0, 7);
    const prev = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    const months = Array.from(new Set([prev, cur, ...extraMonths].filter((m) => /^\d{4}-\d{2}$/.test(m))));
    const pendDelSet = new Set(readPendingDeletes(yl.yl_id));

    const fetchedByMonth = new Map<string, any[]>();
    let latestDaftar: any[] | null = null;

    for (const m of months) {
      const r = await fetch(`/api/getTukarBotol?month=${m}&yl_id=${encodeURIComponent(yl.yl_id)}&token=${encodeURIComponent(yl.sessionToken)}`, {
        cache: "no-store",
      });
      if (r.status === 401) {
        window.dispatchEvent(new CustomEvent("yl-auth-fail"));
        lastDown = 0;
        continue;
      }
      if (!r.ok) {
        lastDown = 0;
        continue;
      }
      const j = await r.json();
      if (!j || !j.ok || !Array.isArray(j.entries)) continue;

      const monthItems: any[] = [];
      for (const e of j.entries) {
        if (e && e.id && !pendDelSet.has(String(e.id))) {
          monthItems.push({ ...e, yl_id: yl.yl_id });
        }
      }
      if (Array.isArray(j.plgBaru)) {
        for (const e of j.plgBaru) {
          if (e && e.id && !pendDelSet.has(String(e.id))) {
            monthItems.push({ ...e, type: "reg", yl_id: yl.yl_id });
          }
        }
      }
      fetchedByMonth.set(m, monthItems);

      if (Array.isArray(j.plgDaftar)) {
        latestDaftar = j.plgDaftar.map((x: any) => ({ id: x.id, tgl: x.tgl, nama: x.nama }));
      }
    }

    let changed = false;
    if (fetchedByMonth.size > 0) {
      const mirKey = tbMirrorKey(yl.yl_id);
      const smKey = tbSyncedMonthsKey(yl.yl_id);
      const prevMirrorRaw = localStorage.getItem(mirKey) || "[]";
      const prevMirror = readJsonArr<any>(mirKey);

      const keepOtherMonths = prevMirror.filter((x) => {
        if (!x || !x.id) return false;
        if (String(x.yl_id || "") !== yl.yl_id) return false;
        if (pendDelSet.has(String(x.id))) return false;
        const xm = String(x.tgl || "").slice(0, 7);
        return !fetchedByMonth.has(xm);
      });

      const nextMirror = [...keepOtherMonths];
      const seenIds = new Set(nextMirror.map((x) => `${x.type === "reg" ? "reg:" : "tb:"}${x.id}`));
      for (const items of fetchedByMonth.values()) {
        for (const item of items) {
          const sid = `${item.type === "reg" ? "reg:" : "tb:"}${item.id}`;
          if (seenIds.has(sid)) continue;
          seenIds.add(sid);
          nextMirror.push(item);
        }
      }

      const nextMirrorJson = JSON.stringify(nextMirror.slice(-1500));
      if (nextMirrorJson !== prevMirrorRaw) {
        localStorage.setItem(mirKey, nextMirrorJson);
        changed = true;
      }

      const prevSynced = readJsonArr<string>(smKey);
      const nextSynced = Array.from(new Set([...prevSynced, ...fetchedByMonth.keys()])).sort().slice(-12);
      const nextSyncedJson = JSON.stringify(nextSynced);
      if (localStorage.getItem(smKey) !== nextSyncedJson) {
        localStorage.setItem(smKey, nextSyncedJson);
        changed = true;
      }
    }

    if (latestDaftar !== null) {
      const dKey = tbDaftarKey(yl.yl_id);
      const nextDaftarJson = JSON.stringify(latestDaftar);
      if (localStorage.getItem(dKey) !== nextDaftarJson) {
        localStorage.setItem(dKey, nextDaftarJson);
        changed = true;
      }
    }

    if (changed) {
      window.dispatchEvent(new CustomEvent("tb-mirror"));
    }
  } catch {
    lastDown = 0;
  } finally {
    downBusy = false;
  }
}

// Sekali per YL per HP: lengkapi metadata entri lama yang memang milik YL ini
async function backfillOwner(yl: { yl_id: string; name: string; area: string; sessionToken: string }) {
  const flag = "tb_owner_backfill_v2_" + yl.yl_id;
  try {
    if (localStorage.getItem(flag)) return;
    const arr = readJsonArr<any>(tbMirrorKey(yl.yl_id));
    let allOk = true;
    for (const e of arr) {
      if (!e || !e.id) continue;
      if (String(e.yl_id || "") !== yl.yl_id) continue;
      try {
        const r = await fetch("/api/tbPush", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entry: e, yl_id: yl.yl_id, name: yl.name, area: yl.area, sessionToken: yl.sessionToken }),
        });
        if (!r.ok && r.status !== 400) allOk = false;
      } catch {
        allOk = false;
      }
    }
    if (allOk) localStorage.setItem(flag, "1");
  } catch {
    // abaikan
  }
}

export function useTbQueueSync(ylIdProp?: string, sessionTokenProp?: string) {
  useEffect(() => {
    lastDown = 0;
    let busy = false;
    const pull = async (extraMonths: string[] = []) => {
      const q = (window as any).TbQueue;
      const yl = readYl();
      if (yl) {
        migrateLegacyMirrorForYl(yl.yl_id);
        void backfillOwner(yl);
        void syncDown(yl, extraMonths.length > 0, extraMonths);
      }
      if (!q || !yl || busy) return;
      busy = true;
      try {
        const arr = JSON.parse(q.ambil() || "[]");
        let got = false;
        for (const e of arr) {
          if (!e || !e.id) continue;
          try {
            const r = await fetch("/api/tbPush", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ entry: e, yl_id: yl.yl_id, name: yl.name, area: yl.area, sessionToken: yl.sessionToken }),
            });
            if (r.status === 400) {
              q.hapus(String(e.id));
              continue;
            }
            if (!r.ok) continue;
            const resBody = await r.json().catch(() => null);
            const serverId = resBody && resBody.id ? String(resBody.id) : String(e.id);
            addMirror(yl.yl_id, { ...e, id: serverId, yl_id: yl.yl_id });
            q.hapus(String(e.id));
            got = true;
          } catch {
            // offline: biarkan di antrean
          }
        }
        if (got) {
          window.dispatchEvent(new CustomEvent("tb-mirror"));
          void syncDown(yl, true);
        }
      } catch {
        // abaikan
      } finally {
        busy = false;
      }
    };
    (window as any).__tbPing = () => pull();
    void pull();
    const iv = setInterval(() => {
      if (!document.hidden) void pull();
    }, 8000);
    const vis = () => {
      if (!document.hidden) {
        lastDown = 0;
        void pull();
      }
    };
    const onl = () => {
      lastDown = 0;
      void pull();
    };
    const onSyncMonth = (ev: Event) => {
      const m = (ev as CustomEvent<{ month?: string }>)?.detail?.month;
      if (m && /^\d{4}-\d{2}$/.test(m)) {
        lastDown = 0;
        void pull([m]);
      }
    };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", onl);
    window.addEventListener("tb-sync-month", onSyncMonth);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("online", onl);
      window.removeEventListener("tb-sync-month", onSyncMonth);
      if ((window as any).__tbPing) delete (window as any).__tbPing;
    };
  }, [ylIdProp, sessionTokenProp]);
}
