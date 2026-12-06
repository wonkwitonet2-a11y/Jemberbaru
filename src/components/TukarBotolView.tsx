import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { safeFetchJson } from "../lib/safeFetch";

// Menu admin: penukaran botol (Tukar Botol / TB) yang dicatat dari aplikasi Android, per YL + total seluruh YL.
interface TbEntry { id: string; ts: number; tgl: string; yl_id?: string; yl_nama?: string; telp: string; nama: string; alamat: string; jenis: string; jml: number }
interface TbReg { id: string; ts: number; tgl: string; yl_id?: string; yl_nama?: string; telp: string; nama: string; jenis: string }
interface TbYl { nama: string; jml: number }

const BLN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const ymNow = () => {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 7);
};
const fmtTgl = (t: string) => {
  const [y, m, d] = String(t).split("-");
  return d && m ? `${Number(d)} ${BLN[Number(m) - 1]?.slice(0, 3)} ${y}` : t;
};

export function TukarBotolView() {
  const [ym, setYm] = useState(ymNow());
  const [all, setAll] = useState<TbEntry[]>([]);
  const [regs, setRegs] = useState<TbReg[]>([]);
  const [perYl, setPerYl] = useState<TbYl[]>([]);
  const [yls, setYls] = useState<string[]>([]);
  const [arsip, setArsip] = useState(false);
  const [ylSel, setYlSel] = useState("__semua");
  const [state, setState] = useState<"loading" | "ok" | "err">("loading");
  const [confirmId, setConfirmId] = useState("");

  const load = useCallback(() => {
    setState("loading");
    safeFetchJson<any>(`/api/getTukarBotol?month=${ym}`)
      .then((r) => {
        if (r && r.ok && Array.isArray(r.entries)) {
          setAll(r.entries); setRegs(Array.isArray(r.plgBaru) ? r.plgBaru : []);
          setPerYl(Array.isArray(r.perYl) ? r.perYl : []); setYls(Array.isArray(r.yls) ? r.yls : []); setArsip(!!r.arsip); setState("ok");
        }
        else setState("err");
      })
      .catch(() => setState("err"));
  }, [ym]);
  useEffect(load, [load]);

  const move = (d: number) => {
    const [y, m] = ym.split("-").map(Number);
    const n = new Date(Date.UTC(y, m - 1 + d, 1));
    setYm(n.toISOString().slice(0, 7));
  };

  const pick = (x: { yl_nama?: string }) => ylSel === "__semua" || (x.yl_nama || "") === ylSel;
  // semua YL aktif (juga yang belum punya data) + total botolnya
  const ylRows = useMemo<TbYl[]>(() => {
    const m = new Map<string, number>();
    yls.forEach((n) => m.set(n, 0));
    perYl.forEach((y) => { if (y.nama !== "Belum diketahui") m.set(y.nama, (m.get(y.nama) || 0) + y.jml); });
    return Array.from(m, ([nama, jml]) => ({ nama, jml }));
  }, [yls, perYl]);
  const rows = useMemo(() => all.filter(pick), [all, ylSel]); // eslint-disable-line react-hooks/exhaustive-deps
  const regRows = useMemo(() => regs.filter(pick).sort((a, b) => b.ts - a.ts), [regs, ylSel]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => rows.slice().sort((a, b) => b.ts - a.ts), [rows]);
  const sum = (j: string) => rows.filter((r) => r.jenis === j).reduce((a, r) => a + r.jml, 0);
  const total = rows.reduce((a, r) => a + r.jml, 0);

  // total per pelanggan sebulan
  const perPlg = useMemo(() => {
    const m = new Map<string, { nama: string; jml: number; n: number }>();
    rows.forEach((r) => {
      const k = (r.telp || r.nama || "?").toLowerCase();
      const o = m.get(k) || { nama: r.nama || r.telp || "-", jml: 0, n: 0 };
      o.jml += r.jml; o.n += 1;
      m.set(k, o);
    });
    return Array.from(m.values()).sort((a, b) => b.jml - a.jml);
  }, [rows]);

  const hapus = async (id: string) => {
    if (confirmId !== id) { setConfirmId(id); return; }
    setConfirmId("");
    try {
      await fetch("/api/tbDelete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      load();
    } catch { /* abaikan */ }
  };

  const [yy, mm] = ym.split("-").map(Number);
  const grandTotal = perYl.reduce((a, y) => a + y.jml, 0);
  return (
    <div className="space-y-2 max-w-3xl mx-auto w-full">
      <div className="bd-card p-3">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => move(-1)} aria-label="Bulan sebelumnya" className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center cursor-pointer"><ChevronLeft className="w-5 h-5" /></button>
          <div className="text-center">
            <div className="text-base font-bold text-neutral-900 dark:text-neutral-100">{BLN[mm - 1]} {yy}{arsip ? " (arsip)" : ""}</div>
            <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{rows.length} penukaran</div>
          </div>
          <button type="button" onClick={() => move(1)} aria-label="Bulan berikutnya" className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center cursor-pointer"><ChevronRight className="w-5 h-5" /></button>
        </div>
        <select value={ylSel} onChange={(e) => setYlSel(e.target.value)} aria-label="Pilih YL" className="mt-3 w-full rounded-lg border border-[var(--line)] bg-transparent px-3 py-2 text-sm font-semibold">
          <option value="__semua">Semua YL</option>
          {ylRows.map((y) => <option key={y.nama} value={y.nama}>{y.nama}</option>)}
        </select>
        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
          <div className="rounded-lg bg-red-50 dark:bg-red-950/30 py-2"><div className="text-[11px] text-neutral-600 dark:text-neutral-300">{ylSel === "__semua" ? "Total seluruh YL" : "Total YL ini"}</div><div className="text-xl font-black text-red-700 dark:text-red-400 tabular-nums">{ylSel === "__semua" ? grandTotal : total}</div></div>
          <div className="rounded-lg bg-neutral-50 dark:bg-neutral-800/50 py-2"><div className="text-[11px] text-neutral-600 dark:text-neutral-300">Ori</div><div className="text-xl font-black tabular-nums">{sum("Ori")}</div></div>
          <div className="rounded-lg bg-neutral-50 dark:bg-neutral-800/50 py-2"><div className="text-[11px] text-neutral-600 dark:text-neutral-300">Light</div><div className="text-xl font-black tabular-nums">{sum("Light")}</div></div>
        </div>
        <button type="button" onClick={load} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 cursor-pointer"><RefreshCw className="w-3.5 h-3.5" /> Muat ulang</button>
      </div>

      {state === "loading" && <div className="bd-card p-4 text-sm text-neutral-500 text-center">Memuat...</div>}
      {state === "err" && <div className="bd-card p-4 text-sm text-red-600 dark:text-red-400 text-center">Data Tukar Botol gagal dimuat. Periksa sinyal, lalu tekan Muat ulang.</div>}
      {state === "ok" && rows.length === 0 && <div className="bd-card p-4 text-sm text-neutral-600 dark:text-neutral-300">Belum ada penukaran di bulan ini. Data masuk otomatis setelah Submit di tab Tukar Botol pada aplikasi YLM JOSS TB berhasil.</div>}

      {state === "ok" && ylSel === "__semua" && ylRows.length > 0 && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Total botol per YL</div>
          {ylRows.slice().sort((a, b) => b.jml - a.jml).map((y) => (
            <button key={y.nama} type="button" onClick={() => setYlSel(y.nama)} className="w-full flex items-center justify-between gap-3 px-3 py-2 border-b border-[var(--line)] last:border-b-0 text-left cursor-pointer">
              <div className="text-sm font-semibold truncate">{y.nama}</div>
              <div className="font-black tabular-nums">{y.jml}</div>
            </button>
          ))}
        </div>
      )}

      {state === "ok" && perPlg.length > 0 && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Total per pelanggan</div>
          {perPlg.map((p, i) => (
            <div key={i} className="flex items-center justify-between gap-3 px-3 py-2 border-b border-[var(--line)] last:border-b-0">
              <div className="min-w-0"><div className="text-sm font-semibold truncate">{p.nama}</div><div className="text-[11px] text-neutral-500 dark:text-neutral-400">{p.n}x penukaran</div></div>
              <div className="font-black tabular-nums">{p.jml}</div>
            </div>
          ))}
        </div>
      )}

      {state === "ok" && sorted.length > 0 && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Riwayat</div>
          {sorted.map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-3 px-3 py-2.5 border-b border-[var(--line)] last:border-b-0">
              <div className="min-w-0">
                <div className="text-sm font-semibold break-words">{r.nama || "-"}</div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{fmtTgl(r.tgl)} · {r.jenis || "Jenis ?"}{r.telp ? ` · ${r.telp}` : ""}{ylSel === "__semua" ? ` · ${r.yl_nama || "YL ?"}` : ""}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-black tabular-nums">{r.jml}</div>
                {!arsip && <button type="button" onClick={() => hapus(r.id)} className="text-[11px] text-red-600 dark:text-red-400 underline cursor-pointer">{confirmId === r.id ? "Yakin hapus?" : "Hapus"}</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {state === "ok" && regRows.length > 0 && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Pelanggan baru (Register TB)</div>
          {regRows.map((r) => (
            <div key={r.id} className="px-3 py-2.5 border-b border-[var(--line)] last:border-b-0">
              <div className="text-sm font-semibold break-words">{r.nama}</div>
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{fmtTgl(r.tgl)} · {r.telp} · Pelanggan {r.jenis}{ylSel === "__semua" ? ` · ${r.yl_nama || "YL ?"}` : ""}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
