// @ts-nocheck
// Menu KONVENSI di apk BK (per YL, tampilan tabel bulanan, tema BK).
import React from "react";
import { hitungKonvensi } from "../lib/konvensi";

const card = "bg-white rounded-xl border border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-2.5 sm:p-3";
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
  return <span className={"inline-block rounded-md border px-2 py-0.5 text-[11px] sm:text-[12px] font-bold whitespace-nowrap " + c}>{t}</span>;
};
function Pesan({ children }) {
  return <div className={card + " text-[15px] text-slate-700"}>{children}</div>;
}

export function KonvensiBk({ S, embedArea = "" }) {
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
  const botolOn = !!cfg.botol?.bulan?.on || !!cfg.botol?.tahun?.on;
  const botolOk = !botolOn || h.bulanBotol === 0 || !cfg.botol.tahun.on || h.botolRata >= cfg.botol.tahun.min;
  const absOk = !cfg.absen.on || h.absenTotal <= h.absenCfg.maks;
  const selisih = rata - h.syarat;

  return (
    <div className="space-y-2">
      {/* RINGKASAN STATUS KONVENSI */}
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[15px] sm:text-[16px] font-extrabold text-slate-900 leading-tight">{cfg.judul} {kv.tahun}</div>
            <div className="text-[12px] text-slate-500 mt-0.5">Bln {cfg.bulanMulai}–{cfg.bulanSelesai} · s/d {kv.hariIni}</div>
          </div>
          <Chip s={h.status} />
        </div>

        <div className="mt-2 grid grid-cols-3 gap-1.5 text-center border border-slate-100 rounded-lg p-1.5 bg-slate-50 tabular-nums">
          <div>
            <div className="text-[11px] font-bold uppercase text-slate-500">{h.sisaHari === 0 ? "Rata2 Akhir" : "Rata2 Jalan"}</div>
            <div className={"text-[15px] font-extrabold " + (rataOk ? "text-emerald-700" : "text-red-700")}>{fmtN(rata)}</div>
            <div className="text-[11px] text-slate-500">syarat {fmtN(h.syarat)}</div>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase text-slate-500">Selisih</div>
            <div className={"text-[15px] font-extrabold " + (selisih >= 0 ? "text-emerald-700" : "text-red-700")}>
              {selisih >= 0 ? `+${fmtN(selisih)}` : fmtN(selisih)}
            </div>
            <div className="text-[11px] text-slate-500">{h.butuhPerHari != null && h.butuhTotal > 0 ? `butuh ${fmtN(h.butuhPerHari)}/hr` : `${h.hariBerjalan}/${h.pembagi} hr`}</div>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase text-slate-500">Akm</div>
            <div className="text-[15px] font-extrabold text-slate-900">{fmtN(h.akm)}</div>
            <div className="text-[11px] text-slate-500">{cfg.absen.on ? `absen ${h.absenTotal}/${h.absenCfg.maks}x` : "btl"}</div>
          </div>
        </div>

        {h.gugur.length > 0 && (
          <div className="mt-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[12px] text-red-700 font-semibold space-y-0.5">
            {h.gugur.map((g, i) => <div key={i}>• {g}</div>)}
          </div>
        )}
      </div>

      {/* 1. TABEL RATA-RATA PENJUALAN BULANAN */}
      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100 flex items-center justify-between gap-2">
          <span>Tabel Rata-Rata Penjualan</span>
          {cfg.rataBulan?.on && <span className="text-[12px] font-semibold text-slate-500">Min bln {fmtN(cfg.rataBulan.min)}</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] sm:text-[14px] tabular-nums">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                <th className="px-3 py-2 text-left">Bulan</th>
                <th className="px-3 py-2 text-right">Rata2/Hr</th>
                <th className="px-3 py-2 text-right">s/d Kum</th>
                <th className="px-3 py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {h.bulan.map((b) => (
                <tr key={b.bulan}>
                  <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">
                    {b.nama}{b.mulai && !b.selesai ? <span className="text-[11px] text-slate-500"> (jalan)</span> : null}
                  </td>
                  <td className={"px-3 py-2 text-right font-semibold " + (!b.mulai ? "text-slate-400" : b.gagalRata ? "text-red-700 font-bold" : "text-slate-900")}>
                    {b.mulai ? fmtN(b.rata) : "–"}
                  </td>
                  <td className={"px-3 py-2 text-right font-bold " + (!b.mulai ? "text-slate-400" : b.rataKum < h.syarat ? "text-red-700" : "text-slate-900")}>
                    {b.mulai ? fmtN(b.rataKum) : "–"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {b.mulai ? <Chip s={b.status} /> : <span className="text-[12px] text-slate-400">–</span>}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                <td className="px-3 py-2">{h.sisaHari === 0 ? "Akhir" : "Berjalan"}</td>
                <td className="px-3 py-2 text-right">Akm {fmtN(h.akm)}</td>
                <td className={"px-3 py-2 text-right " + (rataOk ? "text-emerald-700" : "text-red-700")}>{fmtN(rata)} / {fmtN(h.syarat)}</td>
                <td className="px-3 py-2 text-right"><Chip s={h.status} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* 2. TABEL SAMPAH BOTOL BULANAN (SESUAI SAKLAR ADMIN) */}
      {botolOn && (
        <div className={card + " !p-0 overflow-hidden"}>
          <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100 flex items-center justify-between gap-2">
            <span>Tabel Sampah Botol</span>
            <span className="text-[12px] font-semibold text-slate-500">
              {cfg.botol.tahun.on ? `Syarat ${fmtN(cfg.botol.tahun.min)}/bln` : `Min ${fmtN(cfg.botol.bulan.min)}/bln`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] sm:text-[14px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                  <th className="px-3 py-2 text-left">Bulan</th>
                  <th className="px-3 py-2 text-right">Sampah Botol</th>
                  <th className="px-3 py-2 text-right">Ket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {h.bulan.map((b) => (
                  <tr key={b.bulan}>
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{b.nama}</td>
                    <td className={"px-3 py-2 text-right font-semibold " + (!b.mulai ? "text-slate-400" : b.gagalBotol ? "text-red-700 font-bold" : b.botolDikecualikan ? "text-slate-400" : "text-slate-900")}>
                      {!b.mulai ? "–" : fmtN(b.botol)}
                    </td>
                    <td className="px-3 py-2 text-right text-[12px]">
                      {!b.mulai ? <span className="text-slate-400">–</span>
                        : b.botolDikecualikan ? <span className="text-slate-400">kecuali</span>
                        : b.gagalBotol ? <span className="font-bold text-red-700">kurang</span>
                        : <span className="text-emerald-700 font-semibold">ok</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                  <td className="px-3 py-2">Total / Rata2</td>
                  <td className="px-3 py-2 text-right">{fmtN(h.botolTotal)}</td>
                  <td className={"px-3 py-2 text-right " + (botolOk ? "text-emerald-700" : "text-red-700")}>
                    {h.bulanBotol === 0 ? "kecuali" : `${fmtN(h.botolRata)}/bln`}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* 3. TABEL ABSENSI BULANAN (SESUAI SAKLAR ADMIN) */}
      {cfg.absen.on && (
        <div className={card + " !p-0 overflow-hidden"}>
          <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100 flex items-center justify-between gap-2">
            <span>Tabel Absensi</span>
            <span className="text-[12px] font-semibold text-slate-500">Batas &lt;{fmtN(h.absenCfg.batas)} btl</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] sm:text-[14px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                  <th className="px-3 py-2 text-left">Bulan</th>
                  <th className="px-3 py-2 text-right">Absen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {h.bulan.map((b) => (
                  <tr key={b.bulan}>
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{b.nama}</td>
                    <td className={"px-3 py-2 text-right font-semibold " + (!b.mulai ? "text-slate-400" : b.absen > 0 ? "text-red-700 font-bold" : "text-slate-900")}>
                      {b.mulai ? `${b.absen}x` : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                  <td className="px-3 py-2">Total Absen</td>
                  <td className={"px-3 py-2 text-right " + (absOk ? "text-slate-900" : "text-red-700")}>
                    {h.absenTotal}x / maks {h.absenCfg.maks}x (sisa {h.sisaAbsen}x)
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
