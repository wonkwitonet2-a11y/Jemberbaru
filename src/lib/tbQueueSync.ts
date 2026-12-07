import { useEffect } from "react";

// Mengambil antrean Tukar Botol dari aplikasi Android (TbQueue), mengirimnya ke server Joss,
// lalu menyimpan salinan di localStorage ("tb_entries_v1") agar menu Tukar Botol di BK bisa membacanya.
// Hanya berjalan saat YL login di Joss: setiap catatan dikirim bersama yl_id + sessionToken YL itu, jadi pemiliknya pasti
// YL yang login. Kalau belum ada login YL, antrean dibiarkan di HP. Di luar aplikasi Android (tanpa TbQueue) tidak melakukan apa-apa.
const MIRROR = "tb_entries_v1";
const DAFTAR = "tb_daftar_v1"; // daftar plg apk botol (nama + tgl pendaftaran) milik YL yang login

function readYl(): { yl_id: string; name: string; area: string; sessionToken: string } | null {
  try {
    const s = JSON.parse(localStorage.getItem("yakult_session") || "null");
    if (s && s.role === "yl" && s.yl_id) {
      return { yl_id: String(s.yl_id), name: String(s.name || s.yl_id), area: String(s.area || ""), sessionToken: String(s.sessionToken || "") };
    }
  } catch {
    // sesi rusak: anggap belum login
  }
  return null;
}

// Id yang sudah dihapus YL dari BK: jangan dimunculkan lagi dari server
const DELETED = "tb_deleted_v1";
function isDeleted(id: string): boolean {
  try { return (JSON.parse(localStorage.getItem(DELETED) || "[]") as string[]).includes(id); } catch { return false; }
}

function addMirror(e: any): boolean {
  try {
    if (isDeleted(String(e.id))) return false;
    const raw = localStorage.getItem(MIRROR);
    const a: any[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(a) || a.some((x) => x && x.id === e.id)) return false;
    a.push(e);
    localStorage.setItem(MIRROR, JSON.stringify(a.slice(-1500)));
    return true;
  } catch {
    return false; // penyimpanan penuh/diblokir: abaikan
  }
}

// Tarik catatan YL ini dari server (termasuk yang dimasukkan admin) ke salinan lokal yang dibaca BK.
let lastDown = 0;
let downBusy = false;
async function syncDown(yl: { yl_id: string; sessionToken: string }, force = false) {
  if (downBusy) return;
  if (!force && Date.now() - lastDown < 15000) return;
  lastDown = Date.now();
  downBusy = true;
  try {
    const wib = new Date(Date.now() + 7 * 3600 * 1000);
    const cur = wib.toISOString().slice(0, 7);
    const prev = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    let got = false;
    for (const m of [prev, cur]) {
      const r = await fetch(`/api/getTukarBotol?month=${m}&yl_id=${encodeURIComponent(yl.yl_id)}&token=${encodeURIComponent(yl.sessionToken)}`, { cache: "no-store" });
      if (r.status === 401) {
        // Token sesi ditolak server: minta aplikasi login ulang diam-diam, lalu coba lagi segera
        window.dispatchEvent(new CustomEvent("yl-auth-fail"));
        lastDown = 0;
        continue;
      }
      if (!r.ok) { lastDown = 0; continue; }
      const j = await r.json();
      if (!j || !j.ok || !Array.isArray(j.entries)) continue;
      for (const e of j.entries) if (e && e.id && addMirror({ ...e, yl_id: yl.yl_id })) got = true;
      // "Plg apk baru" (register) yang diisi admin/impor ikut ke BK di HP ini (BK membacanya sebagai type "reg")
      if (Array.isArray(j.plgBaru)) {
        for (const e of j.plgBaru) {
          if (e && e.id && e.impor && addMirror({ ...e, type: "reg", yl_id: yl.yl_id })) got = true;
        }
      }
      // Daftar plg apk botol (nama + tgl daftar): salinan lokal untuk tab Tukar Botol di BK
      if (Array.isArray(j.plgDaftar)) {
        const next = JSON.stringify(j.plgDaftar.map((x: any) => ({ id: x.id, tgl: x.tgl, nama: x.nama })));
        if (localStorage.getItem(DAFTAR) !== next) { localStorage.setItem(DAFTAR, next); got = true; }
      }
    }
    if (got) window.dispatchEvent(new CustomEvent("tb-mirror"));
  } catch {
    lastDown = 0; // offline/gagal: coba lagi pada putaran berikutnya
  } finally {
    downBusy = false;
  }
}

// Sekali per YL per HP: kirim ulang salinan lokal supaya catatan lama di server yang belum
// punya pemilik (yl_id/yl_nama) dilengkapi. Server hanya melengkapi, tidak menggandakan.
async function backfillOwner(yl: { yl_id: string; name: string; area: string; sessionToken: string }) {
  const flag = "tb_owner_backfill_v1_" + yl.yl_id;
  try {
    if (localStorage.getItem(flag)) return;
    const arr: any[] = JSON.parse(localStorage.getItem(MIRROR) || "[]");
    if (!Array.isArray(arr)) return;
    let allOk = true;
    for (const e of arr) {
      if (!e || !e.id) continue;
      if (e.yl_id && e.yl_id !== yl.yl_id) continue;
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

export function useTbQueueSync() {
  useEffect(() => {
    let busy = false;
    const pull = async () => {
      const q = (window as any).TbQueue;
      const yl = readYl();
      if (yl) { void backfillOwner(yl); void syncDown(yl); }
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
            if (r.status === 400) { q.hapus(String(e.id)); continue; } // data rusak: buang, jangan diulang terus
            if (!r.ok) continue; // coba lagi nanti (antrean tetap di HP)
            addMirror({ ...e, yl_id: yl.yl_id });
            q.hapus(String(e.id));
            got = true;
          } catch {
            // offline: biarkan di antrean
          }
        }
        if (got) { window.dispatchEvent(new CustomEvent("tb-mirror")); void syncDown(yl, true); }
      } catch {
        // abaikan
      } finally {
        busy = false;
      }
    };
    (window as any).__tbPing = pull;
    pull();
    const iv = setInterval(() => { if (!document.hidden) pull(); }, 8000);
    const vis = () => { if (!document.hidden) { lastDown = 0; pull(); } };
    const onl = () => { lastDown = 0; pull(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", onl);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("online", onl);
      if ((window as any).__tbPing === pull) delete (window as any).__tbPing;
    };
  }, []);
}
