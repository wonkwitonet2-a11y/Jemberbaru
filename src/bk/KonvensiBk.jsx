// @ts-nocheck
// Menu KONVENSI di apk BK (per YL, tampilan vertikal, tema BK).
// Data mentah (penjualan harian, botol, arsipBulan, syarat) datang dari Joss lewat sinkron (S.kontes.konvensi);
// hitungannya memakai mesin yang sama dengan admin (src/lib/konvensi.ts). Menu hanya tampil bila admin menyalakan saklar dan memilih YL ini.
import React from "react";
import { hitungKonvensi } from "../lib/konvensi";

const card = "bg-white rounded-xl border border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4";
const fmtN = (n, d = 0) => Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: d });

const STATUS = {
  GUGUR: ["GUGUR", "bg-red-50 text-red-700 border-red-200"],
  "TIDAK LULUS": ["TIDAK LULUS", "bg-red-50 text-red-700 border-red-200"],
  BELUM: ["BELUM LULUS", "bg-amber-50 text-amber-800 border-amber-200"],
  SEMENTARA: ["LULUS SEMENTARA", "bg-emerald-50 text-emerald-700 border-emerald-200"],
  LULUS: ["LULUS", "bg-emerald-50 text-emerald-700 border-emerald-200"],
};
const Chip = ({ s }) => {
  const [t, c] = STATUS[s] || STATUS.BELUM;
  return <span className={"inline-block rounded-md border px-2 py-0.5 text-[12px] sm:text-[13px] font-bold whitespace-nowrap " + c}>{t}</span>;
};
const Bar = ({ nilai, syarat, ok }) => {
  const p = syarat > 0 ? Math.max(0, Math.min(100, (nilai / syarat) * 100)) : 0;
  return (
    <div className="h-2 rounded-full bg-slate-100 overflow-hidden mt-1.5">
      <div className={"h-full rounded-full " + (ok ? "bg-emerald-500" : "bg-red-500")} style={{ width: p + "%" }} />
    </div>
  );
};
function Pesan({ children }) {
  return <div className={card + " text-[15px] text-slate-700"}>{children}</div>;
}

export function KonvensiBk({ S, embedArea = "" }) {
  // Saat admin membuka BK milik YL dari Joss, data tidak ikut state BK: ambil langsung dari Joss per kode area.
  const [live, setLive] = React.useState(null);
  const [liveErr, setLiveErr] = React.useState("");
  React.useEffect(() => {
    if (!embedArea) return undefined;
    let batal = false;
    setLive(null);
    setLiveErr("");
    fetch("/api/getKontesYl?area=" + encodeURIComponent(embedArea))
      .then((r) => r.json())
      .then((j) => { if (batal) return; if (j && j.ok) setLive((j.kontes && j.kontes.konvensi) || { on: false }); else setLiveErr("Data konvensi gagal dimuat dari Joss."); })
      .catch(() => { if (!batal) setLiveErr("Data konvensi gagal dimuat dari Joss."); });
    return () => { batal = true; };
  }, [embedArea]);

  const kv = embedArea ? live : S && S.kontes && S.kontes.konvensi;
  const h = React.useMemo(() => {
    if (!kv || !kv.on || !kv.config) return null;
    return hitungKonvensi(
      { ...kv.config, tahun: kv.tahun },
      {
        sales: kv.sales || {},
        botol: kv.botol || {},
        arsipBulan: kv.arsipBulan || {},
        bulanAdaBotol: kv.bulanAdaBotol,
      },
      kv.tku || "center",
      kv.hari || [],
      kv.hariBuka || {},
      kv.hariIni,
      kv.syarat
    );
  }, [kv]);

  if (embedArea && !kv && !liveErr) return <Pesan>Memuat data konvensi...</Pesan>;
  if (embedArea && liveErr) return <Pesan>{liveErr}</Pesan>;
  if (!kv) return <Pesan>Data konvensi belum masuk. Sambungkan internet lalu sinkron dengan Joss.</Pesan>;
  if (!kv.on || !h) return <Pesan>Konvensi belum dibuka oleh admin untuk Anda.</Pesan>;

  const cfg = kv.config;
  const rata = h.sisaHari === 0 ? h.rataFinal : h.rataSementara;
  const rataOk = rata >= h.syarat;
  const botolRuleOff = !cfg.botol.bulan.on && !cfg.botol.tahun.on;
  const botolOk = botolRuleOff || h.bulanBotol === 0 || !cfg.botol.tahun.on || h.botolRata >= cfg.botol.tahun.min;
  const absOk = !cfg.absen.on || h.absenTotal <= h.absenCfg.maks;

  const ketUtama = h.gugur[0] || h.evaluasi[0] || "";

  return (
    <div className="space-y-2.5">
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[17px] sm:text-[18px] font-extrabold text-slate-900 leading-tight">{cfg.judul} {kv.tahun}</div>
            <div className="text-[13px] text-slate-500 mt-0.5">Penilaian bulan {cfg.bulanMulai}–{cfg.bulanSelesai} · data s/d {kv.hariIni}</div>
          </div>
          <Chip s={h.status} />
        </div>
        {ketUtama && (
          <div className={"mt-2 rounded-lg border px-3 py-2 text-[13px] font-semibold " + (h.gugur.length > 0 || h.status === "TIDAK LULUS" ? "bg-red-50 border-red-200 text-red-700" : h.status === "LULUS" || h.status === "SEMENTARA" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-900")}>
            Keterangan: {ketUtama}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 mt-3">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[14px] sm:text-[15px] font-semibold text-slate-700">{h.sisaHari === 0 ? "Rata-rata tahunan (akhir)" : "Rata-rata tahunan (bln berjalan)"}</span>
              <span className={"text-[16px] sm:text-[17px] font-extrabold tabular-nums " + (rataOk ? "text-slate-900" : "text-red-700")}>{fmtN(rata)} <span className="text-[12px] sm:text-[13px] font-semibold text-slate-500">/ {fmtN(h.syarat)} btl/hr</span></span>
            </div>
            <Bar nilai={rata} syarat={h.syarat} ok={rataOk} />
          </div>
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[14px] sm:text-[15px] font-semibold text-slate-700">Sampah botol (rata2 / bln)</span>
              {botolRuleOff ? (
                <span className="text-[15px] font-bold text-slate-500">Dimatikan <span className="text-[12px] font-semibold">(total {fmtN(h.botolTotal)})</span></span>
              ) : h.bulanBotol === 0 ? (
                <span className="text-[15px] font-bold text-slate-500">Dikecualikan <span className="text-[12px] font-semibold">(total {fmtN(h.botolTotal)})</span></span>
              ) : (
                <span className={"text-[16px] sm:text-[17px] font-extrabold tabular-nums " + (botolOk ? "text-slate-900" : "text-red-700")}>{fmtN(h.botolRata)} <span className="text-[12px] sm:text-[13px] font-semibold text-slate-500">/ {fmtN(cfg.botol.tahun.min)} (total {fmtN(h.botolTotal)})</span></span>
              )}
            </div>
            {!botolRuleOff && h.bulanBotol > 0 && <Bar nilai={h.botolRata} syarat={cfg.botol.tahun.min} ok={botolOk} />}
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[14px] sm:text-[15px] font-semibold text-slate-700">Absensi</span>
            {!cfg.absen.on ? (
              <span className="text-[15px] font-bold text-slate-500">Dimatikan</span>
            ) : (
              <span className={"text-[16px] sm:text-[17px] font-extrabold tabular-nums " + (absOk ? "text-slate-900" : "text-red-700")}>{h.absenTotal}x <span className="text-[12px] sm:text-[13px] font-semibold text-slate-500">/ maks {h.absenCfg.maks}x · sisa {h.sisaAbsen}x</span></span>
            )}
          </div>
        </div>
        <div className="text-[12px] sm:text-[13px] text-slate-500 mt-3">Akm {fmtN(h.akm)} btl · {h.hariBerjalan} dari {h.hariPeriode} hari · batas absen &lt;{fmtN(h.absenCfg.batas)} btl · rata-rata setahun = akm ÷ {h.pembagi}.</div>
      </div>

      {h.gugur.length > 0 && (
        <div className={card + " !border-red-200 !bg-red-50"}>
          <div className="text-[15px] font-bold text-red-700 mb-1">Penyebab gugur</div>
          {h.gugur.map((g, i) => <div key={i} className="text-[14px] sm:text-[15px] text-red-700 font-semibold">• {g}</div>)}
        </div>
      )}

      <div className={card}>
        <div className="text-[15px] font-bold text-slate-900 mb-1">Keterangan &amp; yang perlu diperbaiki</div>
        {h.evaluasi.map((e, i) => <div key={i} className="text-[14px] sm:text-[15px] text-slate-800">• {e}</div>)}
        {h.butuhPerHari != null && h.butuhTotal > 0 && !h.gugur.length && (
          <div className="text-[14px] sm:text-[15px] font-semibold text-slate-900 mt-1">• Kurang {fmtN(h.butuhTotal)} btl lagi dalam {h.sisaHari} hari ({fmtN(h.butuhPerHari)}/hari) untuk mencapai {fmtN(h.syarat)}.</div>
        )}
      </div>

      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-4 py-3 text-[15px] font-bold text-slate-900 border-b border-slate-100">Rekap per bulan berjalan</div>
        <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 px-4 py-1.5 text-[12px] sm:text-[13px] font-bold text-slate-500 border-b border-slate-100">
          <span>Bulan</span><span className="text-right">Rata2/hr</span><span className="text-right">Botol</span><span className="text-right">Absen</span>
        </div>
        <div className="divide-y divide-slate-100">
          {h.bulan.map((b) => (
            <div key={b.bulan} className="px-4 py-2">
              <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 items-center text-[14px] sm:text-[15px] tabular-nums">
                <span className="font-semibold text-slate-800 truncate">{b.nama}{b.mulai && !b.selesai ? <span className="text-[12px] text-slate-500"> (berjalan)</span> : null}</span>
                <span className={"text-right " + (!b.mulai ? "text-slate-400" : b.gagalRata ? "text-red-700 font-bold" : "text-slate-900")}>{b.mulai ? fmtN(b.rata) : "–"}</span>
                <span className={"text-right " + (!b.mulai ? "text-slate-400" : b.gagalBotol ? "text-red-700 font-bold" : b.botolDikecualikan ? "text-slate-400" : "text-slate-900")}>
                  {!b.mulai ? "–" : b.botolDikecualikan ? (b.botol > 0 ? fmtN(b.botol) : "–") : fmtN(b.botol)}
                </span>
                <span className={"text-right " + (!b.mulai ? "text-slate-400" : b.absen > 0 ? "text-red-700 font-bold" : "text-slate-900")}>{b.mulai ? `${b.absen}x` : "–"}</span>
              </div>
              {b.mulai && (
                <div className="flex flex-wrap items-center justify-between gap-2 mt-1">
                  <span className="text-[12px] sm:text-[13px] text-slate-600 font-medium">Rata2 tahunan s/d bln ini: <b className={b.rataKum < h.syarat ? "text-red-700" : "text-slate-900"}>{fmtN(b.rataKum)}</b></span>
                  <Chip s={b.status} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
