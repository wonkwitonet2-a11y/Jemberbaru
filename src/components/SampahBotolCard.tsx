import React, { useEffect, useState } from "react";
import { safeFetchJson } from "../lib/safeFetch";

// Dashboard admin: akumulasi sampah botol bulan ini dari aplikasi Tukar Botol (TB),
// plus rata-rata per YL (akumulasi dibagi jumlah YL aktif, contoh 9000 / 10 YL = 900 per YL).
// Ditampilkan sebagai satu baris di dalam card Ringkasan Tim.
const ymNow = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
const fmt = (n: number) => Math.trunc(Number(n) || 0).toLocaleString("id-ID");

export function SampahBotolStrip({ month }: { month?: string }) {
  const ym = /^\d{4}-\d{2}$/.test(String(month || "")) ? String(month) : ymNow();
  const [state, setState] = useState<"loading" | "ok" | "err">("loading");
  const [total, setTotal] = useState(0);
  const [jmlYl, setJmlYl] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    safeFetchJson<any>(`/api/getTukarBotol?month=${ym}`)
      .then((r) => {
        if (cancelled) return;
        if (r && r.ok && Array.isArray(r.entries)) {
          const tot = r.entries.reduce((a: number, e: any) => a + (Number(e?.jml) || 0), 0);
          const n = Array.isArray(r.yls) && r.yls.length > 0 ? r.yls.length : Array.isArray(r.perYl) ? r.perYl.filter((y: any) => y && y.nama && y.nama !== "Belum diketahui").length : 0;
          setTotal(tot);
          setJmlYl(n);
          setState("ok");
        } else setState("err");
      })
      .catch(() => { if (!cancelled) setState("err"); });
    return () => { cancelled = true; };
  }, [ym]);

  const rata = jmlYl > 0 ? total / jmlYl : 0;
  return (
    <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-white/15 text-left">
      <div className="col-span-1">
        <span className="text-[11px] text-white/70 block">Akm Sampah Botol</span>
        <span className="text-sm font-bold font-mono tabular-nums text-white block mt-0.5">
          {state === "ok" ? fmt(total) : state === "loading" ? "…" : "–"}
        </span>
        <span className="text-[11px] font-mono text-emerald-300 block">Tukar Botol</span>
      </div>
      <div className="col-span-1">
        <span className="text-[11px] text-white/70 block">Rata2 / YL</span>
        <span className="text-sm font-bold font-mono tabular-nums text-white block mt-0.5">
          {state === "ok" ? fmt(Math.round(rata)) : "–"}
        </span>
        <span className="text-[11px] font-mono text-white/75 block">btl</span>
      </div>
      <div className="col-span-1">
        <span className="text-[11px] text-white/70 block">Jumlah YL</span>
        <span className="text-sm font-bold font-mono tabular-nums text-white block mt-0.5">
          {state === "ok" ? jmlYl : "–"}
        </span>
        <span className="text-[11px] font-mono text-white/75 block">aktif</span>
      </div>
    </div>
  );
}
