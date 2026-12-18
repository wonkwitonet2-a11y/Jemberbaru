// @ts-nocheck
// Menu KONTES di apk BK (per YL, 4 tabel terstruktur, tema BK).
import React from "react";
import { hitungKontes, kontesDow, kontesRentang } from "../lib/kontes";

const card = "bg-white rounded-xl border border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-2.5 sm:p-3";
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const fmtN = (n, d = 0) => Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: d });
const fmtHari = (t) => HARI[kontesDow(t)] + " " + +t.slice(8) + "/" + +t.slice(5, 7);
const fmtPanjang = (t) => +t.slice(8) + " " + BLN[+t.slice(5, 7) - 1] + " " + t.slice(0, 4);

function Pesan({ children }) {
  return <div className={card + " text-[15px] text-slate-700"}>{children}</div>;
}

export function KontesBk({ S, embedArea = "" }) {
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

  const planH = React.useMemo(() => {
    if (!k || !k.on || !k.rule || !k.setting) return null;
    const allOpen = {};
    kontesRentang(k.rule.mulai, k.rule.selesai).forEach((t) => { allOpen[t] = true; });
    return hitungKontes(k.rule, k.setting, { sales: k.breakdown || {}, pb: {}, botol: {} }, allOpen);
  }, [k]);

  if (embedArea && !k && !liveErr) return <Pesan>Memuat data kontes...</Pesan>;
  if (embedArea && liveErr) return <Pesan>{liveErr}</Pesan>;
  if (!k) return <Pesan>Data kontes belum masuk. Sambungkan internet lalu sinkron dengan Joss.</Pesan>;
  if (k.on === false) return <Pesan>Kontes belum dibuka oleh admin.</Pesan>;
  if (k.belumDiatur || !h || !planH) return <Pesan>Anda belum didaftarkan di kontes “{k.judul || "Kontes"}”.</Pesan>;

  const r = k.rule;
  const lulus = h.status === "LULUS";
  const pct = h.basic > 0 ? Math.max(0, Math.min(100, (h.rata2 / h.basic) * 100)) : 0;
  const hari = h.hari.filter((x) => x.kunjungan);
  const planMap = k.breakdown || {};
  const planPerTgl = new Map(planH.hari.map((x) => [x.tgl, x]));
  const baruB = k.setting.prof === "baruB";
  const extraItems = baruB
    ? (r.extra || []).filter((_, i) => k.setting.ex && k.setting.ex[String(i)])
    : [];
  const syaratBotol = (r.lulus || []).find((x) => x.k === "botol" && x.on)?.v || 0;
  const syaratPb = (r.lulus || []).find((x) => x.k === "pb" && x.on)?.v || 0;

  return (
    <div className="space-y-2">
      <div className={card}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-bold text-[15px] text-slate-900 leading-snug">{k.judul || "Kontes"}</div>
            <div className="text-[12px] text-slate-600">{fmtPanjang(r.mulai)} – {fmtPanjang(r.selesai)}</div>
          </div>
          <span className={"shrink-0 rounded-lg border px-2 py-0.5 text-[12px] font-bold " + (lulus ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-red-50 text-red-700 border-red-200")}>{h.status}</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 items-end">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Grand Total Poin</div>
            <div className="text-2xl font-bold text-red-700 leading-none mt-0.5 tabular-nums">{fmtN(h.totalPoin, 1)}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Rata2 / Basic</div>
            <div className="text-lg font-bold text-slate-900 leading-none mt-0.5 tabular-nums">
              {fmtN(Math.floor(h.rata2))} <span className="text-[12px] font-semibold text-slate-500">/ {fmtN(h.basic)}</span>
            </div>
          </div>
        </div>
        <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div className={"h-full rounded-full " + (h.rata2 >= h.basic ? "bg-emerald-600" : "bg-red-700")} style={{ width: pct + "%" }} />
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-slate-600">
          <span>Total jual {fmtN(h.totalPenjualan)}</span>
          <span>Pembagi {fmtN(h.pembagi)} hr</span>
          {r.absen && r.absen.on && <span className={h.absenKali > r.absen.maks ? "text-red-700 font-semibold" : ""}>Absen {h.absenKali}/{r.absen.maks}</span>}
        </div>
      </div>

      {/* PROGRES BERJALAN (seperti blok "Hari Berjalan" di spreadsheet) */}
      <div className={card}>
        <div className="flex items-center justify-between gap-2">
          <div className="text-[14px] font-bold text-slate-900">Progres Berjalan</div>
          <span className={"shrink-0 rounded-lg border px-2 py-0.5 text-[11px] font-bold " + (h.statusBerjalan.indexOf("ATAS") >= 0 ? "bg-emerald-50 text-emerald-800 border-emerald-200" : h.statusBerjalan === "BELUM MULAI" ? "bg-slate-50 text-slate-600 border-slate-200" : "bg-red-50 text-red-700 border-red-200")}>{h.statusBerjalan}</span>
        </div>
        {h.hariBerjalan > 0 ? (
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
            <div><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Hari ke</div><div className="font-bold text-slate-900 tabular-nums">{h.hariBerjalan} dari {fmtN(h.pembagi)}</div></div>
            <div className="text-right"><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Rata2 Berjalan</div><div className="font-bold text-slate-900 tabular-nums">{fmtN(Math.floor(h.rata2Berjalan))} <span className="text-[12px] font-semibold text-slate-500">/ {fmtN(h.basic)}</span></div></div>
            <div><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Target Basic Sampai Hari Ini</div><div className="font-bold text-slate-900 tabular-nums">{fmtN(h.targetBerjalan)}</div></div>
            <div className="text-right"><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Selisih</div><div className={"font-bold tabular-nums " + (h.selisihBerjalan >= 0 ? "text-emerald-700" : "text-red-700")}>{h.selisihBerjalan >= 0 ? "+" : ""}{fmtN(h.selisihBerjalan)}</div></div>
          </div>
        ) : (
          <div className="mt-1 text-[12px] text-slate-500">Kontes belum berjalan. Setelah kunjungan pertama, progres tampil di sini.</div>
        )}
      </div>

      {/* 1. TABEL BREAKDOWN KONTES */}
      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100 flex items-center justify-between gap-2">
          <span>1. Breakdown Kontes</span>
          <span className="text-[12px] font-semibold text-slate-500">Est. Poin {fmtN(planH.poinHarian, 1)}</span>
        </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                  <th className="px-3 py-2 text-left">Tanggal</th>
                  <th className="px-3 py-2 text-right">Target Plan</th>
                  <th className="px-3 py-2 text-right">Est. Poin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hari.map((x) => {
                  const pv = planMap[x.tgl];
                  const px = planPerTgl.get(x.tgl);
                  return (
                    <tr key={x.tgl}>
                      <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{fmtHari(x.tgl)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-900">{pv > 0 ? fmtN(pv) : <span className="text-slate-400">–</span>}</td>
                      <td className="px-3 py-2 text-right">
                        {px && px.poin > 0 ? (
                          <span className="font-bold text-slate-800">
                            {fmtN(px.poin, 1)}
                            {px.kali > 1 && <span className="ml-1 rounded bg-amber-50 text-amber-800 border border-amber-200 px-1 text-[11px]">×{px.kali}</span>}
                          </span>
                        ) : <span className="text-slate-400">0</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                  <td className="px-3 py-2">Total / Rata2 (÷ {planH.pembagi})</td>
                  <td className="px-3 py-2 text-right">{fmtN(planH.totalPenjualan)} <span className="block text-[11px] font-semibold text-slate-500">Rata2 {fmtN(Math.floor(planH.rata2))} / {fmtN(planH.basic)}</span></td>
                  <td className="px-3 py-2 text-right text-red-700">{fmtN(planH.poinHarian, 1)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

      {/* 2. TABEL REALISASI PENJUALAN HARIAN SESUAI KUNJUNGAN */}
      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100">
          2. Realisasi Penjualan Harian
        </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                  <th className="px-3 py-2 text-left">Tanggal</th>
                  <th className="px-3 py-2 text-right">Realisasi</th>
                  <th className="px-3 py-2 text-right">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hari.map((x) => (
                  <tr key={x.tgl}>
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{fmtHari(x.tgl)}</td>
                    <td className={"px-3 py-2 text-right font-semibold " + (x.absen ? "text-red-700 font-bold" : "text-slate-900")}>
                      {x.sales === null ? <span className="text-slate-400">–</span> : fmtN(x.sales)}
                    </td>
                    <td className="px-3 py-2 text-right text-[12px]">
                      {x.absen ? <span className="font-bold text-red-700">Absen (&lt;{fmtN(r.absen.batas)})</span>
                        : x.sales === null ? <span className="text-slate-400">–</span>
                        : <span className="text-emerald-700 font-semibold">Masuk</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                  <td className="px-3 py-2">Total / Rata2 (÷ {h.pembagi})</td>
                  <td className="px-3 py-2 text-right">{fmtN(h.totalPenjualan)} <span className="block text-[11px] font-semibold text-slate-500">Rata2 {fmtN(Math.floor(h.rata2))} / {fmtN(h.basic)}</span></td>
                  <td className="px-3 py-2 text-right">{r.absen && r.absen.on ? `Absen ${h.absenKali}/${r.absen.maks}` : "–"}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

      {/* 2b. RINCIAN PER VARIAN (YO/OM/OS/YT) */}
      {(() => {
        const sv = (k.data && k.data.salesV) || {};
        const baris = hari.filter((x) => sv[x.tgl]);
        if (baris.length === 0) return null;
        const jenis = ["yo", "om", "os", "yt"];
        const akum = { yo: 0, om: 0, os: 0, yt: 0 };
        baris.forEach((x) => jenis.forEach((j) => { akum[j] += Number(sv[x.tgl][j]) || 0; }));
        const bagi = h.pembagi > 0 ? h.pembagi : 1;
        return (
          <div className={card + " !p-0 overflow-hidden"}>
            <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100">Rincian per Jenis (YO · OM · OS · YT)</div>
            <div className="overflow-x-auto">
              <table className="w-full text-[14px] tabular-nums">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                    <th className="px-3 py-2 text-left">Tanggal</th>
                    {jenis.map((j) => <th key={j} className="px-2 py-2 text-right uppercase">{j}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {baris.map((x) => (
                    <tr key={x.tgl}>
                      <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{fmtHari(x.tgl)}</td>
                      {jenis.map((j) => <td key={j} className="px-2 py-2 text-right text-slate-900">{fmtN(Number(sv[x.tgl][j]) || 0)}</td>)}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                    <td className="px-3 py-2">Akumulasi</td>
                    {jenis.map((j) => <td key={j} className="px-2 py-2 text-right">{fmtN(akum[j])}</td>)}
                  </tr>
                  <tr className="bg-slate-50 font-bold text-slate-900">
                    <td className="px-3 py-2">Rata2 (÷ {fmtN(h.pembagi)})</td>
                    {jenis.map((j) => <td key={j} className="px-2 py-2 text-right">{fmtN(Math.floor(akum[j] / bagi))}</td>)}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })()}

      {/* 3. TABEL SAMPAH BOTOL + PB HARIAN SESUAI KUNJUNGAN */}
      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100">
          3. Sampah Botol &amp; PB Harian
        </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                  <th className="px-3 py-2 text-left">Tanggal</th>
                  <th className="px-3 py-2 text-right">Sampah Botol</th>
                  <th className="px-3 py-2 text-right">PB</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hari.map((x) => (
                  <tr key={x.tgl}>
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{fmtHari(x.tgl)}</td>
                    <td className={"px-3 py-2 text-right font-semibold " + (x.botol > 0 ? "text-slate-900" : "text-slate-400")}>{fmtN(x.botol)}</td>
                    <td className={"px-3 py-2 text-right font-semibold " + (x.pb > 0 ? "text-slate-900" : "text-slate-400")}>{fmtN(x.pb)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold border-t border-slate-200 text-slate-900">
                  <td className="px-3 py-2">Total Periode</td>
                  <td className={"px-3 py-2 text-right " + (syaratBotol && h.totalBotol >= syaratBotol ? "text-emerald-700" : "")}>
                    {fmtN(h.totalBotol)}
                    {syaratBotol > 0 && <span className="block text-[11px] font-semibold text-slate-500">syarat {fmtN(syaratBotol)}</span>}
                  </td>
                  <td className={"px-3 py-2 text-right " + (syaratPb && h.totalPb >= syaratPb ? "text-emerald-700" : "")}>
                    {fmtN(h.totalPb)}
                    {syaratPb > 0 && <span className="block text-[11px] font-semibold text-slate-500">syarat {fmtN(syaratPb)}</span>}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

      {/* 4. TABEL POIN HARIAN + BONUS TERPISAH + GRAND TOTAL POIN */}
      <div className={card + " !p-0 overflow-hidden"}>
        <div className="px-3 py-2 text-[14px] font-bold text-slate-900 border-b border-slate-100">
          4. Poin Harian, Poin Bonus &amp; Grand Total Poin
        </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] tabular-nums">
              <thead>
                <tr className="bg-slate-50 text-slate-600 text-[12px] font-bold border-b border-slate-200">
                  <th className="px-3 py-2 text-left">Tanggal</th>
                  <th className="px-3 py-2 text-center">Pengali</th>
                  <th className="px-3 py-2 text-right">Poin Harian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hari.map((x) => (
                  <tr key={x.tgl}>
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{fmtHari(x.tgl)}</td>
                    <td className="px-3 py-2 text-center">
                      {x.tanpaPoin ? <span className="text-[12px] text-slate-400">tanpa</span>
                        : x.kali > 1 ? <span className="rounded bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 text-[12px] font-bold">×{x.kali}</span>
                        : <span className="text-slate-500 text-[12px]">1×</span>}
                    </td>
                    <td className={"px-3 py-2 text-right font-bold " + (x.poin > 0 ? "text-slate-900" : "text-slate-400")}>
                      {x.tanpaPoin ? "0" : `+${fmtN(x.poin, 1)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 space-y-1.5 text-[14px] tabular-nums">
            <div className="flex items-center justify-between font-bold text-slate-900">
              <span>Total Poin Harian</span>
              <span>{fmtN(h.poinHarian, 1)}</span>
            </div>
            <div className="flex items-center justify-between text-slate-700">
              <span>Bonus Kenaikan Rata2</span>
              <span className="font-semibold">{fmtN(h.poinKenaikan)}</span>
            </div>
            <div className="flex items-center justify-between text-slate-700">
              <span>Bonus Sampah Botol ({fmtN(h.totalBotol)} btl)</span>
              <span className="font-semibold">{fmtN(h.poinBotol)}</span>
            </div>
            {baruB && (
              <>
                {extraItems.length > 0 ? extraItems.map((ex, idx) => (
                  <div key={idx} className="flex items-center justify-between text-slate-700">
                    <span className="truncate pr-2">Bonus Lain · {ex.l}</span>
                    <span className="font-semibold shrink-0">{fmtN(ex.p)}</span>
                  </div>
                )) : (
                  <div className="flex items-center justify-between text-slate-700">
                    <span>Bonus Lain</span>
                    <span className="font-semibold">{fmtN(h.poinExtra)}</span>
                  </div>
                )}
              </>
            )}
            <div className="flex items-center justify-between font-bold text-slate-800 border-t border-slate-200 pt-1.5">
              <span>Total Poin Bonus</span>
              <span>{fmtN(h.totalBonus, 1)}</span>
            </div>
            <div className="flex items-center justify-between font-extrabold text-[16px] text-red-700 border-t border-slate-300 pt-2">
              <span>Grand Total Poin</span>
              <span>{fmtN(h.totalPoin, 1)}</span>
            </div>
          </div>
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

      {r.note && <div className={card + " text-[13px] text-slate-600 whitespace-pre-line leading-relaxed"}>{r.note}</div>}
    </div>
  );
}
