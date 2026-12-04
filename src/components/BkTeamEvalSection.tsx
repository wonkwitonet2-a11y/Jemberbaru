import React, { useCallback, useEffect, useMemo, useState } from "react";
import { safeFetchJson } from "../lib/safeFetch";

// Rangkuman Evaluasi BK (harian & mingguan) dari SEMUA YL, ditampilkan di bagian paling bawah Evaluasi Harian admin.
// Angka dihitung server dengan aturan yang sama seperti Evaluasi Harian/Mingguan di dashboard BK tiap YL
// (per tanggal kunjungan, pembanding = hari yang sama minggu lalu). Server hanya mengirim angka ringkas.

type Team = { tot: number; pagi: number; sore: number; plg: number; rk: number; ra: number; rb: number; pbN: number; pbBot: number; cats: Record<string, number>; yl: number };
type DayRow = { i: number; tot: number; plg: number; rk: number; ra: number; rb: number; pbN: number };
type Payload = {
  found: boolean;
  yls: { id: string; nama: string; area: string }[];
  days: Record<string, { team: Team; prev: { tot: number; plg: number; rb: number; yl: number }; rows: DayRow[] }>;
  weeks: any[];
};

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

function YlTable({ rows, yls, showAct }: { rows: any[]; yls: Payload["yls"]; showAct?: boolean }) {
  const sorted = [...rows].sort((a, b) => b.tot - a.tot);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-700">
            <th className="font-semibold py-1.5 pr-2">YL</th>
            <th className="font-semibold py-1.5 pr-2 text-right">Botol</th>
            {showAct && <th className="font-semibold py-1.5 pr-2 text-right">Hari</th>}
            <th className="font-semibold py-1.5 pr-2 text-right">% Beli</th>
            <th className="font-semibold py-1.5 text-right">PB</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const y = yls[r.i];
            const p = pct(r.rb, r.plg);
            return (
              <tr key={r.i} className="border-b border-neutral-100 dark:border-neutral-800">
                <td className="py-1.5 pr-2 font-semibold text-neutral-800 dark:text-neutral-100 whitespace-nowrap">
                  {y ? (y.area ? `${String(y.area).padStart(2, "0")} · ` : "") + y.nama : "—"}
                </td>
                <td className="py-1.5 pr-2 text-right tabular-nums font-bold text-neutral-900 dark:text-neutral-50">{fmt(r.tot)}</td>
                {showAct && <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-600 dark:text-neutral-300">{r.act}</td>}
                <td className={`py-1.5 pr-2 text-right tabular-nums font-semibold ${r.plg > 0 ? buyCls(p) : "text-neutral-400 dark:text-neutral-500"}`}>{r.plg > 0 ? `${p}%` : "—"}</td>
                <td className="py-1.5 text-right tabular-nums text-neutral-700 dark:text-neutral-200">{r.pbN || "—"}</td>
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

  const dates = useMemo(() => (data ? Object.keys(data.days).sort() : []), [data]);
  const actDay = selDay && data?.days[selDay] ? selDay : dates[dates.length - 1] || "";
  const dIdx = dates.indexOf(actDay);
  const weeksWith = useMemo(() => (data ? data.weeks.filter((w) => w.hasData) : []), [data]);
  const actWeekNo = selWeek > 0 && weeksWith.some((w) => w.no === selWeek) ? selWeek : weeksWith.length ? weeksWith[weeksWith.length - 1].no : 0;
  const wk = weeksWith.find((w) => w.no === actWeekNo);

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
      </div>

      {state === "loading" && <div className="text-xs text-neutral-500 dark:text-neutral-400 py-2">Memuat rangkuman BK…</div>}
      {state === "error" && <div className="text-xs text-red-700 dark:text-red-400 py-2">Rangkuman BK belum bisa dimuat. Coba Segarkan.</div>}
      {state === "empty" && (
        <div className="text-xs text-neutral-600 dark:text-neutral-300 py-2">Belum ada BK tersimpan dari YL pada bulan ini.</div>
      )}

      {state === "ok" && data && (
        <>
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
                </div>

                <Funnel plg={t.plg} rk={t.rk} ra={t.ra} rb={t.rb} />
                {t.pbN > 0 && (
                  <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">Pelanggan Baru: {t.pbN} (+{fmt(t.pbBot)} btl)</div>
                )}
                <CatList cats={t.cats} total={t.tot} />
                <div>
                  <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-300 mb-1">Per YL — {dLabel(actDay)}</div>
                  <YlTable rows={dd.rows} yls={data.yls} />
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
