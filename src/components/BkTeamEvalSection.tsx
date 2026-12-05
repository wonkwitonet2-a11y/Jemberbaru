import React, { useCallback, useEffect, useMemo, useState } from "react";
import { safeFetchJson } from "../lib/safeFetch";

// Rangkuman Evaluasi BK (harian & mingguan) dari SEMUA YL, ditampilkan di bagian paling bawah Evaluasi Harian admin.
// Angka dihitung server dengan aturan yang sama seperti Evaluasi Harian/Mingguan di dashboard BK tiap YL
// (per tanggal kunjungan, pembanding = hari yang sama minggu lalu). Server hanya mengirim angka ringkas.

type Team = { tot: number; pagi: number; sore: number; plg: number; rk: number; ra: number; rb: number; pbN: number; pbBot: number; cats: Record<string, number>; yl: number };
type DayRow = { i: number; tot: number; plg: number; rk: number; ra: number; rb: number; pbN: number; cats?: Record<string, number> };
type Extra = { tgt?: number; real?: number; bb?: number };
const normA = (v: any) => { const d = String(v ?? "").replace(/\D/g, ""); return d ? d.slice(-2).padStart(2, "0") : ""; };
const areaOfName = (n: any) => { const m = String(n ?? "").trim().match(/^(?:Area\s*)?(\d{1,3})(?!\d)/i); return m ? normA(m[1]) : ""; };
type Payload = {
  found: boolean;
  yls: { id: string; nama: string; area: string }[];
  days: Record<string, { team: Team; prev: { tot: number; plg: number; rb: number; yl: number }; rows: DayRow[] }>;
  weeks: any[];
};

function Spark({ vals }: { vals: number[] }) {
  if (vals.length < 2) return null;
  const W = 120, H = 28, max = Math.max(...vals, 1), min = Math.min(...vals, 0);
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * W},${H - 2 - ((v - min) / (max - min || 1)) * (H - 4)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-7 text-brand-600 dark:text-brand-400" preserveAspectRatio="none" aria-label="Tren botol per hari">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const fmt = (n: number) => new Intl.NumberFormat("id-ID").format(Math.round(n || 0));
const HARI3 = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const BLN3 = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const dLabel = (d: string) => {
  const dt = new Date(d + "T00:00:00");
  return `${HARI3[dt.getDay()]} ${dt.getDate()} ${BLN3[dt.getMonth()]}`;
};
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const buyCls = (p: number) =>
  p >= 80 ? "text-emerald-700 dark:text-emerald-400" : p >= 60 ? "text-amber-700 dark:text-amber-400" : "text-red-700 dark:text-red-400";
const buyLbl = (p: number) => (p >= 80 ? "Bagus" : p >= 60 ? "Cukup" : "Perlu ditingkatkan");

function Delta({ cur, prev, label }: { cur: number; prev: number; label: string }) {
  if (!(prev > 0)) return <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Belum ada pembanding {label}</span>;
  const diff = cur - prev;
  const p = Math.round((diff / prev) * 100);
  const up = diff >= 0;
  return (
    <span className={`text-[11px] font-bold ${up ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
      {up ? "▲" : "▼"} {up ? "+" : "−"}{fmt(Math.abs(diff))} btl ({up ? "+" : "−"}{Math.abs(p)}%) <span className="font-medium text-neutral-500 dark:text-neutral-400">vs {label} ({fmt(prev)})</span>
    </span>
  );
}

function Funnel({ plg, rk, ra, rb }: { plg: number; rk: number; ra: number; rb: number }) {
  const p = pct(rb, plg);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-neutral-700 dark:text-neutral-300">Kunjungan Rumah</span>
        <span className={`text-[11px] font-bold tabular-nums ${buyCls(p)}`}>{p}% beli · {buyLbl(p)}</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {([["Jadwal", plg, "PLG"], ["Didatangi", rk, "RK"], ["Ada org", ra, "RA"], ["Beli", rb, "RB"]] as [string, number, string][]).map(([l, v, s]) => (
          <div key={l} className="rounded-lg bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-1.5 py-1.5">
            <div className="text-[10.5px] font-bold text-neutral-600 dark:text-neutral-300">{l}</div>
            <div className="text-base font-extrabold tabular-nums text-neutral-900 dark:text-neutral-50 leading-tight">{fmt(v)}</div>
            <div className="text-[9.5px] text-neutral-500 dark:text-neutral-400">{s}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function YlTable({ rows, yls, showAct, daily, extra }: { rows: any[]; yls: Payload["yls"]; showAct?: boolean; daily?: boolean; extra?: (r: any) => Extra | undefined }) {
  const sorted = [...rows].sort((a, b) => b.tot - a.tot);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-700">
            <th className="font-semibold py-1.5 pr-1 w-5">#</th>
            <th className="font-semibold py-1.5 pr-2">YL</th>
            <th className="font-semibold py-1.5 pr-2 text-right">Botol</th>
            {showAct && <th className="font-semibold py-1.5 pr-2 text-right">Hari</th>}
            <th className="font-semibold py-1.5 pr-2 text-right">% Beli</th>
            <th className="font-semibold py-1.5 pr-2 text-right">PB</th>
            {daily && <th className="font-semibold py-1.5 pr-2 text-right">Tgt</th>}
            {daily && <th className="font-semibold py-1.5 pr-2 text-right">Real</th>}
            {daily && <th className="font-semibold py-1.5 pr-2 text-right">Selisih</th>}
            {daily && <th className="font-semibold py-1.5 pr-2 text-right">BB</th>}
            {daily && <th className="font-semibold py-1.5 text-right whitespace-nowrap">Rmh/Tk %</th>}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, idx) => {
            const y = yls[r.i];
            const p = pct(r.rb, r.plg);
            // Penanda standar harian: YL < 250 btl atau % beli rumah < 60% ditandai merah
            const lowTot = !!daily && r.tot < 250;
            const lowBuy = !!daily && r.plg > 0 && p < 60;
            return (
              <tr key={r.i} className={`border-b border-neutral-100 dark:border-neutral-800 ${lowTot || lowBuy ? "bg-red-50 dark:bg-red-950/30" : ""}`}>
                <td className="py-1.5 pr-1 tabular-nums text-neutral-500 dark:text-neutral-400">{idx + 1}</td>
                <td className="py-1.5 pr-2 font-semibold text-neutral-800 dark:text-neutral-100 whitespace-nowrap">
                  {y ? (y.area ? `${String(y.area).padStart(2, "0")} · ` : "") + y.nama : "—"}
                </td>
                <td className={`py-1.5 pr-2 text-right tabular-nums font-bold ${lowTot ? "text-red-600 dark:text-red-400" : "text-neutral-900 dark:text-neutral-50"}`}>{fmt(r.tot)}{lowTot ? " ▼" : ""}</td>
                {showAct && <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-600 dark:text-neutral-300">{r.act}</td>}
                <td className={`py-1.5 pr-2 text-right tabular-nums font-semibold ${r.plg > 0 ? buyCls(p) : "text-neutral-400 dark:text-neutral-500"}`}>{r.plg > 0 ? `${p}%` : "—"}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-700 dark:text-neutral-200">{r.pbN || "—"}</td>
                {daily && (() => {
                  const ex = extra ? extra(r) : undefined;
                  const sel = ex && ex.real != null ? r.tot - ex.real : null;
                  const selBad = sel != null && Math.abs(sel) > Math.max(20, 0.15 * Math.max(ex!.real || 0, 1));
                  const rmhP = pct(r.cats?.Rumah || 0, r.tot);
                  const tkP = pct(r.cats?.Toko || 0, r.tot);
                  const hasCat = !!r.cats && r.tot > 0;
                  const dash = <span className="text-neutral-400 dark:text-neutral-500">—</span>;
                  return (
                    <>
                      <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-700 dark:text-neutral-200">{ex && ex.tgt ? fmt(ex.tgt) : dash}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-700 dark:text-neutral-200">{ex && ex.real != null ? fmt(ex.real) : dash}</td>
                      <td className={`py-1.5 pr-2 text-right tabular-nums font-semibold ${selBad ? "text-red-600 dark:text-red-400" : "text-neutral-700 dark:text-neutral-200"}`}>{sel != null ? `${sel > 0 ? "+" : sel < 0 ? "−" : ""}${fmt(Math.abs(sel))}` : dash}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-700 dark:text-neutral-200">{ex && ex.bb != null ? fmt(ex.bb) : dash}</td>
                      <td className="py-1.5 text-right tabular-nums whitespace-nowrap">
                        {hasCat ? (
                          <>
                            <span className={rmhP < 55 ? "text-red-600 dark:text-red-400 font-bold" : "text-neutral-700 dark:text-neutral-200"}>{rmhP}</span>
                            <span className="text-neutral-400 dark:text-neutral-500"> / </span>
                            <span className={tkP > 30 ? "text-red-600 dark:text-red-400 font-bold" : "text-neutral-700 dark:text-neutral-200"}>{tkP}</span>
                          </>
                        ) : dash}
                      </td>
                    </>
                  );
                })()}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CatList({ cats, total }: { cats: Record<string, number>; total: number }) {
  const list = Object.entries(cats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!list.length) return null;
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-300">Per kategori</div>
      {list.map(([c, v]) => (
        <div key={c} className="flex items-center gap-2 text-[11px]">
          <span className="w-14 shrink-0 font-semibold text-neutral-700 dark:text-neutral-300">{c}</span>
          <div className="flex-1 h-2 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
            <div className="h-full bg-brand-600 dark:bg-brand-400" style={{ width: `${Math.max(2, pct(v, total))}%` }} />
          </div>
          <span className="w-20 shrink-0 text-right tabular-nums text-neutral-700 dark:text-neutral-200">{fmt(v)} · {pct(v, total)}%</span>
        </div>
      ))}
    </div>
  );
}

export default function BkTeamEvalSection({ month }: { month?: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [mode, setMode] = useState<"harian" | "mingguan">("harian");
  const [selDay, setSelDay] = useState<string>("");
  const [selWeek, setSelWeek] = useState<number>(-1);
  const [ext, setExt] = useState<{ tgt: Record<string, number>; tx: any[] } | null>(null);

  const load = useCallback(() => {
    if (!month) return;
    setState("loading");
    safeFetchJson<Payload & { ok?: boolean }>(`/api/getBkTeamEval?month=${encodeURIComponent(month)}`)
      .then((r) => {
        if (r && r.found && Object.keys(r.days || {}).length > 0) {
          setData(r);
          setState("ok");
        } else {
          setData(null);
          setState("empty");
        }
      })
      .catch(() => setState("error"));
  }, [month]);

  useEffect(() => {
    setSelDay("");
    setSelWeek(-1);
    load();
  }, [load]);

  // Target per YL & realisasi/BB dari transaksi (endpoint yang sudah ada). Gagal = kolom tambahan memakai "—".
  useEffect(() => {
    setExt(null);
    if (!month) return;
    let off = false;
    Promise.all([
      safeFetchJson<any>(`/api/getSettingTargets?bulan=${encodeURIComponent(month)}`).catch(() => null),
      safeFetchJson<any>(`/api/getPlgPjlData?month=${encodeURIComponent(month)}`).catch(() => null),
    ]).then(([t, p]) => {
      if (off) return;
      const tgt: Record<string, number> = {};
      Object.entries((t && t.targetYL) || {}).forEach(([k, v]: [string, any]) => {
        const a = normA(k);
        const n = Number(v && typeof v === "object" ? v.target : v);
        if (a && n > 0) tgt[a] = n;
      });
      setExt({ tgt, tx: (p && Array.isArray(p.transactions)) ? p.transactions : [] });
    });
    return () => { off = true; };
  }, [month]);

  const txIndex = useMemo(() => {
    const m = new Map<string, { real: number; bb: number }>();
    (ext?.tx || []).forEach((t: any) => {
      const a = areaOfName(t.nama);
      if (!a || !t.tanggal) return;
      const k = `${t.tanggal}|${a}`;
      const o = m.get(k) || { real: 0, bb: 0 };
      o.real += (+t.tot_yo || 0) + (+t.tot_om || 0) + (+t.tot_os || 0) + (+t.tot_yt || 0);
      o.bb += (+t.bb_yo || 0) + (+t.bb_om || 0) + (+t.bb_os || 0) + (+t.bb_yt || 0);
      m.set(k, o);
    });
    return m;
  }, [ext]);

  const dates = useMemo(() => (data ? Object.keys(data.days).sort() : []), [data]);
  const actDay = selDay && data?.days[selDay] ? selDay : dates[dates.length - 1] || "";
  const dIdx = dates.indexOf(actDay);
  const weeksWith = useMemo(() => (data ? data.weeks.filter((w) => w.hasData) : []), [data]);
  const actWeekNo = selWeek > 0 && weeksWith.some((w) => w.no === selWeek) ? selWeek : weeksWith.length ? weeksWith[weeksWith.length - 1].no : 0;
  const wk = weeksWith.find((w) => w.no === actWeekNo);

  // Ringkasan bulan berjalan + tren antar hari (dari data yang sama)
  const monthSum = useMemo(() => {
    if (!data) return null;
    const vals = dates.map((d) => data.days[d].team.tot);
    const tot = vals.reduce((a, b) => a + b, 0);
    return { vals, tot, n: vals.length, avg: vals.length ? tot / vals.length : 0 };
  }, [data, dates]);

  // Teks WhatsApp (harian / mingguan) -> dibuka lewat wa.me
  const shareWa = () => {
    if (!data) return;
    let t = "";
    if (mode === "harian" && actDay && data.days[actDay]) {
      const dd = data.days[actDay];
      const tm = dd.team;
      t += `*EVALUASI BK TIM — ${dLabel(actDay)}*\n`;
      t += `Total: ${fmt(tm.tot)} btl (Pagi ${fmt(tm.pagi)} · Sore ${fmt(tm.sore)}) · ${tm.yl} YL\n`;
      if (dd.prev.tot > 0) t += `Minggu lalu: ${fmt(dd.prev.tot)} btl (${tm.tot >= dd.prev.tot ? "+" : "−"}${fmt(Math.abs(tm.tot - dd.prev.tot))})\n`;
      t += `Beli rumah: ${pct(tm.rb, tm.plg)}% (${tm.rb}/${tm.plg})\n`;
      if (tm.pbN > 0) t += `Pelanggan baru: ${tm.pbN} (+${fmt(tm.pbBot)} btl)\n`;
      t += `\n*Per YL*\n`;
      [...dd.rows].sort((a, b) => b.tot - a.tot).forEach((r, i) => {
        t += `${i + 1}. ${data.yls[r.i]?.nama || "—"}: ${fmt(r.tot)} btl${r.plg > 0 ? ` (${pct(r.rb, r.plg)}%)` : ""}\n`;
      });
    } else if (mode === "mingguan" && wk) {
      t += `*EVALUASI BK TIM — MINGGU ${wk.no} (${wk.label})*\n`;
      t += `Total: ${fmt(wk.full.tot)} btl · ${wk.actDays} hari ber-BK\n`;
      t += `Beli rumah: ${pct(wk.full.rb, wk.full.plg)}%\n\n*Per YL*\n`;
      [...wk.rows].sort((a: any, b: any) => b.tot - a.tot).forEach((r: any, i: number) => {
        t += `${i + 1}. ${data.yls[r.i]?.nama || "—"}: ${fmt(r.tot)} btl\n`;
      });
    }
    if (t) window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, "_blank");
  };

  // Sebelum Des 2026 data BK belum ada → bagian ini tidak ditampilkan sama sekali.
  if (!month || month < "2026-12") return null;

  const card = "bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-sm p-4 space-y-3";
  const chip = (on: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${on ? "bg-brand-600 border-brand-600 text-white" : "bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200"}`;

  return (
    <section className={`${card} mt-4`} aria-label="Rangkuman Evaluasi BK semua YL">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-50">Rangkuman Evaluasi BK — Semua YL</h2>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
            Gabungan Evaluasi Harian &amp; Mingguan dari dashboard BK semua YL{data ? ` · ${data.yls.length} YL ber-BK` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="shrink-0 text-xs font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 px-2.5 py-1 rounded-lg cursor-pointer"
        >
          Segarkan
        </button>
        {state === "ok" && (
          <button
            type="button"
            onClick={shareWa}
            className="shrink-0 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 rounded-lg cursor-pointer"
          >
            Bagikan WA
          </button>
        )}
      </div>

      {state === "loading" && <div className="text-xs text-neutral-500 dark:text-neutral-400 py-2">Memuat rangkuman BK…</div>}
      {state === "error" && <div className="text-xs text-red-700 dark:text-red-400 py-2">Rangkuman BK belum bisa dimuat. Coba Segarkan.</div>}
      {state === "empty" && (
        <div className="text-xs text-neutral-600 dark:text-neutral-300 py-2">Belum ada BK tersimpan dari YL pada bulan ini.</div>
      )}

      {state === "ok" && data && (
        <>
          {monthSum && (
            <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3 py-2 space-y-1">
              <div className="text-xs text-neutral-700 dark:text-neutral-200">
                Bulan ini: <b className="text-neutral-900 dark:text-neutral-50">{fmt(monthSum.tot)} btl</b>{" "}
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">· {monthSum.n} hari ber-BK · rata-rata {fmt(monthSum.avg)} btl/hari</span>
              </div>
              <Spark vals={monthSum.vals} />
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" className={chip(mode === "harian")} onClick={() => setMode("harian")}>Harian</button>
            <button type="button" className={chip(mode === "mingguan")} onClick={() => setMode("mingguan")}>Mingguan</button>
          </div>

          {mode === "harian" && actDay && data.days[actDay] && (() => {
            const dd = data.days[actDay];
            const t = dd.team;
            return (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5">
                  <button type="button" disabled={dIdx <= 0} onClick={() => setSelDay(dates[dIdx - 1])} className="h-8 w-8 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-bold text-neutral-700 dark:text-neutral-200 disabled:opacity-35 cursor-pointer" aria-label="Hari sebelumnya">◀</button>
                  <select value={actDay} onChange={(e) => setSelDay(e.target.value)} className="h-8 flex-1 min-w-0 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {[...dates].reverse().map((d) => <option key={d} value={d}>{dLabel(d)}{d === dates[dates.length - 1] ? " (Terakhir)" : ""}</option>)}
                  </select>
                  <button type="button" disabled={dIdx >= dates.length - 1} onClick={() => setSelDay(dates[dIdx + 1])} className="h-8 w-8 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-bold text-neutral-700 dark:text-neutral-200 disabled:opacity-35 cursor-pointer" aria-label="Hari berikutnya">▶</button>
                </div>

                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3 py-2 space-y-0.5">
                  <div className="text-xs text-neutral-700 dark:text-neutral-200">
                    Total tim: <b className="text-neutral-900 dark:text-neutral-50 text-base">{fmt(t.tot)} botol</b>{" "}
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">(Pagi {fmt(t.pagi)} · Sore {fmt(t.sore)})</span>
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{t.yl} YL ada BK · rata-rata {fmt(t.yl ? t.tot / t.yl : 0)} btl/YL</div>
                  <Delta cur={t.tot} prev={dd.prev.tot} label="minggu lalu" />
                  {ext && (() => {
                    const tgtSum = dd.rows.reduce((a, r) => a + (ext.tgt[normA(data.yls[r.i]?.area)] || 0), 0);
                    let real = 0, bb = 0, any = false;
                    data.yls.forEach((y) => {
                      const tx = txIndex.get(`${actDay}|${normA(y.area)}`);
                      if (tx) { any = true; real += tx.real; bb += tx.bb; }
                    });
                    const bbP = real + bb > 0 ? Math.trunc((bb / (real + bb)) * 100) : 0;
                    return (
                      <>
                        {tgtSum > 0 && (
                          <div className="text-[11px] text-neutral-600 dark:text-neutral-300 tabular-nums">
                            Target YL hari ini: <b>{fmt(tgtSum)}</b> btl · BK <b className={t.tot >= tgtSum ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}>{pct(t.tot, tgtSum)}%</b> dari target
                          </div>
                        )}
                        {any && (
                          <div className="text-[11px] text-neutral-600 dark:text-neutral-300 tabular-nums">
                            Realisasi LHPP: <b>{fmt(real)}</b> btl (selisih BK {t.tot - real >= 0 ? "+" : "−"}{fmt(Math.abs(t.tot - real))}) · BB: <b>{fmt(bb)}</b> btl (<span className="text-red-600 dark:text-red-400 font-bold">{bbP}%</span>)
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                <Funnel plg={t.plg} rk={t.rk} ra={t.ra} rb={t.rb} />
                {t.pbN > 0 && (
                  <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">Pelanggan Baru: {t.pbN} (+{fmt(t.pbBot)} btl)</div>
                )}
                <CatList cats={t.cats} total={t.tot} />
                <div>
                  <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-300 mb-1">Per YL — {dLabel(actDay)}</div>
                  <YlTable
                    rows={dd.rows}
                    yls={data.yls}
                    daily
                    extra={(r: any) => {
                      if (!ext) return undefined;
                      const a = normA(data.yls[r.i]?.area);
                      const tx = txIndex.get(`${actDay}|${a}`);
                      return { tgt: ext.tgt[a], real: tx ? tx.real : undefined, bb: tx ? tx.bb : undefined };
                    }}
                  />
                  <div className="mt-1 text-[10px] text-neutral-500 dark:text-neutral-400">Merah: YL &lt; 250 btl, % beli &lt; 60%, Rumah &lt; 55%, Toko &gt; 30%, atau selisih BK-Real besar (cek). Tgt = target rata-rata/hari YL.</div>
                  {(() => {
                    const adaIdx = new Set(dd.rows.map((r) => r.i));
                    const belum = data.yls.map((y, i) => ({ y, i })).filter((x) => !adaIdx.has(x.i));
                    if (!belum.length) return null;
                    return (
                      <div className="mt-1.5 text-[11px] font-semibold text-red-600 dark:text-red-400">
                        Belum ada BK hari ini ({belum.length}): {belum.map((x) => x.y.nama).join(", ")}
                      </div>
                    );
                  })()}
                </div>
              </div>
            );
          })()}

          {mode === "mingguan" && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {weeksWith.map((w) => (
                  <button key={w.no} type="button" onClick={() => setSelWeek(w.no)} className={chip(w.no === actWeekNo)}>
                    Mgg {w.no} <span className="font-normal opacity-80">({w.label})</span>
                  </button>
                ))}
              </div>
              {wk && (
                <>
                  <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3 py-2 space-y-0.5">
                    <div className="text-xs text-neutral-700 dark:text-neutral-200">
                      Total tim minggu ini: <b className="text-neutral-900 dark:text-neutral-50 text-base">{fmt(wk.full.tot)} btl</b>
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                      {wk.actDays} hari ber-BK · Pagi {fmt(wk.full.pagi)} · Sore {fmt(wk.full.sore)}
                    </div>
                    <Delta cur={wk.cmp.tot} prev={wk.cmp.prevTot} label={`minggu lalu (${wk.cmp.days} hari yang sama)`} />
                  </div>
                  <Funnel plg={wk.full.plg} rk={wk.full.rk} ra={wk.full.ra} rb={wk.full.rb} />
                  {wk.full.pbN > 0 && (
                    <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">Pelanggan Baru: {wk.full.pbN} (+{fmt(wk.full.pbBot)} btl)</div>
                  )}
                  <CatList cats={wk.full.cats} total={wk.full.tot} />
                  <div>
                    <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-300 mb-1">Per YL — Minggu {wk.no} ({wk.label})</div>
                    <YlTable rows={wk.rows} yls={data.yls} showAct />
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
