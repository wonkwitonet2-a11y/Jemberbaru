import React, { useCallback, useEffect, useState } from "react";

interface Item { yl_id: string; nama: string; area: string; status: "belum" | "bekerja" | "selesai" }
interface Perangkat {
  id: string; label: string; first: number; last: number;
  loc: { lat: number; lng: number; acc: number | null; t: number } | null;
}
interface LogItem { t: number; yl: string; aksi: string }

const WIB = "Asia/Jakarta";
const jam = (ms?: number | null) =>
  ms ? new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: WIB }).replace(".", ":") : "-";
const tglJam = (ms: number) =>
  new Date(ms).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: WIB }).replace(".", ":");
const lalu = (ms: number, now: number) => {
  const m = Math.max(0, Math.round((now - ms) / 60000));
  if (m < 1) return "baru saja";
  if (m < 60) return `${m} menit lalu`;
  const j = Math.floor(m / 60);
  return j < 24 ? `${j} jam lalu` : `${Math.floor(j / 24)} hari lalu`;
};

/**
 * Daftar HP yang dipakai tiap akun YL + lokasi terakhir tiap HP.
 * Lokasi hanya ada bila HP sedang mengirim titik jejak: sesi kerja berjalan dan Joss terbuka di HP YL.
 */
export const YlPerangkatCard: React.FC<{ items: Item[]; headers: () => Record<string, string>; onMuat?: () => void }> = ({ items, headers, onMuat }) => {
  const [buka, setBuka] = useState(false);
  const [ylId, setYlId] = useState("");
  const [devices, setDevices] = useState<Record<string, Perangkat[]>>({});
  const [log, setLog] = useState<LogItem[]>([]);
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState("");
  const [pesan, setPesan] = useState("");
  const [sibuk, setSibuk] = useState(false);

  const muat = useCallback(async () => {
    try {
      const q = ylId ? `?yl=${encodeURIComponent(ylId)}` : "";
      const res = await fetch(`/api/yl-devices${q}`, { headers: headers() });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) { setErr(j?.error || "Gagal memuat daftar HP."); return; }
      setErr("");
      setDevices(j.devices || {});
      setLog(j.log || []);
      setNow(Number(j.now) || Date.now());
    } catch { setErr("Tidak bisa menghubungi server."); }
  }, [headers, ylId]);

  useEffect(() => {
    if (!buka || !ylId) return;
    void muat();
    const tk = setInterval(() => void muat(), 10000);
    return () => clearInterval(tk);
  }, [buka, ylId, muat]);

  const nama = (id: string) => items.find((x) => x.yl_id === id)?.nama || id;
  const aktifYl = items.find((x) => x.yl_id === ylId);
  const daftar = (ylId && devices[ylId]) || [];

  const lacak = async () => {
    if (!ylId) return;
    setSibuk(true); setPesan("");
    try {
      if (aktifYl?.status !== "bekerja") {
        const res = await fetch("/api/bk-admin/sesi", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers() },
          body: JSON.stringify({ yl_id: ylId, aksi: "mulai", oleh: "admin-lacak" }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j?.ok) { setPesan(j?.error || "Gagal mengirim perintah ke HP."); return; }
        onMuat?.();
      }
      setPesan("Perintah terkirim. Lokasi muncul begitu Joss terbuka di HP YL dan GPS aktif (biasanya dalam beberapa detik).");
      void muat();
    } catch { setPesan("Tidak bisa menghubungi server."); }
    finally { setSibuk(false); }
  };

  const hapus = async (id: string) => {
    if (!window.confirm("Hapus HP ini dari daftar? Akan muncul lagi bila YL memakainya.")) return;
    await fetch("/api/yl-devices/hapus", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers() },
      body: JSON.stringify({ yl: ylId, id }),
    }).catch(() => null);
    void muat();
  };

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 sm:p-3 space-y-2">
      <button type="button" onClick={() => setBuka((v) => !v)} className="w-full flex items-center justify-between text-left cursor-pointer">
        <span>
          <span className="block text-sm font-bold text-neutral-900 dark:text-neutral-100">HP & Lokasi YL</span>
          <span className="block text-[11px] text-neutral-500">Lihat HP yang dipakai tiap akun dan lokasi terakhir tiap HP</span>
        </span>
        <span className="text-xs font-bold text-neutral-500">{buka ? "Tutup" : "Buka"}</span>
      </button>

      {buka && (
        <div className="space-y-2">
          <select
            value={ylId}
            onChange={(e) => { setYlId(e.target.value); setPesan(""); }}
            className="w-full h-9 px-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
          >
            <option value="">Pilih YL…</option>
            {items.map((x) => <option key={x.yl_id} value={x.yl_id}>{x.nama} ({x.area})</option>)}
          </select>

          {err && <div className="text-xs rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2">{err}</div>}

          {ylId && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] text-neutral-500">
                  Sesi kerja: <b>{aktifYl?.status === "bekerja" ? "sedang bekerja" : aktifYl?.status === "selesai" ? "selesai" : "belum mulai"}</b>
                </div>
                <button
                  type="button"
                  disabled={sibuk}
                  onClick={() => void lacak()}
                  className="h-8 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                >
                  {aktifYl?.status === "bekerja" ? "Segarkan lokasi" : "Lacak sekarang"}
                </button>
              </div>
              {pesan && <div className="text-xs rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 px-3 py-2">{pesan}</div>}

              {daftar.length === 0 ? (
                <div className="text-xs text-neutral-500 py-2">
                  Belum ada HP tercatat untuk {nama(ylId)}. HP akan tercatat otomatis setelah YL membuka Joss dan sinkron.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {daftar.map((d) => {
                    const online = now - d.last < 2 * 60 * 1000;
                    const lokBaru = d.loc ? now - d.loc.t < 10 * 60 * 1000 : false;
                    return (
                      <div key={d.id} className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-2 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[13px] font-bold text-neutral-900 dark:text-neutral-100 truncate">{d.label}</div>
                            <div className="text-[11px] text-neutral-500">
                              Pertama masuk {tglJam(d.first)} · aktif {lalu(d.last, now)}
                            </div>
                          </div>
                          <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${online ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-neutral-50 text-neutral-600 border-neutral-200"}`}>
                            {online ? "ONLINE" : "OFFLINE"}
                          </span>
                        </div>
                        {d.loc ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                            <span className={lokBaru ? "text-neutral-800 dark:text-neutral-200" : "text-neutral-500"}>
                              Lokasi {jam(d.loc.t)} ({lalu(d.loc.t, now)}){d.loc.acc != null ? ` · ±${d.loc.acc} m` : ""}
                            </span>
                            <a
                              href={`https://www.google.com/maps?q=${d.loc.lat},${d.loc.lng}`}
                              target="_blank" rel="noreferrer"
                              className="text-[11px] font-bold text-blue-700 dark:text-blue-400 underline"
                            >
                              Buka di peta
                            </a>
                          </div>
                        ) : (
                          <div className="text-[12px] text-neutral-500">Belum ada lokasi dari HP ini.</div>
                        )}
                        <div className="text-right">
                          <button type="button" onClick={() => void hapus(d.id)} className="text-[10px] font-semibold text-neutral-400 underline cursor-pointer">Hapus dari daftar</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="text-[10px] text-neutral-500 leading-snug">
                Lokasi hanya terkirim saat sesi kerja berjalan dan Joss sedang terbuka di HP YL. Kalau aplikasi ditutup atau HP mati, yang tampil adalah lokasi terakhir beserta jamnya.
              </div>

              {log.length > 0 && (
                <div className="border-t border-neutral-100 dark:border-neutral-800 pt-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-neutral-500 mb-0.5">Riwayat akses lokasi</div>
                  <ul className="text-[11px] text-neutral-600 dark:text-neutral-400 space-y-0.5">
                    {log.slice(0, 5).map((l, i) => <li key={i}>{tglJam(l.t)} · {nama(l.yl)} · {l.aksi}</li>)}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
