import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Camera, ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { safeFetchJson } from "../lib/safeFetch";

// Menu admin: penukaran botol (Tukar Botol / TB) yang dicatat dari aplikasi Android, per YL + total seluruh YL.
interface TbEntry { id: string; ts: number; tgl: string; yl_id?: string; yl_nama?: string; telp: string; nama: string; alamat: string; jenis: string; jml: number }
interface TbReg { id: string; ts: number; tgl: string; yl_id?: string; yl_nama?: string; telp: string; nama: string; jenis: string }
interface TbYl { nama: string; jml: number }
interface TbDaftar { id: string; tgl: string; nama: string; yl_id?: string; yl_nama?: string }

interface ScanRow { i: number; nama: string; tgl: string; jml: number; yl_teks: string; yl_nama: string; sudah: boolean }
interface ScanState { phase: "loading" | "review" | "saving" | "done" | "err"; rows: ScanRow[]; yls: string[]; msg: string }
// Perkecil foto di HP sebelum dikirim (maks. sisi 1800 px) supaya cepat; foto asli tidak disimpan di mana pun.
const fotoKecil = (f: File) => new Promise<string>((ok, no) => {
  const url = URL.createObjectURL(f);
  const im = new Image();
  im.onload = () => {
    const k = Math.min(1, 1800 / Math.max(im.width, im.height));
    const c = document.createElement("canvas");
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    ok(c.toDataURL("image/jpeg", 0.85));
  };
  im.onerror = () => { URL.revokeObjectURL(url); no(new Error("foto")); };
  im.src = url;
});

const BLN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const ymNow = () => {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 7);
};
const fmtTglTh = (t: string) => {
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
  const [daftar, setDaftar] = useState<TbDaftar[]>([]);
  const [dq, setDq] = useState("");
  const [dn, setDn] = useState(30);
  const [sub, setSub] = useState<"btl" | "plg" | "baru">("btl");
  const [openYl, setOpenYl] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanState | null>(null);
  const [pilih, setPilih] = useState<Record<number, boolean>>({});
  const [ylPick, setYlPick] = useState<Record<number, string>>({});

  const onFoto = async (f: File | undefined) => {
    if (!f) return;
    setScan({ phase: "loading", rows: [], yls: [], msg: "" }); setPilih({}); setYlPick({});
    try {
      const image = await fotoKecil(f);
      const r = await fetch("/api/tbScanFoto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !j.ok) { setScan({ phase: "err", rows: [], yls: [], msg: (j && j.error) || "Foto gagal dibaca." }); return; }
      const rows: ScanRow[] = Array.isArray(j.rows) ? j.rows : [];
      const sel: Record<number, boolean> = {};
      rows.forEach((x) => { sel[x.i] = !x.sudah; });
      setPilih(sel);
      setScan({ phase: "review", rows, yls: Array.isArray(j.yls) ? j.yls : [], msg: rows.length ? "" : "Tidak ada baris yang terbaca. Coba foto yang lebih jelas." });
    } catch {
      setScan({ phase: "err", rows: [], yls: [], msg: "Foto gagal diproses. Periksa sinyal lalu coba lagi." });
    }
  };
  const simpanScan = async () => {
    if (!scan) return;
    const kirim = scan.rows.filter((x) => pilih[x.i] && !x.sudah).map((x) => ({ nama: x.nama, tgl: x.tgl, jml: x.jml, yl_nama: x.yl_nama || ylPick[x.i] || "" }));
    if (!kirim.length) return;
    setScan({ ...scan, phase: "saving" });
    try {
      const r = await fetch("/api/tbScanSimpan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: kirim }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !j.ok) { setScan({ ...scan, phase: "err", msg: (j && j.error) || "Gagal menyimpan." }); return; }
      setScan({ ...scan, phase: "done", msg: `${j.added} data masuk${j.dup ? `, ${j.dup} dilewati (nama, tanggal, botol sama)` : ""}${j.tanpaYl ? `, ${j.tanpaYl} belum punya YL` : ""}. Otomatis tersinkron ke BK tiap YL.` });
      load();
    } catch {
      setScan({ ...scan, phase: "err", msg: "Gagal menyimpan. Periksa sinyal." });
    }
  };

  const load = useCallback(() => {
    setState("loading");
    safeFetchJson<any>(`/api/getTukarBotol?month=${ym}`)
      .then((r) => {
        if (r && r.ok && Array.isArray(r.entries)) {
          setAll(r.entries); setRegs(Array.isArray(r.plgBaru) ? r.plgBaru : []); setDaftar(Array.isArray(r.plgDaftar) ? r.plgDaftar : []);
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

  const NO_YL = "Belum diketahui";
  const pick = (x: { yl_nama?: string }) => ylSel === "__semua" || (ylSel === NO_YL ? !x.yl_nama : (x.yl_nama || "") === ylSel);
  // semua YL aktif (juga yang belum punya data) + total botolnya
  const ylRows = useMemo<TbYl[]>(() => {
    const m = new Map<string, number>();
    yls.forEach((n) => m.set(n, 0));
    perYl.forEach((y) => { m.set(y.nama, (m.get(y.nama) || 0) + y.jml); });
    return Array.from(m, ([nama, jml]) => ({ nama, jml }));
  }, [yls, perYl]);
  const entOf = (nama: string) => all.filter((e) => (nama === NO_YL ? !e.yl_nama : (e.yl_nama || "") === nama))
    .sort((a, b) => String(b.tgl).localeCompare(String(a.tgl)) || b.ts - a.ts);
  const rows = useMemo(() => all.filter(pick), [all, ylSel]); // eslint-disable-line react-hooks/exhaustive-deps
  const regRows = useMemo(() => regs.filter(pick).sort((a, b) => b.ts - a.ts), [regs, ylSel]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = rows.reduce((a, r) => a + r.jml, 0);
  const daftarRows = useMemo(() => {
    const q = dq.trim().toLowerCase();
    return daftar.filter(pick).filter((x) => !q || String(x.nama || "").toLowerCase().includes(q))
      .sort((a, b) => String(b.tgl).localeCompare(String(a.tgl)) || String(a.nama).localeCompare(String(b.nama)));
  }, [daftar, ylSel, dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const daftarTotal = useMemo(() => daftar.filter(pick).length, [daftar, ylSel]); // eslint-disable-line react-hooks/exhaustive-deps

  const [yy, mm] = ym.split("-").map(Number);
  const grandTotal = perYl.reduce((a, y) => a + y.jml, 0);
  const bulan = BLN[mm - 1];
  const showYl = ylSel === "__semua";
  const entRows = useMemo(() => rows.slice().sort((a, b) => String(b.tgl).localeCompare(String(a.tgl)) || b.ts - a.ts), [rows]);
  const plgDaftarCount = daftarTotal;
  const th = "px-2 py-2 text-[11px] sm:text-xs uppercase tracking-wide font-bold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800";
  const td = "px-2 py-2 border-t border-[var(--line)] align-top";
  const tabs: { k: "btl" | "plg" | "baru"; lb: string; n: number; cls: string }[] = [
    { k: "btl", lb: `Apk Btl ${bulan}`, n: showYl ? grandTotal : total, cls: "text-red-700 dark:text-red-400" },
    { k: "plg", lb: "Total Plg Apk", n: plgDaftarCount, cls: "text-sky-700 dark:text-sky-400" },
    { k: "baru", lb: "Plg Apk Baru", n: regRows.length, cls: "text-emerald-700 dark:text-emerald-400" },
  ];
  return (
    <div className="space-y-2 w-full max-w-5xl mx-auto">
      <div className="bd-card p-3">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => move(-1)} aria-label="Bulan sebelumnya" className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center cursor-pointer"><ChevronLeft className="w-5 h-5" /></button>
          <div className="text-center">
            <div className="text-base font-bold text-neutral-900 dark:text-neutral-100">{bulan} {yy}{arsip ? " (arsip)" : ""}</div>
            <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{showYl ? "ketuk nama YL untuk lihat riwayat" : rows.length + " penukaran"}</div>
          </div>
          <button type="button" onClick={() => move(1)} aria-label="Bulan berikutnya" className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center cursor-pointer"><ChevronRight className="w-5 h-5" /></button>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <select value={ylSel} onChange={(e) => { setYlSel(e.target.value); setDn(30); }} aria-label="Pilih YL" className="flex-1 min-w-0 rounded-lg border border-[var(--line)] bg-transparent px-3 py-2 text-sm font-semibold">
            <option value="__semua">Semua YL</option>
            {ylRows.slice().sort((a, b) => a.nama.localeCompare(b.nama)).map((y) => <option key={y.nama} value={y.nama}>{y.nama}</option>)}
          </select>
          <button type="button" onClick={load} className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-3 py-2 text-xs font-semibold text-brand-600 dark:text-brand-400 cursor-pointer"><RefreshCw className="w-3.5 h-3.5" /> Muat ulang</button>
          <label className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-3 py-2 text-xs font-semibold text-brand-600 dark:text-brand-400 cursor-pointer"><Camera className="w-3.5 h-3.5" /> Scan foto<input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onFoto(f); }} /></label>
        </div>
        <div className="grid grid-cols-3 gap-2 mt-3">
          {tabs.map((t) => (
            <button key={t.k} type="button" onClick={() => setSub(t.k)} className={"rounded-xl border px-1.5 py-2 text-center leading-tight cursor-pointer " + (sub === t.k ? "border-neutral-800 dark:border-neutral-200 ring-1 ring-neutral-800 dark:ring-neutral-200 bg-neutral-50 dark:bg-neutral-800/60" : "border-[var(--line)]")}>
              <div className="text-[11px] sm:text-xs font-semibold text-neutral-600 dark:text-neutral-300">{t.lb}</div>
              <div className={"text-xl font-black tabular-nums " + t.cls}>{t.n}</div>
            </button>
          ))}
        </div>
      </div>

      {state === "loading" && <div className="bd-card p-4 text-sm text-neutral-500 text-center">Memuat...</div>}
      {state === "err" && <div className="bd-card p-4 text-sm text-red-600 dark:text-red-400 text-center">Data Tukar Botol gagal dimuat. Periksa sinyal, lalu tekan Muat ulang.</div>}

      {state === "ok" && sub === "btl" && showYl && ylRows.length > 0 && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Botol per YL · {bulan}</div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead><tr><th className={th + " w-10 text-center"}>No</th><th className={th}>Nama YL</th><th className={th + " text-right"}>Botol</th></tr></thead>
              <tbody>
                {ylRows.slice().sort((a, b) => b.jml - a.jml).map((y, i) => {
                  const open = openYl === y.nama;
                  const det = open ? entOf(y.nama) : [];
                  return (
                    <React.Fragment key={y.nama}>
                      <tr onClick={() => setOpenYl(open ? null : y.nama)} className={"cursor-pointer " + (i % 2 ? "bg-neutral-50 dark:bg-neutral-800/30" : "")}>
                        <td className={td + " text-center text-xs text-neutral-500 tabular-nums"}>{i + 1}</td>
                        <td className={td + " text-sm font-semibold break-words"}><span className="inline-flex items-center gap-1">{y.nama}<ChevronDown className={"w-4 h-4 text-neutral-400 transition-transform " + (open ? "rotate-180" : "")} /></span></td>
                        <td className={td + " text-right font-black tabular-nums"}>{y.jml}</td>
                      </tr>
                      {open && (
                        <tr><td colSpan={3} className="p-0 border-t border-[var(--line)] bg-neutral-50 dark:bg-neutral-900/40">
                          {det.length === 0 ? <div className="px-3 py-2 text-xs text-neutral-500">Belum ada penukaran bulan ini.</div> : (
                            <table className="w-full text-left border-collapse">
                              <thead><tr><th className={th}>Nama plg</th><th className={th + " whitespace-nowrap"}>Tgl kumpul</th><th className={th + " text-right"}>Botol</th></tr></thead>
                              <tbody>{det.map((r) => (
                                <tr key={r.id}>
                                  <td className={td + " text-sm font-semibold break-words"}>{r.nama || r.telp || "-"}</td>
                                  <td className={td + " text-xs whitespace-nowrap tabular-nums"}>{fmtTglTh(r.tgl)}</td>
                                  <td className={td + " text-right font-bold tabular-nums"}>{r.jml}</td>
                                </tr>
                              ))}</tbody>
                            </table>
                          )}
                        </td></tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot><tr className="bg-neutral-200 dark:bg-neutral-800"><td className="px-2 py-2 font-bold" colSpan={2}>Total</td><td className="px-2 py-2 text-right font-black text-red-700 dark:text-red-400 tabular-nums">{grandTotal}</td></tr></tfoot>
            </table>
          </div>
        </div>
      )}

      {state === "ok" && sub === "btl" && !showYl && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Apk botol {bulan} {yy} · {entRows.length} penukaran</div>
          {entRows.length === 0 ? (
            <div className="p-3 text-sm text-neutral-600 dark:text-neutral-300">Belum ada penukaran di bulan ini. Data masuk otomatis setelah Submit di tab Tukar Botol pada aplikasi YLM JOSS TB berhasil.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead><tr><th className={th}>Nama plg</th><th className={th + " whitespace-nowrap"}>Tgl kumpul</th><th className={th + " text-right"}>Botol</th>{showYl && <th className={th}>YL</th>}</tr></thead>
                <tbody>
                  {entRows.map((r, i) => (
                    <tr key={r.id} className={i % 2 ? "bg-neutral-50 dark:bg-neutral-800/30" : ""}>
                      <td className={td + " text-sm font-semibold break-words"}>{r.nama || r.telp || "-"}</td>
                      <td className={td + " text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap tabular-nums"}>{fmtTglTh(r.tgl)}</td>
                      <td className={td + " text-right text-base font-bold tabular-nums"}>{r.jml}</td>
                      {showYl && <td className={td + " text-xs text-neutral-600 dark:text-neutral-400 break-words"}>{r.yl_nama || "YL ?"}</td>}
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr className="bg-neutral-200 dark:bg-neutral-800"><td className="px-2 py-2 font-bold" colSpan={2}>Total</td><td className="px-2 py-2 text-right font-black text-red-700 dark:text-red-400 tabular-nums">{total}</td>{showYl && <td />}</tr></tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {state === "ok" && sub === "plg" && (
        <div className="bd-card overflow-hidden">
          <div className="p-2.5 border-b border-[var(--line)]">
            <div className="text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 mb-1.5">Total plg apk botol · {daftarTotal}</div>
            <input value={dq} onChange={(e) => { setDq(e.target.value); setDn(30); }} placeholder="Cari nama pelanggan" aria-label="Cari nama pelanggan apk botol" className="w-full rounded-lg border border-[var(--line)] bg-transparent px-3 py-2 text-sm" />
          </div>
          {daftarRows.length === 0 ? (
            <div className="px-3 py-3 text-sm text-neutral-600 dark:text-neutral-300">{daftarTotal === 0 ? "Belum ada data daftar plg apk botol." : "Tidak ada nama yang cocok."}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead><tr><th className={th + " w-10 text-center"}>No</th><th className={th}>Nama plg</th><th className={th + " whitespace-nowrap"}>Tgl daftar</th>{showYl && <th className={th}>YL</th>}</tr></thead>
                <tbody>
                  {daftarRows.slice(0, dn).map((r, i) => (
                    <tr key={r.id} className={i % 2 ? "bg-neutral-50 dark:bg-neutral-800/30" : ""}>
                      <td className={td + " text-center text-xs text-neutral-500 tabular-nums"}>{i + 1}</td>
                      <td className={td + " text-sm font-semibold break-words"}>{r.nama}</td>
                      <td className={td + " text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap tabular-nums"}>{fmtTglTh(r.tgl)}</td>
                      {showYl && <td className={td + " text-xs text-neutral-600 dark:text-neutral-400 break-words"}>{r.yl_nama || "YL ?"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {daftarRows.length > dn && (
            <button type="button" onClick={() => setDn((n) => n + 50)} className="w-full py-2.5 text-sm font-semibold text-brand-600 dark:text-brand-400 bg-neutral-50 dark:bg-neutral-800/40 cursor-pointer">Tampilkan lebih banyak ({daftarRows.length - dn})</button>
          )}
        </div>
      )}

      {state === "ok" && sub === "baru" && (
        <div className="bd-card overflow-hidden">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 border-b border-[var(--line)]">Plg apk baru (Register TB) {bulan} {yy} · {regRows.length}</div>
          {regRows.length === 0 ? (
            <div className="px-3 py-3 text-sm text-neutral-600 dark:text-neutral-300">Belum ada pelanggan apk baru di bulan ini.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead><tr><th className={th + " w-10 text-center"}>No</th><th className={th}>Nama plg</th><th className={th + " whitespace-nowrap"}>Tgl daftar</th><th className={th}>No. HP</th>{showYl && <th className={th}>YL</th>}</tr></thead>
                <tbody>
                  {regRows.map((r, i) => (
                    <tr key={r.id} className={i % 2 ? "bg-neutral-50 dark:bg-neutral-800/30" : ""}>
                      <td className={td + " text-center text-xs text-neutral-500 tabular-nums"}>{i + 1}</td>
                      <td className={td + " text-sm font-semibold break-words"}>{r.nama}{r.jenis ? <span className="ml-1 text-xs font-medium text-neutral-500">{r.jenis}</span> : null}</td>
                      <td className={td + " text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap tabular-nums"}>{fmtTglTh(r.tgl)}</td>
                      <td className={td + " text-xs text-neutral-700 dark:text-neutral-300 tabular-nums"}>{r.telp || "–"}</td>
                      {showYl && <td className={td + " text-xs text-neutral-600 dark:text-neutral-400 break-words"}>{r.yl_nama || "YL ?"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {scan && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={() => { if (scan.phase !== "loading" && scan.phase !== "saving") setScan(null); }}>
          <div className="w-full sm:max-w-lg bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[88vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-[var(--line)]">
              <b className="text-base">Scan foto Tukar Botol</b>
              <div className="text-[11px] text-neutral-500">Foto hanya dibaca datanya, tidak disimpan. Data dengan nama, tanggal, dan jumlah botol yang sama persis dilewati.</div>
            </div>
            <div className="overflow-y-auto flex-1">
              {(scan.phase === "loading" || scan.phase === "saving") && <div className="p-6 text-sm text-center text-neutral-500">{scan.phase === "loading" ? "Membaca foto..." : "Menyimpan..."}</div>}
              {(scan.phase === "err" || scan.phase === "done") && <div className={"p-5 text-sm " + (scan.phase === "err" ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400")}>{scan.msg}</div>}
              {scan.phase === "review" && (scan.rows.length === 0 ? <div className="p-5 text-sm text-neutral-600">{scan.msg}</div> : (
                <ul>
                  {scan.rows.map((x) => (
                    <li key={x.i} className={"flex items-start gap-2.5 px-4 py-2.5 border-b border-[var(--line)] " + (x.sudah ? "opacity-50" : "")}>
                      <input type="checkbox" className="mt-1 w-5 h-5 shrink-0" disabled={x.sudah} checked={!!pilih[x.i] && !x.sudah} onChange={(e) => setPilih({ ...pilih, [x.i]: e.target.checked })} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2"><b className="text-sm break-words">{x.nama}</b><b className="tabular-nums">{x.jml}</b></div>
                        <div className="text-xs text-neutral-600 dark:text-neutral-400">{fmtTglTh(x.tgl)}{x.sudah ? " · sudah ada, dilewati" : ""}</div>
                        {x.yl_nama ? <div className="text-xs text-neutral-600 dark:text-neutral-400">{x.yl_nama}</div> : (
                          <select value={ylPick[x.i] || ""} onChange={(e) => setYlPick({ ...ylPick, [x.i]: e.target.value })} className="mt-1 w-full rounded-lg border border-red-300 bg-transparent px-2 py-1 text-xs">
                            <option value="">YL "{x.yl_teks || "?"}" tidak dikenal, pilih YL</option>
                            {scan.yls.map((n) => <option key={n} value={n}>{n}</option>)}
                          </select>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ))}
            </div>
            <div className="p-3 border-t border-[var(--line)] flex gap-2">
              <button type="button" disabled={scan.phase === "loading" || scan.phase === "saving"} onClick={() => setScan(null)} className="flex-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 py-2.5 text-sm font-semibold cursor-pointer">{scan.phase === "done" ? "Selesai" : "Tutup"}</button>
              {scan.phase === "review" && scan.rows.some((x) => pilih[x.i] && !x.sudah) && (
                <button type="button" onClick={() => void simpanScan()} className="flex-1 rounded-lg bg-emerald-600 text-white py-2.5 text-sm font-bold cursor-pointer">Masukkan {scan.rows.filter((x) => pilih[x.i] && !x.sudah).length} data</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
