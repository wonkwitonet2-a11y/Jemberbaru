import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { snapRoute, type LL } from "../lib/snapRoute";
import { getStoredManagerPin } from "../lib/storage";
import { useBkSignal } from "../lib/useBkSignal";
import { YlPerangkatCard } from "./YlPerangkatCard";

import { lazyWithRetry } from "../lib/lazyWithRetry";

const BkAdminEmbed = lazyWithRetry(() => import("./BkAdminEmbed").then((m) => ({ default: m.BkAdminEmbed })));

interface SesiKerjaViewProps {
  managerPin?: string;
}

interface SesiItem {
  yl_id: string;
  nama: string;
  area: string;
  status: "belum" | "bekerja" | "selesai";
  rev: number;
  mulai_ms: number | null;
  berhenti_ms: number | null;
  oleh: string;
  diterima_hp: boolean;
  diterima_ms: number | null;
  titik_terakhir_ms: number | null;
}

interface Titik {
  t: number;
  lat: number;
  lng: number;
  acc: number | null;
}

interface RiwayatItem {
  tgl: string;
  status: string;
  mulai_ms: number | null;
  berhenti_ms: number | null;
  titik_terakhir_ms: number | null;
}

declare global {
  interface Window {
    L?: any;
  }
}

const WIB = "Asia/Jakarta";
const jam = (ms?: number | null) =>
  ms ? new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: WIB }).replace(".", ":") : "-";
const jamDetik = (ms: number) =>
  new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: WIB }).replace(/\./g, ":");
const tglLabel = (s: string) =>
  new Date(s + "T00:00:00").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

function jarakM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Perhentian: tinggal minimal 5 menit dalam radius 40 m dari titik awal perhentian. */
function cariPerhentian(pts: Titik[]) {
  const out: { dari: number; sampai: number; lat: number; lng: number }[] = [];
  let i = 0;
  while (i < pts.length) {
    let j = i;
    while (j + 1 < pts.length && jarakM(pts[i], pts[j + 1]) <= 40) j++;
    if (pts[j].t - pts[i].t >= 5 * 60 * 1000) {
      out.push({ dari: pts[i].t, sampai: pts[j].t, lat: pts[i].lat, lng: pts[i].lng });
      i = j + 1;
    } else {
      i++;
    }
  }
  return out;
}

let leafletPromise: Promise<any> | null = null;
function loadLeaflet(): Promise<any> {
  if (window.L) return Promise.resolve(window.L);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.reject(new Error("offline"));
  if (!leafletPromise) {
    leafletPromise = (async () => {
      const bases = [
        "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/",
        "https://unpkg.com/leaflet@1.9.4/dist/",
        "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/",
      ];
      for (const base of bases) {
        try {
          await new Promise<void>((resolve, reject) => {
            const sc = document.createElement("script");
            sc.src = base + "leaflet.js";
            sc.onload = () => resolve();
            sc.onerror = () => {
              sc.remove();
              reject(new Error("gagal"));
            };
            document.head.appendChild(sc);
          });
          if (window.L) {
            const css = document.createElement("link");
            css.rel = "stylesheet";
            css.href = base + "leaflet.css";
            document.head.appendChild(css);
            return window.L;
          }
        } catch {
          /* coba sumber berikutnya */
        }
      }
      throw new Error("leaflet");
    })().catch((e) => {
      leafletPromise = null;
      throw e;
    });
  }
  return leafletPromise;
}

/** Peta jalan (Leaflet + OpenStreetMap). Bila gagal dimuat (offline) tampil gambar skematis garis jejak. */
function JejakMap({ points, stops }: { points: Titik[]; stops: { lat: number; lng: number }[] }) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const [gagal, setGagal] = useState(false);

  useEffect(() => {
    let batal = false;
    if (!points.length) return;
    loadLeaflet()
      .then((L) => {
        if (batal || !elRef.current) return;
        if (!mapRef.current) {
          mapRef.current = L.map(elRef.current, { zoomControl: true });
          L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: "&copy; OpenStreetMap contributors",
          }).addTo(mapRef.current);
          layerRef.current = L.layerGroup().addTo(mapRef.current);
        }
        const g = layerRef.current;
        g.clearLayers();
        const ll = points.map((p) => [p.lat, p.lng]);
        const garis = L.polyline(ll, { color: "#2563eb", weight: 4, opacity: 0.85 }).addTo(g);
        // Tempelkan jejak ke jalan; bila gagal tetap garis lurus
        snapRoute(ll as LL[]).then((sn) => {
          if (batal || !sn || !layerRef.current) return;
          g.removeLayer(garis);
          L.polyline(sn, { color: "#2563eb", weight: 4, opacity: 0.85, lineJoin: "round" }).addTo(g).bringToBack();
        });
        L.circleMarker(ll[0], { radius: 8, color: "#fff", weight: 2, fillColor: "#f97316", fillOpacity: 1 }).bindTooltip("Awal " + jam(points[0].t)).addTo(g);
        const last = points[points.length - 1];
        L.circleMarker(ll[ll.length - 1], { radius: 8, color: "#fff", weight: 2, fillColor: "#dc2626", fillOpacity: 1 }).bindTooltip("Akhir " + jam(last.t)).addTo(g);
        stops.forEach((s) => L.circleMarker([s.lat, s.lng], { radius: 6, color: "#fff", weight: 2, fillColor: "#16a34a", fillOpacity: 0.95 }).addTo(g));
        mapRef.current.fitBounds(L.latLngBounds(ll), { padding: [24, 24], maxZoom: 18 });
        setTimeout(() => mapRef.current && mapRef.current.invalidateSize(), 150);
        setGagal(false);
      })
      .catch(() => !batal && setGagal(true));
    return () => {
      batal = true;
    };
  }, [points, stops]);

  useEffect(
    () => () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    },
    []
  );

  if (!points.length) return null;
  if (gagal) {
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const minLa = Math.min(...lats), maxLa = Math.max(...lats), minLn = Math.min(...lngs), maxLn = Math.max(...lngs);
    const W = 320, H = 240, pad = 14;
    const sx = (maxLn - minLn) || 1e-4, sy = (maxLa - minLa) || 1e-4;
    const k = Math.min((W - pad * 2) / sx, (H - pad * 2) / sy);
    const X = (lng: number) => pad + (lng - minLn) * k;
    const Y = (lat: number) => H - pad - (lat - minLa) * k;
    return (
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 p-2 bg-neutral-50 dark:bg-neutral-900">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-64">
          <polyline fill="none" stroke="#2563eb" strokeWidth="2.5" points={points.map((p) => `${X(p.lng).toFixed(1)},${Y(p.lat).toFixed(1)}`).join(" ")} />
          <circle cx={X(points[0].lng)} cy={Y(points[0].lat)} r="6" fill="#f97316" />
          <circle cx={X(points[points.length - 1].lng)} cy={Y(points[points.length - 1].lat)} r="6" fill="#dc2626" />
        </svg>
        <p className="text-[11px] text-neutral-500 mt-1">Peta jalan butuh internet. Ditampilkan sketsa jejak (oranye = awal, merah = akhir).</p>
      </div>
    );
  }
  return <div ref={elRef} className="w-full h-72 rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-700 z-0" />;
}

const BADGE: Record<SesiItem["status"], { teks: string; kelas: string }> = {
  belum: { teks: "Belum mulai", kelas: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800" },
  bekerja: { teks: "Bekerja", kelas: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800" },
  selesai: { teks: "Selesai", kelas: "bg-neutral-100 text-neutral-700 border-neutral-300 dark:bg-neutral-800 dark:text-neutral-200 dark:border-neutral-600" },
};

export function SesiKerjaView({ managerPin }: SesiKerjaViewProps) {
  const [items, setItems] = useState<SesiItem[]>([]);
  const [hariIni, setHariIni] = useState("");
  const [skew, setSkew] = useState(0); // selisih jam server terhadap HP admin
  const [, setTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string>("");
  const [info, setInfo] = useState("");
  const [pendingAksi, setPendingAksi] = useState<{ ids: string[]; aksi: "mulai" | "berhenti"; label: string } | null>(null);

  const [ylPilih, setYlPilih] = useState("");
  const [tgl, setTgl] = useState("");
  const [riwayat, setRiwayat] = useState<RiwayatItem[]>([]);
  const [points, setPoints] = useState<Titik[]>([]);
  const [jejakLoading, setJejakLoading] = useState(false);
  const [jejakErr, setJejakErr] = useState("");
  const [lihatDaftar, setLihatDaftar] = useState(false);
  const [subTab, setSubTab] = useState<"jejak" | "peta">("jejak");

  const headers = useCallback(
    () => ({ "x-joss-role": "manager", "x-joss-pin": (managerPin || getStoredManagerPin() || "").trim() }),
    [managerPin]
  );

  const muat = useCallback(
    async (senyap = false) => {
      if (!senyap) setLoading(true);
      try {
        const res = await fetch("/api/bk-admin/sesi", { headers: headers() });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j?.ok) {
          setErr(j?.error || "Gagal memuat status sesi kerja.");
          return;
        }
        setErr("");
        setItems(j.items || []);
        setHariIni(j.hari_ini || "");
        setSkew(Number(j.server_ms || Date.now()) - Date.now());
      } catch {
        setErr("Tidak bisa menghubungi server.");
      } finally {
        setLoading(false);
      }
    },
    [headers]
  );

  useEffect(() => {
    void muat();
    const tk = setInterval(() => setTick((x) => x + 1), 30000);
    return () => clearInterval(tk);
  }, [muat]);

  // Realtime: server memberi sinyal saat YL mengirim data / jejak GPS atau admin mengubah sesi.
  // Cadangan polling: 20 dtk bila sinyal putus, 90 dtk bila sinyal aktif.
  useBkSignal({
    url: "/api/bk-admin/stream",
    headers,
    onSignal: () => void muat(true),
    fallbackOffMs: 20000,
    fallbackOnMs: 90000,
  });

  const kirim = async (ids: string[], aksi: "mulai" | "berhenti") => {
    setBusy(aksi + ids.join(","));
    setInfo("");
    try {
      const res = await fetch("/api/bk-admin/sesi", {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ yl_ids: ids, aksi }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) {
        setErr(j?.error || "Perintah gagal dikirim.");
      } else {
        const ubah = (j.hasil || []).filter((h: any) => h.changed).length;
        setInfo(
          ubah
            ? `Perintah ${aksi === "mulai" ? "Mulai" : "Berhenti"} dicatat untuk ${ubah} YL. HP menerimanya saat online (biasanya dalam ±1 menit).`
            : "Tidak ada perubahan (status sudah sesuai)."
        );
        setErr("");
      }
      await muat(true);
    } catch {
      setErr("Tidak bisa menghubungi server.");
    } finally {
      setBusy("");
    }
  };

  const konfirmasi = (ids: string[], aksi: "mulai" | "berhenti", label: string) => {
    if (!ids.length) return;
    setPendingAksi({ ids, aksi, label });
  };

  const bukaRiwayat = useCallback(
    async (yl: string) => {
      setYlPilih(yl);
      setPoints([]);
      setJejakErr("");
      if (!yl) {
        setRiwayat([]);
        return;
      }
      try {
        const res = await fetch(`/api/bk-admin/yl/${encodeURIComponent(yl)}/sesi?hari=45`, { headers: headers() });
        const j = await res.json().catch(() => null);
        if (res.ok && j?.ok) {
          setRiwayat(j.items || []);
          setTgl((cur) => cur || hariIni || (j.items?.[0]?.tgl ?? ""));
        } else setJejakErr(j?.error || "Gagal memuat riwayat sesi.");
      } catch {
        setJejakErr("Tidak bisa menghubungi server.");
      }
    },
    [headers, hariIni]
  );

  useEffect(() => {
    if (!ylPilih || !tgl) return;
    let batal = false;
    (async () => {
      setJejakLoading(true);
      setJejakErr("");
      try {
        const res = await fetch(`/api/bk-admin/yl/${encodeURIComponent(ylPilih)}/jejak?tgl=${encodeURIComponent(tgl)}`, { headers: headers() });
        const j = await res.json().catch(() => null);
        if (batal) return;
        if (res.ok && j?.ok) setPoints(j.points || []);
        else {
          setPoints([]);
          setJejakErr(j?.error || "Gagal memuat jejak.");
        }
      } catch {
        if (!batal) setJejakErr("Tidak bisa menghubungi server.");
      } finally {
        if (!batal) setJejakLoading(false);
      }
    })();
    return () => {
      batal = true;
    };
  }, [ylPilih, tgl, headers]);

  const ringkas = useMemo(() => {
    let m = 0;
    for (let i = 1; i < points.length; i++) {
      const d = jarakM(points[i - 1], points[i]);
      if (d < 500) m += d; // lompatan besar dianggap sinyal GPS meloncat, tidak dihitung
    }
    const stops = cariPerhentian(points);
    return { km: m / 1000, stops };
  }, [points]);

  const sekarang = Date.now() + skew;
  const keterangan = (it: SesiItem) => {
    if (it.status !== "bekerja") return "";
    if (!it.diterima_hp) return "Perintah belum diterima HP (HP offline atau BK belum dibuka).";
    if (!it.titik_terakhir_ms) return "HP sudah menerima perintah, menunggu titik GPS pertama.";
    const menit = Math.max(0, Math.round((sekarang - it.titik_terakhir_ms) / 60000));
    if (menit <= 5) return `GPS aktif · titik terakhir ${menit <= 0 ? "baru saja" : menit + " menit lalu"}.`;
    return `Titik terakhir ${menit} menit lalu (HP offline, layar mati, atau GPS terhenti).`;
  };

  const aktif = items.filter((i) => i.status === "bekerja").length;
  const belum = items.filter((i) => i.status !== "bekerja").map((i) => i.yl_id);
  const sedangKerja = items.filter((i) => i.status === "bekerja").map((i) => i.yl_id);

  return (
    <div className="space-y-2.5">
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 sm:p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Sesi Kerja Hari Ini</h2>
            <p className="text-[11px] text-neutral-500">
              {hariIni ? tglLabel(hariIni) : ""} · {aktif} dari {items.length} YL sedang bekerja
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={!!busy || !belum.length}
              onClick={() => konfirmasi(belum, "mulai", `${belum.length} YL yang belum bekerja`)}
              className="h-8 px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              Mulai semua
            </button>
            <button
              type="button"
              disabled={!!busy || !sedangKerja.length}
              onClick={() => konfirmasi(sedangKerja, "berhenti", `${sedangKerja.length} YL yang sedang bekerja`)}
              className="h-8 px-2.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              Berhenti semua
            </button>
            <button type="button" onClick={() => void muat()} className="h-8 px-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer">
              Muat ulang
            </button>
          </div>
        </div>
        {err && <div className="text-xs rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2">{err}</div>}
        {info && <div className="text-xs rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 px-3 py-2">{info}</div>}
        
      </div>

      <YlPerangkatCard items={items} headers={headers} onMuat={() => void muat(true)} />

      {loading && !items.length ? (
        <div className="text-sm text-neutral-500 p-4">Memuat…</div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {items.map((it) => {
            const b = BADGE[it.status];
            return (
              <div key={it.yl_id} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-neutral-900 dark:text-neutral-100 truncate">{it.nama}</div>
                    <div className="text-[11px] text-neutral-500">Area {it.area || it.yl_id}</div>
                  </div>
                  <span className={`shrink-0 text-[11px] font-bold rounded-md border px-2 py-0.5 ${b.kelas}`}>{b.teks}</span>
                </div>
                <div className="text-xs text-neutral-700 dark:text-neutral-300">
                  {it.status === "belum" && "Belum ada perintah hari ini."}
                  {it.status === "bekerja" && `Bekerja sejak ${jam(it.mulai_ms)}`}
                  {it.status === "selesai" && `Mulai ${jam(it.mulai_ms)} · selesai ${jam(it.berhenti_ms)}`}
                </div>
                {keterangan(it) && <div className="text-[11px] text-neutral-500">{keterangan(it)}</div>}
                <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={!!busy || it.status === "bekerja"}
                    onClick={() => konfirmasi([it.yl_id], "mulai", it.nama)}
                    className="h-8 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {it.status === "selesai" ? "Mulai lagi" : "Mulai"}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy || it.status !== "bekerja"}
                    onClick={() => konfirmasi([it.yl_id], "berhenti", it.nama)}
                    className="h-8 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Berhenti
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTgl(hariIni);
                      setSubTab("jejak");
                      void bukaRiwayat(it.yl_id);
                      setTimeout(() => document.getElementById("riwayat-jejak")?.scrollIntoView({ behavior: "smooth" }), 100);
                    }}
                    className="h-8 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                  >
                    Jejak
                  </button>
                </div>
              </div>
            );
          })}
          {!items.length && !loading && <div className="text-sm text-neutral-500 p-4">Belum ada YL aktif.</div>}
        </div>
      )}

      <div id="riwayat-jejak" className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 sm:p-3 space-y-2">
        <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Perjalanan &amp; Peta</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            value={ylPilih}
            onChange={(e) => void bukaRiwayat(e.target.value)}
            className="h-9 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs sm:text-sm px-2"
          >
            <option value="">Pilih YL…</option>
            {items.map((it) => (
              <option key={it.yl_id} value={it.yl_id}>
                {it.nama} (Area {it.area || it.yl_id})
              </option>
            ))}
          </select>
          <input
            type="date"
            value={tgl}
            max={hariIni || undefined}
            onChange={(e) => setTgl(e.target.value)}
            className="h-9 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs sm:text-sm px-2"
          />
        </div>
        {riwayat.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {riwayat.slice(0, 14).map((r) => (
              <button
                key={r.tgl}
                onClick={() => setTgl(r.tgl)}
                className={`text-[11px] rounded-md border px-2 py-1 ${
                  r.tgl === tgl
                    ? "bg-brand-600 text-white border-brand-600"
                    : "border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200"
                }`}
              >
                {tglLabel(r.tgl)} · {jam(r.mulai_ms)}–{r.berhenti_ms ? jam(r.berhenti_ms) : "…"}
              </button>
            ))}
          </div>
        )}
        {ylPilih && (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 p-0.5">
            {(
              [
                ["jejak", "Jejak GPS"],
                ["peta", "Peta & Rute BK"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubTab(k)}
                className={
                  "h-8 rounded-md text-xs font-semibold " +
                  (subTab === k
                    ? "bg-white dark:bg-neutral-950 text-brand-700 dark:text-brand-300 shadow-sm"
                    : "text-neutral-600 dark:text-neutral-400")
                }
              >
                {l}
              </button>
            ))}
          </div>
        )}

        {subTab === "peta" && ylPilih && (
          <React.Suspense fallback={<div className="text-xs text-neutral-500">Memuat peta…</div>}>
            <BkAdminEmbed
              key={ylPilih}
              inline
              lockPage="Peta"
              ylId={ylPilih}
              ylName={(items.find((x) => x.yl_id === ylPilih))?.nama || ylPilih}
              ylArea={(items.find((x) => x.yl_id === ylPilih))?.area || ""}
              managerPin={managerPin}
              activeMonth={(tgl || hariIni || "").slice(0, 7)}
              initialDate={tgl || hariIni || undefined}
              onBackToAdmin={() => setSubTab("jejak")}
            />
          </React.Suspense>
        )}

        {subTab === "jejak" && (
          <>
          {jejakErr && <div className="text-xs rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2">{jejakErr}</div>}
          {jejakLoading && <div className="text-xs text-neutral-500">Memuat jejak…</div>}
          {ylPilih && !jejakLoading && !jejakErr && !points.length && (
            <div className="text-xs text-neutral-500">Tidak ada titik jejak pada tanggal ini.</div>
          )}
          {points.length > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                {[
                  ["Titik", String(points.length)],
                  ["Jarak", ringkas.km.toFixed(1) + " km"],
                  ["Mulai – akhir", `${jam(points[0].t)} – ${jam(points[points.length - 1].t)}`],
                  ["Perhentian", String(ringkas.stops.length)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 py-2">
                    <div className="text-[10px] uppercase tracking-wide text-neutral-500">{k}</div>
                    <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{v}</div>
                  </div>
                ))}
              </div>
              <JejakMap points={points} stops={ringkas.stops} />
              {ringkas.stops.length > 0 && (
                <div className="text-xs text-neutral-700 dark:text-neutral-300 space-y-0.5">
                  <div className="font-semibold">Perhentian (≥ 5 menit, hijau di peta)</div>
                  {ringkas.stops.map((s, i) => (
                    <div key={i}>
                      {jam(s.dari)} – {jam(s.sampai)} · {Math.round((s.sampai - s.dari) / 60000)} menit
                    </div>
                  ))}
                </div>
              )}
              <button onClick={() => setLihatDaftar((v) => !v)} className="text-xs font-semibold text-brand-700 dark:text-brand-300">
                {lihatDaftar ? "Sembunyikan daftar waktu" : "Tampilkan daftar waktu"}
              </button>
              {lihatDaftar && (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
                  <table className="w-full text-[11px]">
                    <thead className="bg-neutral-50 dark:bg-neutral-950 sticky top-0">
                      <tr>
                        <th className="text-left px-2 py-1">Jam</th>
                        <th className="text-left px-2 py-1">Lat, Lng</th>
                        <th className="text-right px-2 py-1">±m</th>
                      </tr>
                    </thead>
                    <tbody>
                      {points.map((p) => (
                        <tr key={p.t} className="border-t border-neutral-100 dark:border-neutral-800">
                          <td className="px-2 py-0.5 whitespace-nowrap">{jamDetik(p.t)}</td>
                          <td className="px-2 py-0.5 font-mono">
                            {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
                          </td>
                          <td className="px-2 py-0.5 text-right">{p.acc ?? "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          </>
        )}
      </div>

      {pendingAksi && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setPendingAksi(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 shadow-xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              {pendingAksi.aksi === "mulai" ? "Mulai Sesi Kerja?" : "Hentikan Sesi Kerja?"}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              {pendingAksi.aksi === "mulai" ? "Mulai" : "Hentikan"} sesi kerja untuk{" "}
              <b className="text-neutral-900 dark:text-neutral-100">{pendingAksi.label}</b> hari ini?
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingAksi(null)}
                className="h-9 px-3.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingAksi;
                  setPendingAksi(null);
                  void kirim(target.ids, target.aksi);
                }}
                className={`h-9 px-3.5 rounded-lg text-white text-xs font-bold cursor-pointer ${
                  pendingAksi.aksi === "mulai"
                    ? "bg-emerald-700 hover:bg-emerald-800"
                    : "bg-red-700 hover:bg-red-800"
                }`}
              >
                {pendingAksi.aksi === "mulai" ? "Ya, Mulai" : "Ya, Hentikan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default SesiKerjaView;
