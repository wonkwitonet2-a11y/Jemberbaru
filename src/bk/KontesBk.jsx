// @ts-nocheck
// Menu KONTES di apk BK (per YL, tampilan vertikal, tema BK).
// Aturan, penjualan, PB, dan botol datang dari Joss lewat sinkron (S.kontes); hitungannya memakai mesin yang sama dengan admin.
import React from "react";
import { hitungKontes, kontesDow } from "../lib/kontes";

const card = "bg-white rounded-xl border border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4";
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const fmtN = (n, d = 0) => Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: d });
const fmtHari = (t) => HARI[kontesDow(t)] + " " + +t.slice(8) + "/" + +t.slice(5, 7);
const fmtPanjang = (t) => +t.slice(8) + " " + BLN[+t.slice(5, 7) - 1] + " " + t.slice(0, 4);

function Pesan({ children }) {
  return <div className={card + " text-[15px] text-slate-700"}>{children}</div>;
}

export function KontesBk({ S, embedArea = "" }) {
  // Saat admin membuka BK milik YL dari Joss, data kontes tidak ikut state BK: ambil langsung dari Joss per kode area.
  const [live, setLive] = React.useState(null);
  const [liveErr, setLiveErr] = React.useState("");
  React.useEffect(() => {
    if (!embedArea) return undefined;
    let batal = false;
    setLive(null);
    setLiveErr("");
    fetch("/api/getKontesYl?area=" + encodeURIComponent(embedArea))
      .then((r) => r.json())
      .then((j) => { if (batal) return; if (j && j.ok) setLive(j.kontes || null); else setLiveErr("Data kontes gagal dimuat dari Joss."); })
      .catch(() => { if (!batal) setLiveErr("Data kontes gagal dimuat dari Joss."); });
    return () => { batal = true; };
  }, [embedArea]);
  const k = embedArea ? live : S && S.kontes;
  const h = React.useMemo(() => {
    if (!k || !k.on || !k.rule || !k.setting) return null;
    return hitungKontes(k.rule, k.setting, k.data || { sales: {}, pb: {}, botol: {} }, k.hariBuka || {});
  }, [k]);

  if (embedArea && !k && !liveErr) return <Pesan>Memuat data kontes...</Pesan>;
  if (embedArea && liveErr) return <Pesan>{liveErr}</Pesan>;
  if (!k) return <Pesan>Data kontes belum masuk. Sambungkan internet lalu sinkron dengan Joss.</Pesan>;
  if (k.on === false) return <Pesan>Kontes belum dibuka oleh admin.</Pesan>;
  if (k.belumDiatur || !h) return <Pesan>Anda belum didaftarkan di kontes “{k.judul || "Kontes"}”. Hubungi admin untuk mengatur kelompok dan profil Anda.</Pesan>;

  const r = k.rule;
  const lulus = h.status === "LULUS";
  const pct = h.basic > 0 ? Math.max(0, Math.min(100, (h.rata2 / h.basic) * 100)) : 0;
  const hari = h.hari.filter((x) => x.kunjungan);
  const baruB = k.setting.prof === "baruB";
  const baris = [
    ["Poin harian", h.poinHarian],
    ["Bonus rata-rata", h.poinKenaikan],
    ["Bonus sampah botol", h.poinBotol],
    ...(baruB ? [["Bonus lain", h.poinExtra]] : []),
  ];

  return (
    <div className="space-y-2.5">
      <div className={card}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-bold text-base text-slate-900 leading-snug">{k.judul || "Kontes"}</div>
            <div className="text-[13px] text-slate-600 mt-0.5">{fmtPanjang(r.mulai)} – {fmtPanjang(r.selesai)}</div>
          </div>
          <span className={"shrink-0 rounded-lg border px-2.5 py-1 text-[13px] font-bold " + (lulus ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-red-50 text-red-700 border-red-200")}>{h.status}</span>
        </div>
        <div className="mt-3 flex items-end justify-between gap-3">
          <div>
            <div className="text-[13px] font-semibold uppercase tracking-wide text-slate-500">Total poin</div>
            <div className="text-3xl font-bold text-red-700 leading-none mt-1">{fmtN(h.totalPoin, 1)}</div>
          </div>
          {!lulus && <div className="text-[13px] text-slate-600 text-right max-w-[12rem]">Poin baru diakui bila status LULUS.</div>}
        </div>
      </div>

      <div className={card}>
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-[15px] font-bold text-slate-900">Rata-rata penjualan</div>
          <div className="text-[13px] text-slate-600">basic {fmtN(h.basic)}</div>
        </div>
        <div className="mt-1 text-2xl font-bold text-slate-900">{fmtN(Math.floor(h.rata2))} <span className="text-[15px] font-semibold text-slate-500">btl/hari</span></div>
        <div className="mt-2 h-2.5 rounded-full bg-slate-100 overflow-hidden">
          <div className={"h-full rounded-full " + (h.rata2 >= h.basic ? "bg-emerald-600" : "bg-red-700")} style={{ width: pct + "%" }} />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-600">
          <span>Total jual {fmtN(h.totalPenjualan)}</span>
          <span>Pembagi {fmtN(h.pembagi)} hari</span>
          {r.absen && r.absen.on && <span className={h.absenKali > r.absen.maks ? "text-red-700 font-semibold" : ""}>Absen {h.absenKali} dari maks {r.absen.maks}</span>}
        </div>
      </div>

      <div className={card}>
        <div className="text-[15px] font-bold text-slate-900 mb-2">Rincian poin</div>
        <div className="divide-y divide-slate-100">
          {baris.map(([l, v]) => (
            <div key={l} className="flex items-center justify-between py-1.5 text-[15px]">
              <span className="text-slate-700">{l}</span>
              <span className="font-semibold text-slate-900">{fmtN(v, 1)}</span>
            </div>
          ))}
          <div className="flex items-center justify-between py-1.5 text-[15px]">
            <span className="font-bold text-slate-900">Total</span>
            <span className="font-bold text-red-700">{fmtN(h.totalPoin, 1)}</span>
          </div>
        </div>
        <div className="mt-2 text-[13px] text-slate-600">PB {fmtN(h.totalPb)} · Botol {fmtN(h.totalBotol)} btl</div>
      </div>

      <div className={card}>
        <div className="text-[15px] font-bold text-slate-900 mb-2">Syarat lulus</div>
        <ul className="space-y-1.5">
          {h.syarat.map((x, i) => (
            <li key={i} className={"flex gap-2 text-[14px] leading-snug " + (x.ok ? "text-emerald-800" : "text-red-700")}>
              <span className="shrink-0 font-bold">{x.ok ? "✓" : "✗"}</span>
              <span>{x.teks}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-4 py-3 text-[15px] font-bold text-slate-900 border-b border-slate-100">Harian</div>
        <div className="divide-y divide-slate-100">
          {hari.map((x) => (
            <div key={x.tgl} className="flex items-center justify-between gap-2 px-4 py-2 text-[15px]">
              <span className="w-24 shrink-0 font-semibold text-slate-800">{fmtHari(x.tgl)}</span>
              <span className={"flex-1 text-right " + (x.absen ? "text-red-700 font-bold" : "text-slate-900")}>
                {x.sales === null ? <span className="text-slate-400">–</span> : fmtN(x.sales)}
                {x.absen && <span className="ml-1 text-[13px] font-semibold">absen</span>}
              </span>
              <span className="w-28 shrink-0 text-right">
                {x.tanpaPoin ? <span className="text-[13px] text-slate-500">tanpa poin</span>
                  : x.poin > 0 ? (
                    <span className="font-bold text-slate-900">
                      +{fmtN(x.poin, 1)}
                      {x.kali > 1 && <span className="ml-1 rounded bg-amber-50 text-amber-800 border border-amber-200 px-1 text-[13px] font-bold">×{x.kali}</span>}
                    </span>
                  ) : <span className="text-slate-400">0</span>}
              </span>
            </div>
          ))}
        </div>
      </div>

      {r.note && <div className={card + " text-[13px] text-slate-600 whitespace-pre-line leading-relaxed"}>{r.note}</div>}
      <div className="text-[13px] text-slate-500 text-center px-2">Data diperbarui setiap sinkron dengan Joss.</div>
    </div>
  );
}
