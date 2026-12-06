import { useEffect } from "react";

// Mengambil antrean Tukar Botol dari aplikasi Android (TbQueue), mengirimnya ke server Joss,
// lalu menyimpan salinan di localStorage ("tb_entries_v1") agar menu Tukar Botol di BK bisa membacanya.
// Hanya berjalan saat YL login di Joss: setiap catatan dikirim bersama yl_id + sessionToken YL itu, jadi pemiliknya pasti
// YL yang login. Kalau belum ada login YL, antrean dibiarkan di HP. Di luar aplikasi Android (tanpa TbQueue) tidak melakukan apa-apa.
const MIRROR = "tb_entries_v1";

function readYl(): { yl_id: string; name: string; sessionToken: string } | null {
  try {
    const s = JSON.parse(localStorage.getItem("yakult_session") || "null");
    if (s && s.role === "yl" && s.yl_id && s.sessionToken) {
      return { yl_id: String(s.yl_id), name: String(s.name || s.yl_id), sessionToken: String(s.sessionToken) };
    }
  } catch {
    // sesi rusak: anggap belum login
  }
  return null;
}

function addMirror(e: any) {
  try {
    const raw = localStorage.getItem(MIRROR);
    const a: any[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(a) || a.some((x) => x && x.id === e.id)) return;
    a.push(e);
    localStorage.setItem(MIRROR, JSON.stringify(a.slice(-1500)));
  } catch {
    // penyimpanan penuh/diblokir: abaikan
  }
}

export function useTbQueueSync() {
  useEffect(() => {
    let busy = false;
    const pull = async () => {
      const q = (window as any).TbQueue;
      const yl = readYl();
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
              body: JSON.stringify({ entry: e, yl_id: yl.yl_id, name: yl.name, sessionToken: yl.sessionToken }),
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
        if (got) window.dispatchEvent(new CustomEvent("tb-mirror"));
      } catch {
        // abaikan
      } finally {
        busy = false;
      }
    };
    (window as any).__tbPing = pull;
    pull();
    const iv = setInterval(pull, 8000);
    const vis = () => { if (!document.hidden) pull(); };
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", vis);
      if ((window as any).__tbPing === pull) delete (window as any).__tbPing;
    };
  }, []);
}
