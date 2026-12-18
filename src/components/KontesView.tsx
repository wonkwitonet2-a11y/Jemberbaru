import React from "react";
import { safeFetchJson } from "../lib/safeFetch";
import {
  KontesConfig, KontesRule, KontesTku, KontesProfil, KontesYlSetting, KontesHasil, KontesYlData, KontesPoinRow, KontesTier,
  hitungKontes, kontesTerapkanKoreksi, kontesTotalKoreksi, kontesNormalisasi, kontesYlBawaan, kontesRentang, kontesDow, kontesRuleBawaan,
} from "../lib/kontes";
type KontesYlEntry = { nama: string; area?: string; status?: string };

const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const TKU_LABEL: Record<KontesTku, string> = { center: "TKU Center", ganjil: "Dropping Ganjil", genap: "Dropping Genap" };
const PROF_LABEL: Record<KontesProfil, string> = { lama: "YL Lama", baruA: "YL Baru A", baruB: "YL Baru B", helper: "Helper" };

const normArea = (v: any): string => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d ? d.slice(-2).padStart(2, "0") : "";
};
const areaYl = (y: KontesYlEntry): string => {
  const m = String(y.nama || "").match(/^(?:Area\s*)?(\d{1,3})(?!\d)/i);
  return normArea(y.area || (m ? m[1] : ""));
};
const fmtTgl = (t: string) => `${HARI[kontesDow(t)]} ${+t.slice(8)}/${+t.slice(5, 7)}`;
const fmtN = (n: number, d = 0) => n.toLocaleString("id-ID", { maximumFractionDigits: d });

const fieldCls =
  "min-w-0 text-xs font-semibold py-1 px-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 outline-none focus:ring-2 focus:ring-red-500/40";
const btnGhost =
  "px-2 py-1 rounded-lg text-[11px] font-semibold border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700 cursor-pointer";

function Num({ v, on, w = "w-20" }: { v: number; on: (n: number) => void; w?: string }) {
  const [t, setT] = React.useState(String(v));
  React.useEffect(() => { if (Number(t) !== v) setT(String(v)); }, [v]);
  return (
    <input
      type="number" inputMode="decimal" step="any" value={t}
      className={`${fieldCls} ${w} text-center bd-num`}
      onChange={(e) => {
        setT(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && !isNaN(n)) on(n);
      }}
    />
  );
}
function Txt({ v, on, w = "w-full" }: { v: string; on: (s: string) => void; w?: string }) {
  return <input type="text" value={v} className={`${fieldCls} ${w}`} onChange={(e) => on(e.target.value)} />;
}
function Tgl({ v, on }: { v: string; on: (s: string) => void }) {
  return <input type="date" value={v} className={`${fieldCls} bd-num`} onChange={(e) => on(e.target.value)} />;
}
function Cek({ v, on, children }: { v: boolean; on: (b: boolean) => void; children?: React.ReactNode }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer">
      <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} className="w-3.5 h-3.5 accent-red-600" />
      {children}
    </label>
  );
}
function Kartu({ judul, sub, children }: { judul: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="bd-card p-3 space-y-2">
      <div>
        <div className="text-xs font-bold uppercase tracking-wide text-neutral-900 dark:text-neutral-100">{judul}</div>
        {sub && <div className="bd-sub">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

function TabelPoin({ rows, a, b, onChange }: { rows: KontesPoinRow[]; a: string; b: string; onChange: (r: KontesPoinRow[]) => void }) {
  const set = (i: number, k: keyof KontesPoinRow, n: number) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: n } : r)));
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr className="text-left bd-label"><th className="pr-2">Mulai {a}</th><th className="pr-2">Mulai {b}</th><th className="pr-2">Poin</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="pr-2 py-0.5"><Num v={r.a} on={(n) => set(i, "a", n)} /></td>
                <td className="pr-2 py-0.5"><Num v={r.b} on={(n) => set(i, "b", n)} /></td>
                <td className="pr-2 py-0.5"><Num v={r.p} on={(n) => set(i, "p", n)} /></td>
                <td><button className={btnGhost} onClick={() => onChange(rows.filter((_, j) => j !== i))}>Hapus</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className={btnGhost} onClick={() => onChange([...rows, { a: 0, b: 0, p: 0 }])}>+ Tambah baris</button>
    </div>
  );
}
function TabelTier({ rows, kepala, onChange }: { rows: KontesTier[]; kepala: string; onChange: (r: KontesTier[]) => void }) {
  const set = (i: number, k: keyof KontesTier, n: number) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: n } : r)));
  return (
    <div className="space-y-2">
      <table className="text-xs">
        <thead><tr className="text-left bd-label"><th className="pr-2">{kepala}</th><th className="pr-2">Poin</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="pr-2 py-0.5"><Num v={r.min} on={(n) => set(i, "min", n)} /></td>
              <td className="pr-2 py-0.5"><Num v={r.p} on={(n) => set(i, "p", n)} /></td>
              <td><button className={btnGhost} onClick={() => onChange(rows.filter((_, j) => j !== i))}>Hapus</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className={btnGhost} onClick={() => onChange([...rows, { min: 0, p: 0 }])}>+ Tambah baris</button>
    </div>
  );
}

function KalenderDouble({ r, onChange }: { r: KontesRule; onChange: (dbl: string[], dbl2: string[]) => void }) {
  const ds = kontesRentang(r.mulai, r.selesai);
  if (!ds.length) return <div className="bd-sub">Isi periode kontes dulu.</div>;
  const ketuk = (t: string) => {
    const dbl = [...r.dbl], dbl2 = [...(r.dbl2 || [])];
    const i = dbl.indexOf(t), j = dbl2.indexOf(t);
    if (i >= 0) { dbl.splice(i, 1); dbl2.push(t); }
    else if (j >= 0) dbl2.splice(j, 1);
    else dbl.push(t);
    onChange(dbl, dbl2);
  };
  const pad = kontesDow(ds[0]);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-7 gap-1 max-w-md">
        {HARI.map((h) => <div key={h} className="bd-label text-center">{h}</div>)}
        {Array.from({ length: pad }).map((_, i) => <div key={"p" + i} />)}
        {ds.map((t) => {
          const aktif1 = r.dbl.includes(t), aktif2 = (r.dbl2 || []).includes(t);
          const cls = aktif1 ? "bg-red-600 text-white border-red-600" : aktif2 ? "bg-[#ea580c] text-white border-[#ea580c]"
            : "bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700";
          return (
            <button key={t} onClick={() => ketuk(t)} className={`py-2 rounded-lg border text-xs font-bold bd-num ${cls}`}>
              {+t.slice(8)}<span className="block text-[9px] font-medium opacity-80">{+t.slice(5, 7)}/{t.slice(2, 4)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------------
interface PengProps {
  cfg: KontesConfig;
  update: (fn: (c: KontesConfig) => void) => void;
  ylList: KontesYlEntry[];
  tkuJadwal: Record<string, KontesTku>;
  simpan: () => void;
  menyimpan: boolean;
  pesan: string;
  tutup: () => void;
}

function Pengaturan({ cfg, update, ylList, tkuJadwal, simpan, menyimpan, pesan, tutup }: PengProps) {
  const [tku, setTku] = React.useState<KontesTku>("center");
  const [buka, setBuka] = React.useState<string>("");
  const r = cfg.rules[tku];
  const setR = (fn: (r: KontesRule) => void) => update((c) => fn(c.rules[tku]));
  const grpA = r.hari.filter((d) => !r.grpB.includes(d)).map((d) => HARI[d]).join("/") || "-";
  const grpB = r.grpB.map((d) => HARI[d]).join("/") || "-";
  const toggleHari = (list: number[], d: number) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d].sort());

  const hapusLulus = (i: number) =>
    update((c) => {
      const rr = c.rules[tku];
      rr.lulus.splice(i, 1);
      Object.values(c.yl).forEach((s) => {
        if (s.tku !== tku) return;
        const baru: Record<string, boolean> = {};
        Object.entries(s.cek || {}).forEach(([k, v]) => { const n = Number(k); if (n < i) baru[k] = v; else if (n > i) baru[String(n - 1)] = v; });
        s.cek = baru;
      });
    });
  const hapusExtra = (i: number) =>
    update((c) => {
      const rr = c.rules[tku];
      rr.extra.splice(i, 1);
      Object.values(c.yl).forEach((s) => {
        if (s.tku !== tku) return;
        const baru: Record<string, boolean> = {};
        Object.entries(s.ex || {}).forEach(([k, v]) => { const n = Number(k); if (n < i) baru[k] = v; else if (n > i) baru[String(n - 1)] = v; });
        s.ex = baru;
      });
    });

  const ylAktif = ylList.filter((y) => String(y.status || "").toLowerCase() !== "resign");
  const setYl = (a: string, fn: (s: KontesYlSetting) => void) =>
    update((c) => { if (!c.yl[a]) c.yl[a] = kontesYlBawaan(); fn(c.yl[a]); });

  return (
    <div className="space-y-2.5">
      <div className="bd-card px-3 py-2 flex flex-wrap items-center gap-2 justify-between">
        <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Pengaturan Kontes</div>
        <div className="flex items-center gap-1.5">
          {pesan && <span className="bd-sub font-semibold">{pesan}</span>}
          <button className={btnGhost} onClick={tutup}>Kembali</button>
          <button className="bd-btn !min-h-0 !py-1 !px-2.5 !text-[11px]" onClick={simpan} disabled={menyimpan}>{menyimpan ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </div>

      <Kartu judul="Umum">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-full sm:w-80"><Txt v={cfg.judul} on={(s) => update((c) => { c.judul = s; })} /></div>
          <Cek v={cfg.enabled} on={(b) => update((c) => { c.enabled = b; })}>Tampilkan menu Kontes di akun YL (BK)</Cek>
        </div>
      </Kartu>

      <Kartu judul="Peserta (tiap YL)">
        <div className="overflow-x-auto">
          <table className="text-xs w-full">
            <thead><tr className="text-left bd-label"><th className="pr-2">YL</th><th className="pr-2">Kelompok</th><th className="pr-2">Profil</th><th className="pr-2">Basic</th><th /></tr></thead>
            <tbody>
              {ylAktif.map((y) => {
                const a = areaYl(y);
                if (!a) return null;
                const s0 = cfg.yl[a] || kontesYlBawaan();
                const dariJadwal = tkuJadwal[a];
                const s = { ...s0, tku: dariJadwal || s0.tku };
                const rr = cfg.rules[s.tku];
                const baru = s.prof === "baruA" || s.prof === "baruB";
                return (
                  <React.Fragment key={a}>
                    <tr>
                      <td className="pr-2 py-1 font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100">{y.nama}</td>
                      <td className="pr-2 py-1">
                        {dariJadwal ? (
                          <span className="bd-sub whitespace-nowrap">{TKU_LABEL[dariJadwal]}</span>
                        ) : (
                          <select className={fieldCls} value={s.tku} onChange={(e) => setYl(a, (x) => { x.tku = e.target.value as KontesTku; })}>
                            {(Object.keys(TKU_LABEL) as KontesTku[]).map((k) => <option key={k} value={k}>{TKU_LABEL[k]}</option>)}
                          </select>
                        )}
                      </td>
                      <td className="pr-2 py-1">
                        <select className={fieldCls} value={s.prof} onChange={(e) => setYl(a, (x) => { x.prof = e.target.value as KontesProfil; })}>
                          {(Object.keys(PROF_LABEL) as KontesProfil[]).map((k) => <option key={k} value={k}>{PROF_LABEL[k]}</option>)}
                        </select>
                      </td>
                      <td className="pr-2 py-1">{baru ? <span className="bd-sub">{rr.basicBaru}</span> : <Num v={s.basic} on={(n) => setYl(a, (x) => { x.basic = n; })} />}</td>
                      <td className="py-1"><button className={btnGhost} onClick={() => setBuka(buka === a ? "" : a)}>{buka === a ? "Tutup" : "Detail"}</button></td>
                    </tr>
                    {buka === a && (
                      <tr>
                        <td colSpan={5} className="pb-3">
                          <div className="bd-subcard p-3 space-y-3">
                            <div>
                              <div className="bd-label mb-1">Syarat manual</div>
                              <div className="flex flex-col gap-1">
                                {rr.lulus.map((x, i) => x.k === "cek" && x.on ? (
                                  <Cek key={i} v={!!s.cek?.[String(i)]} on={(b) => setYl(a, (z) => { z.cek = { ...z.cek, [String(i)]: b }; })}>{x.l}</Cek>
                                ) : null)}
                              </div>
                            </div>
                            {s.prof === "baruB" && (
                              <div>
                                <div className="bd-label mb-1">Bonus lain (YL Baru B)</div>
                                <div className="flex flex-col gap-1">
                                  {rr.extra.map((x, i) => (
                                    <Cek key={i} v={!!s.ex?.[String(i)]} on={(b) => setYl(a, (z) => { z.ex = { ...z.ex, [String(i)]: b }; })}>{x.l} (+{x.p})</Cek>
                                  ))}
                                </div>
                              </div>
                            )}
                            <div>
                              <div className="bd-label mb-1">Tanggal tanpa poin harian</div>
                              <div className="flex flex-wrap gap-1">
                                {kontesRentang(rr.mulai, rr.selesai).filter((t) => rr.hari.includes(kontesDow(t))).map((t) => (
                                  <button key={t} onClick={() => setYl(a, (z) => { z.skip = { ...z.skip, [t]: !z.skip?.[t] }; })}
                                    className={`px-1.5 py-1 rounded-md border text-[10px] font-semibold bd-num ${s.skip?.[t] ? "bg-red-600 text-white border-red-600" : "bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700"}`}>
                                    {fmtTgl(t)}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Kartu>

      <div className="flex flex-wrap items-center gap-2">
        <div className="bd-seg">
          {(Object.keys(TKU_LABEL) as KontesTku[]).map((k) => (
            <button key={k} data-active={tku === k} onClick={() => setTku(k)}>{TKU_LABEL[k]}</button>
          ))}
        </div>
        <button className={btnGhost} onClick={() => { if (window.confirm(`Kembalikan semua aturan ${TKU_LABEL[tku]} ke aturan awal?`)) update((c) => { c.rules[tku] = kontesRuleBawaan(tku); }); }}>Kembalikan aturan awal</button>
      </div>

      <Kartu judul={`Periode & absen · ${TKU_LABEL[tku]}`}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold">Mulai <Tgl v={r.mulai} on={(s) => setR((x) => { x.mulai = s; })} /></label>
          <label className="text-xs font-semibold">Selesai <Tgl v={r.selesai} on={(s) => setR((x) => { x.selesai = s; })} /></label>
          <label className="text-xs font-semibold">Pembagi rata-rata <Num v={Number(r.pembagi) || 0} on={(n) => setR((x) => { x.pembagi = n > 0 ? n : ""; })} /> <span className="bd-sub">(0 = {kontesRentang(r.mulai, r.selesai).length} hari)</span></label>
        </div>
        <div>
          <div className="bd-label mb-1">Hari kunjungan</div>
          <div className="flex flex-wrap gap-1">
            {HARI.map((h, d) => (
              <button key={d} onClick={() => setR((x) => { x.hari = toggleHari(x.hari, d); x.grpB = x.grpB.filter((g) => x.hari.includes(g)); })}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${r.hari.includes(d) ? "bg-red-600 text-white border-red-600" : "bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700"}`}>{h}</button>
            ))}
          </div>
        </div>
        <div>
          <div className="bd-label mb-1">Hari kolom Mulai B</div>
          <div className="flex flex-wrap gap-1">
            {r.hari.map((d) => (
              <button key={d} onClick={() => setR((x) => { x.grpB = toggleHari(x.grpB, d); })}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${r.grpB.includes(d) ? "bg-red-600 text-white border-red-600" : "bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700"}`}>{HARI[d]}</button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Cek v={r.absen.on} on={(b) => setR((x) => { x.absen.on = b; })}>Batasi absen</Cek>
          <label className="text-xs font-semibold">Batas &lt; <Num v={r.absen.batas} on={(n) => setR((x) => { x.absen.batas = n; })} /> btl</label>
          <label className="text-xs font-semibold">Maks <Num v={r.absen.maks} on={(n) => setR((x) => { x.absen.maks = n; })} /> kali</label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold">Basic YL Baru <Num v={r.basicBaru} on={(n) => setR((x) => { x.basicBaru = n; })} /> btl</label>
        </div>
      </Kartu>

      <Kartu judul="Poin harian · YL Lama & Helper">
        <TabelPoin rows={r.poin.lama} a={grpA} b={grpB} onChange={(rows) => setR((x) => { x.poin.lama = rows; })} />
      </Kartu>
      <Kartu judul="Poin harian · YL Baru A & B">
        <TabelPoin rows={r.poin.baru} a={grpA} b={grpB} onChange={(rows) => setR((x) => { x.poin.baru = rows; })} />
      </Kartu>

      <Kartu judul="Double poin">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold inline-flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded bg-red-600" /> Pengali 1 <Num v={r.dblX} on={(n) => setR((x) => { x.dblX = n; })} /></label>
          <label className="text-xs font-semibold inline-flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded bg-[#ea580c]" /> Pengali 2 <Num v={r.dblY} on={(n) => setR((x) => { x.dblY = n; })} /></label>
          <button className={btnGhost} onClick={() => setR((x) => { x.dbl = kontesRentang(x.mulai, x.selesai); x.dbl2 = []; })}>Semua pengali 1</button>
          <button className={btnGhost} onClick={() => setR((x) => { x.dbl = []; x.dbl2 = []; })}>Kosongkan</button>
        </div>
        <KalenderDouble r={r} onChange={(dbl, dbl2) => setR((x) => { x.dbl = dbl; x.dbl2 = dbl2; })} />
      </Kartu>

      <Kartu judul="Bonus kenaikan rata-rata">
        <TabelTier rows={r.naik.t} kepala="Naik dari basic (btl) mulai" onChange={(rows) => setR((x) => { x.naik.t = rows; })} />
        <div className="flex flex-wrap items-center gap-3">
          <span className="bd-label">Berlaku untuk</span>
          <Cek v={r.naik.lama} on={(b) => setR((x) => { x.naik.lama = b; })}>Lama & Helper</Cek>
          <Cek v={r.naik.baruA} on={(b) => setR((x) => { x.naik.baruA = b; })}>Baru A</Cek>
          <Cek v={r.naik.baruB} on={(b) => setR((x) => { x.naik.baruB = b; })}>Baru B</Cek>
          <label className="text-xs font-semibold">Basis Baru A <Num v={r.naik.baseBaru} on={(n) => setR((x) => { x.naik.baseBaru = n; })} /> btl</label>
        </div>
      </Kartu>

      <Kartu judul="Bonus sampah botol">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold">Dari <Tgl v={r.botol.dari} on={(s) => setR((x) => { x.botol.dari = s; })} /></label>
          <label className="text-xs font-semibold">Sampai <Tgl v={r.botol.sampai} on={(s) => setR((x) => { x.botol.sampai = s; })} /></label>
          <Cek v={r.botol.baruB} on={(b) => setR((x) => { x.botol.baruB = b; })}>Berlaku untuk YL Baru B</Cek>
        </div>
        <TabelTier rows={r.botol.t} kepala="Botol terkumpul mulai" onChange={(rows) => setR((x) => { x.botol.t = rows; })} />
      </Kartu>

      <Kartu judul="Syarat lulus">
        <div className="space-y-2">
          {r.lulus.map((x, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Cek v={x.on} on={(b) => setR((z) => { z.lulus[i].on = b; })} />
              <div className="flex-1 min-w-[12rem]"><Txt v={x.l} on={(s) => setR((z) => { z.lulus[i].l = s; })} /></div>
              {(x.k === "pb" || x.k === "botol") && <Num v={x.v || 0} on={(n) => setR((z) => { z.lulus[i].v = n; })} />}
              {x.k !== "avg" && <Cek v={!!x.w} on={(b) => setR((z) => { z.lulus[i].w = b; })}>Wajib</Cek>}
              {x.k === "cek" && <button className={btnGhost} onClick={() => hapusLulus(i)}>Hapus</button>}
            </div>
          ))}
          <button className={btnGhost} onClick={() => setR((z) => { z.lulus.push({ k: "cek", l: "Syarat baru", on: true, w: false }); })}>+ Tambah syarat manual</button>
        </div>
      </Kartu>

      <Kartu judul="Bonus lain (YL Baru B)">
        <div className="space-y-2">
          {r.extra.map((x, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[12rem]"><Txt v={x.l} on={(s) => setR((z) => { z.extra[i].l = s; })} /></div>
              <Num v={x.p} on={(n) => setR((z) => { z.extra[i].p = n; })} />
              <button className={btnGhost} onClick={() => hapusExtra(i)}>Hapus</button>
            </div>
          ))}
          <button className={btnGhost} onClick={() => setR((z) => { z.extra.push({ l: "Bonus baru", p: 0 }); })}>+ Tambah bonus</button>
        </div>
      </Kartu>

      <Kartu judul="Catatan">
        <textarea className={`${fieldCls} w-full min-h-[6rem]`} value={r.note} onChange={(e) => setR((z) => { z.note = e.target.value; })} />
      </Kartu>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tampilan 4 Tabel Kontes (Admin)
// ---------------------------------------------------------------------------
interface KontesDataServer {
  ok: boolean;
  hariBuka: Record<string, boolean>;
  yl: Record<string, KontesYlData & { nama: string; area: string; plan?: Record<string, number> }>;
}

export function KontesView({ ylList }: { ylList: KontesYlEntry[] }) {
  const [cfg, setCfg] = React.useState<KontesConfig | null>(null);
  const [data, setData] = React.useState<KontesDataServer | null>(null);
  const [tkuJadwal, setTkuJadwal] = React.useState<Record<string, KontesTku>>({});
  const [memuat, setMemuat] = React.useState(true);
  const [galat, setGalat] = React.useState("");
  const [mode, setMode] = React.useState<"hasil" | "setting">("hasil");
  const [menyimpan, setMenyimpan] = React.useState(false);
  const [pesan, setPesan] = React.useState("");
  const [bdDirty, setBdDirty] = React.useState(false);

  const muat = React.useCallback(async () => {
    setMemuat(true);
    setGalat("");
    const c = await safeFetchJson<{ ok: boolean; config: any; tkuJadwal?: Record<string, KontesTku> }>("/api/getKontesConfig");
    const d = await safeFetchJson<KontesDataServer>("/api/getKontesData");
    if (c?.ok) {
      setCfg(kontesNormalisasi(c.config));
      setTkuJadwal(c.tkuJadwal || {});
      setBdDirty(false);
    } else setGalat("Pengaturan kontes gagal dimuat.");
    if (d?.ok) setData(d); else if (c?.ok) setGalat("Data kontes gagal dimuat.");
    setMemuat(false);
  }, []);
  React.useEffect(() => { muat(); }, [muat]);

  const update = React.useCallback((fn: (c: KontesConfig) => void) => {
    setCfg((prev) => {
      if (!prev) return prev;
      const n: KontesConfig = JSON.parse(JSON.stringify(prev));
      fn(n);
      return n;
    });
  }, []);

  const simpan = async () => {
    if (!cfg) return;
    setMenyimpan(true);
    setPesan("");
    const res = await safeFetchJson<{ ok: boolean; config: any }>("/api/saveKontesConfig", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: cfg }),
    });
    if (res?.ok) {
      setCfg(kontesNormalisasi(res.config));
      setBdDirty(false);
      setPesan("Tersimpan.");
      const d = await safeFetchJson<KontesDataServer>("/api/getKontesData");
      if (d?.ok) setData(d);
      setTimeout(() => setPesan(""), 3000);
    } else setPesan("Gagal menyimpan.");
    setMenyimpan(false);
  };

  const barisBase = React.useMemo(() => {
    if (!cfg) return [];
    return ylList
      .filter((y) => String(y.status || "").toLowerCase() !== "resign")
      .map((y) => {
        const a = areaYl(y);
        const s0 = cfg.yl[a] || kontesYlBawaan();
        const s: KontesYlSetting = { ...s0, tku: tkuJadwal[a] || s0.tku };
        const rule = cfg.rules[s.tku];
        return { y, a, s, rule };
      })
      .filter((x) => !!x.a);
  }, [cfg, ylList, tkuJadwal]);

  const kolom = React.useMemo(() => {
    if (!cfg) return [] as string[];
    const rules = barisBase.length > 0 ? barisBase.map((x) => x.rule) : (Object.values(cfg.rules) as KontesRule[]);
    const visitDates = new Set<string>();
    rules.forEach((r) => {
      const allowed = new Set(r.hari || []);
      kontesRentang(r.mulai, r.selesai).forEach((t) => {
        if (allowed.has(kontesDow(t))) visitDates.add(t);
      });
    });
    return Array.from(visitDates).sort();
  }, [cfg, barisBase]);

  const baris = React.useMemo(() => {
    if (!cfg || !data) return [];
    const kosong: KontesYlData & { plan?: Record<string, number> } = { sales: {}, pb: {}, botol: {}, plan: {} };
    const allOpen: Record<string, boolean> = {};
    kolom.forEach((t) => { allOpen[t] = true; });
    return barisBase
      .map(({ y, a, s, rule }) => {
        const kor = cfg.koreksi?.[a] || {};
        const korPb = cfg.koreksiPb?.[a] || {};
        const korBotol = cfg.koreksiBotol?.[a] || {};
        const yd0 = data.yl[a] || kosong;
        const { data: yd, hariBuka: hbKor } = kontesTerapkanKoreksi(yd0, data.hariBuka, kor, { pb: korPb, botol: korBotol });
        const hasil: KontesHasil = hitungKontes(rule, s, yd, hbKor);
        const savedBd = cfg.breakdown?.[a];
        const planMap = savedBd && Object.keys(savedBd).length > 0 ? savedBd : (yd.plan || {});
        const openPlan: Record<string, boolean> = { ...allOpen };
        kontesRentang(rule.mulai, rule.selesai).forEach((t) => { openPlan[t] = true; });
        const planHasil = hitungKontes(rule, s, { sales: planMap, pb: {}, botol: {} }, openPlan);
        const botolRule = rule.lulus.find((x) => x.k === "botol" && x.on);
        const pbRule = rule.lulus.find((x) => x.k === "pb" && x.on);
        return {
          y, a, s, rule, hasil, planMap, planHasil, kor, korPb, korBotol, autoSales: yd0.sales || {}, autoPb: yd0.pb || {}, autoBotol: yd0.botol || {}, varian: yd.salesV || {},
          syaratBotol: botolRule?.v || 0,
          syaratPb: pbRule?.v || 0,
          perluBasic: (s.prof === "lama" || s.prof === "helper") && !(Number(s.basic) > 0),
        };
      })
      .sort((p, q) => q.hasil.poinDiakui - p.hasil.poinDiakui || q.hasil.totalPoin - p.hasil.totalPoin || p.y.nama.localeCompare(q.y.nama));
  }, [cfg, data, barisBase, kolom]);

  const setBdCell = (area: string, tgl: string, rawVal: string, fallbackPlan: Record<string, number>) => {
    const n = Math.max(0, Number(rawVal) || 0);
    setBdDirty(true);
    update((c) => {
      if (!c.breakdown) c.breakdown = {};
      if (!c.breakdown[area]) c.breakdown[area] = { ...fallbackPlan };
      if (n > 0) c.breakdown[area][tgl] = n;
      else delete c.breakdown[area][tgl];
    });
  };

  // Koreksi seperti mengetik di sel spreadsheet: isi sel = timpa angka otomatis; kosongkan sel = kembali ke angka otomatis.
  const setKoreksiCell = (area: string, tgl: string, rawVal: string) => {
    const txt = rawVal.trim();
    setBdDirty(true);
    update((c) => {
      if (!c.koreksi) c.koreksi = {};
      if (!c.koreksi[area]) c.koreksi[area] = {};
      if (txt === "") delete c.koreksi[area][tgl];
      else c.koreksi[area][tgl] = Math.max(0, Number(txt) || 0);
      if (Object.keys(c.koreksi[area]).length === 0) delete c.koreksi[area];
      if (Object.keys(c.koreksi).length === 0) delete c.koreksi;
    });
  };
  const setKoreksiVarian = (area: string, tgl: string, v: { yo: number; om: number; os: number; yt: number }) => {
    setBdDirty(true);
    update((c) => {
      if (!c.koreksi) c.koreksi = {};
      if (!c.koreksi[area]) c.koreksi[area] = {};
      c.koreksi[area][tgl] = { yo: Math.max(0, v.yo || 0), om: Math.max(0, v.om || 0), os: Math.max(0, v.os || 0), yt: Math.max(0, v.yt || 0) };
    });
  };
  const setKoreksiLain = (jenis: "koreksiPb" | "koreksiBotol", area: string, tgl: string, rawVal: string) => {
    const txt = rawVal.trim();
    setBdDirty(true);
    update((c) => {
      if (!c[jenis]) c[jenis] = {};
      const m = c[jenis]!;
      if (!m[area]) m[area] = {};
      if (txt === "") delete m[area][tgl];
      else m[area][tgl] = Math.max(0, Number(txt) || 0);
      if (Object.keys(m[area]).length === 0) delete m[area];
      if (Object.keys(m).length === 0) delete c[jenis];
    });
  };
  const resetKoreksiArea = (area: string) => {
    setBdDirty(true);
    update((c) => {
      (["koreksi", "koreksiPb", "koreksiBotol"] as const).forEach((k) => {
        if (c[k]) { delete (c[k] as any)[area]; if (Object.keys(c[k] as any).length === 0) delete c[k]; }
      });
    });
  };

  // Sel input untuk PB / botol: otomatis dari data, bisa dikoreksi seperti sel spreadsheet.
  const inputLain = (jenis: "koreksiPb" | "koreksiBotol", a: string, t: string, kor: Record<string, number>, autoMap: Record<string, number>) => {
    const dikoreksi = kor[t] !== undefined;
    const auto = autoMap[t];
    return (
      <input
        key={`${jenis}-${a}-${t}-${kor[t] ?? "auto"}-${auto ?? ""}`}
        type="number"
        inputMode="numeric"
        defaultValue={dikoreksi ? kor[t] : (auto ?? 0)}
        title={dikoreksi ? `Dikoreksi (otomatis: ${auto ?? 0}). Kosongkan untuk kembali ke angka otomatis.` : "Otomatis. Ketik untuk mengoreksi."}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v === "" && !dikoreksi) return;
          if (!dikoreksi && Number(v) === Number(auto ?? 0)) return;
          if (dikoreksi && v !== "" && Number(v) === Number(kor[t])) return;
          setKoreksiLain(jenis, a, t, v);
        }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        className={`w-14 px-1 py-0.5 text-xs font-semibold text-center rounded border bg-white dark:bg-neutral-800 bd-num outline-none focus:ring-1 focus:ring-red-500 text-neutral-900 dark:text-neutral-100 ${dikoreksi ? "border-amber-500" : "border-neutral-300 dark:border-neutral-700"}`}
      />
    );
  };

  const tarikBdPlan = () => {
    if (!data) return;
    setBdDirty(true);
    update((c) => {
      if (!c.breakdown) c.breakdown = {};
      baris.forEach(({ a }) => {
        const src = data.yl[a]?.plan || {};
        c.breakdown![a] = { ...src };
      });
    });
  };

  const isiPlanBasic = () => {
    setBdDirty(true);
    update((c) => {
      if (!c.breakdown) c.breakdown = {};
      baris.forEach(({ a, rule, planHasil }) => {
        const tgt = Math.round(planHasil.basic);
        if (!(tgt > 0)) return;
        const map: Record<string, number> = { ...(c.breakdown![a] || {}) };
        kontesRentang(rule.mulai, rule.selesai).forEach((t) => {
          if (rule.hari.includes(kontesDow(t))) map[t] = tgt;
        });
        c.breakdown![a] = map;
      });
    });
  };

  const [savingSwitch, setSavingSwitch] = React.useState(false);
  const toggleEnabled = async () => {
    if (!cfg || savingSwitch) return;
    const next = { ...cfg, enabled: !cfg.enabled };
    setSavingSwitch(true);
    setPesan("");
    const res = await safeFetchJson<{ ok: boolean; config: any }>("/api/saveKontesConfig", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: next }),
    });
    if (res?.ok) setCfg(kontesNormalisasi(res.config));
    else setGalat("Gagal mengubah saklar Kontes.");
    setSavingSwitch(false);
  };

  if (memuat && !cfg) return <div className="bd-card p-8 text-center bd-sub">Memuat kontes...</div>;
  if (!cfg) return <div className="bd-card p-8 text-center bd-bad-text">{galat || "Kontes gagal dimuat."} <button className={btnGhost} onClick={muat}>Coba lagi</button></div>;

  if (mode === "setting") {
    return <Pengaturan cfg={cfg} update={update} ylList={ylList} tkuJadwal={tkuJadwal} simpan={simpan} menyimpan={menyimpan} pesan={pesan} tutup={() => setMode("hasil")} />;
  }

  const lulus = baris.filter((b) => b.hasil.status === "LULUS").length;

  return (
    <div className="space-y-2.5">
      <div className="bd-card px-3 py-2 flex flex-wrap items-center gap-2 justify-between">
        <div className="min-w-0">
          <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100 leading-tight">{cfg.judul}</div>
          <div className="bd-sub">{baris.length} YL · {lulus} lulus</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={toggleEnabled}
            disabled={savingSwitch}
            className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
              cfg.enabled
                ? "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700"
                : "bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            } disabled:opacity-50`}
          >
            {savingSwitch ? "..." : cfg.enabled ? "BK: ON" : "BK: OFF"}
          </button>
          <button className={btnGhost} onClick={muat} disabled={memuat}>{memuat ? "..." : "Segarkan"}</button>
          <button className="bd-btn !min-h-0 !py-1 !px-2.5 !text-[11px]" onClick={() => setMode("setting")}>Pengaturan</button>
        </div>
      </div>

      {galat && <div className="bd-card p-2.5 bd-bad-text text-xs font-semibold">{galat}</div>}
      {baris.some((b) => b.perluBasic) && (
        <div className="bd-card px-3 py-2 text-xs font-semibold bd-warn-text">Basic YL belum lengkap di Pengaturan.</div>
      )}

      {/* 1. TABEL BREAKDOWN KONTES */}
      <div className="bd-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--line)]">
          <div className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">1. Breakdown Kontes</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pesan && <span className="bd-sub font-semibold">{pesan}</span>}
            <button type="button" className={btnGhost} onClick={tarikBdPlan}>Tarik BD Plan</button>
            <button type="button" className={btnGhost} onClick={isiPlanBasic}>Isi Basic</button>
            <button type="button" className="bd-btn !min-h-0 !py-1 !px-2.5 !text-[11px]" onClick={simpan} disabled={menyimpan}>
              {menyimpan ? "Menyimpan..." : bdDirty ? "Simpan*" : "Simpan"}
            </button>
          </div>
        </div>
        <div className="bd-table-wrap max-h-[60vh]">
          <table className="bd-table">
            <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
              <tr>
                <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                {kolom.map((t) => <th key={t} className="px-1.5 py-2 bd-label">{fmtTgl(t)}</th>)}
                <th className="px-2 py-2 bd-label">Total Plan</th>
                <th className="px-2 py-2 bd-label">÷</th>
                <th className="px-2 py-2 bd-label">Rata2 Plan</th>
                <th className="px-2 py-2 bd-label">Basic</th>
                <th className="px-2 py-2 bd-label">Est. Poin Harian</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(({ y, a, s, planMap, planHasil, perluBasic }) => {
                const per = new Map(planHasil.hari.map((x) => [x.tgl, x]));
                const avgPlan = Math.floor(planHasil.rata2);
                const okPlan = !perluBasic && planHasil.rata2 >= planHasil.basic;
                const isBaru = s.prof === "baruA" || s.prof === "baruB";
                return (
                  <tr key={a}>
                    <td className="sticky left-0 z-10 px-2 py-1 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                      {y.nama}
                      {isBaru && <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">{PROF_LABEL[s.prof]}</div>}
                    </td>
                      {kolom.map((t) => {
                        const x = per.get(t);
                        if (!x || !x.kunjungan) return <td key={t} className="px-1.5 py-1 bd-sub">·</td>;
                        const val = planMap[t] ?? "";
                        return (
                          <td key={t} className="px-1 py-1">
                            <input
                              type="number"
                              inputMode="numeric"
                              value={val}
                              placeholder="0"
                              onChange={(e) => setBdCell(a, t, e.target.value, planMap)}
                              className="w-14 px-1 py-0.5 text-xs font-semibold text-center rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 bd-num outline-none focus:ring-1 focus:ring-red-500"
                            />
                          </td>
                        );
                      })}
                      <td className="px-2 py-1 bd-num font-semibold">{fmtN(planHasil.totalPenjualan)}</td>
                      <td className="px-2 py-1 bd-num bd-sub">{planHasil.pembagi}</td>
                      <td className={`px-2 py-1 bd-num font-bold ${okPlan ? "bd-ok-text" : "bd-bad-text"}`}>{fmtN(avgPlan)}</td>
                      <td className="px-2 py-1 bd-num">{perluBasic ? "–" : fmtN(planHasil.basic)}</td>
                      <td className="px-2 py-1 bd-num font-bold bd-info-text">{fmtN(planHasil.poinHarian, 1)}</td>
                    </tr>
                  );
                })}
                {baris.length > 0 && (
                  <tr className="font-bold border-t border-[var(--line)]" style={{ background: "var(--bg-inset)" }}>
                    <td className="sticky left-0 z-10 px-2 py-1.5 text-left" style={{ background: "var(--bg-inset)" }}>Total</td>
                    {kolom.map((t) => {
                      const sumT = baris.reduce((acc, b) => acc + (b.planMap[t] || 0), 0);
                      return <td key={t} className="px-1.5 py-1.5 bd-num">{sumT > 0 ? fmtN(sumT) : "·"}</td>;
                    })}
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.planHasil.totalPenjualan, 0))}</td>
                    <td className="px-2 py-1.5 bd-sub">–</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.planHasil.rata2, 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.planHasil.basic, 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.planHasil.poinHarian, 0), 1)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

      {/* 2. TABEL REALISASI PENJUALAN HARIAN SESUAI KUNJUNGAN */}
      <div className="bd-card overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[var(--line)] text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">
          2. Realisasi Penjualan Harian (Sesuai Kunjungan) — ketik di sel untuk koreksi (bingkai kuning = dikoreksi), kosongkan untuk kembali ke angka otomatis
        </div>
        <div className="bd-table-wrap max-h-[60vh]">
          <table className="bd-table">
            <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
              <tr>
                <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                {kolom.map((t) => <th key={t} className="px-2 py-2 bd-label">{fmtTgl(t)}</th>)}
                <th className="px-2 py-2 bd-label">Total Jual</th>
                <th className="px-2 py-2 bd-label">÷</th>
                <th className="px-2 py-2 bd-label">Rata2</th>
                <th className="px-2 py-2 bd-label">Basic</th>
                <th className="px-2 py-2 bd-label">Absen</th>
                <th className="px-2 py-2 bd-label">Status</th>
                <th className="px-2 py-2 bd-label">Hari ke</th>
                <th className="px-2 py-2 bd-label">Rata2 Berjalan</th>
                <th className="px-2 py-2 bd-label">+/- Basic</th>
                <th className="px-2 py-2 bd-label">Status Berjalan</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(({ y, a, s, rule, hasil: h, perluBasic, kor, autoSales }) => {
                const per = new Map(h.hari.map((x) => [x.tgl, x]));
                const avgOk = !perluBasic && h.rata2 >= h.basic;
                const isBaru = s.prof === "baruA" || s.prof === "baruB";
                return (
                  <tr key={a}>
                    <td className="sticky left-0 z-10 px-2 py-1 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                      {y.nama}
                      {isBaru && <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">{PROF_LABEL[s.prof]}</div>}
                    </td>
                      {kolom.map((t) => {
                        const x = per.get(t);
                        if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1 bd-sub">·</td>;
                        const dikoreksi = kor[t] !== undefined;
                        const auto = autoSales[t];
                        return (
                          <td key={t} className="px-1 py-1">
                            <input
                              key={`${a}-${t}-${kor[t] ?? "auto"}-${auto ?? ""}`}
                              type="number"
                              inputMode="numeric"
                              defaultValue={dikoreksi ? kontesTotalKoreksi(kor[t]) : (auto ?? "")}
                              placeholder="–"
                              title={dikoreksi ? `Dikoreksi (otomatis: ${auto ?? "kosong"}). Kosongkan untuk kembali ke angka otomatis.` : "Otomatis dari BD & Realisasi. Ketik untuk mengoreksi."}
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v === "" && !dikoreksi) return;
                                if (!dikoreksi && auto !== undefined && Number(v) === Number(auto)) return;
                                if (dikoreksi && v !== "" && typeof kor[t] === "number" && Number(v) === Number(kor[t])) return;
                                setKoreksiCell(a, t, v);
                              }}
                              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                              className={`w-16 px-1 py-0.5 text-xs font-semibold text-center rounded border bg-white dark:bg-neutral-800 bd-num outline-none focus:ring-1 focus:ring-red-500 ${dikoreksi ? "border-amber-500" : "border-neutral-300 dark:border-neutral-700"} ${x.absen ? "bd-bad-text" : "text-neutral-900 dark:text-neutral-100"}`}
                            />
                          </td>
                        );
                      })}
                      <td className="px-2 py-1 bd-num font-semibold">{fmtN(h.totalPenjualan)}</td>
                      <td className="px-2 py-1 bd-num bd-sub">{h.pembagi}</td>
                      <td className={`px-2 py-1 bd-num font-bold ${avgOk ? "bd-ok-text" : "bd-bad-text"}`}>{perluBasic ? "–" : fmtN(Math.floor(h.rata2))}</td>
                      <td className="px-2 py-1 bd-num">{perluBasic ? "–" : fmtN(h.basic)}</td>
                      <td className={`px-2 py-1 bd-num font-semibold ${rule.absen.on && h.absenKali > rule.absen.maks ? "bd-bad-text" : ""}`}>
                        {rule.absen.on ? `${h.absenKali}/${rule.absen.maks}` : "OFF"}
                      </td>
                      <td className="px-2 py-1">
                        {perluBasic ? <span className="bd-chip bd-chip-bad">Isi basic</span>
                          : <span className={`bd-chip ${h.status === "LULUS" ? "bd-chip-ok" : "bd-chip-bad"}`}>{h.status}</span>}
                      </td>
                      <td className="px-2 py-1 bd-num">{h.hariBerjalan || "–"}</td>
                      <td className="px-2 py-1 bd-num">{h.hariBerjalan ? fmtN(Math.floor(h.rata2Berjalan)) : "–"}</td>
                      <td className={`px-2 py-1 bd-num font-semibold ${h.selisihBerjalan >= 0 ? "bd-ok-text" : "bd-bad-text"}`}>{perluBasic || !h.hariBerjalan ? "–" : fmtN(h.selisihBerjalan)}</td>
                      <td className="px-2 py-1 text-[10px] font-bold whitespace-nowrap">{perluBasic ? "–" : h.statusBerjalan}</td>
                    </tr>
                  );
                })}
                {baris.length > 0 && (
                  <tr className="font-bold border-t border-[var(--line)]" style={{ background: "var(--bg-inset)" }}>
                    <td className="sticky left-0 z-10 px-2 py-1.5 text-left" style={{ background: "var(--bg-inset)" }}>Total</td>
                    {kolom.map((t) => {
                      let sumT = 0, ada = false;
                      baris.forEach((b) => {
                        const x = b.hasil.hari.find((d) => d.tgl === t && d.kunjungan && d.sales !== null);
                        if (x) { sumT += Number(x.sales || 0); ada = true; }
                      });
                      return <td key={t} className="px-2 py-1.5 bd-num">{ada ? fmtN(sumT) : "·"}</td>;
                    })}
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.totalPenjualan, 0))}</td>
                    <td className="px-2 py-1.5 bd-sub">–</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + Math.floor(b.hasil.rata2), 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.basic, 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{baris.reduce((acc, b) => acc + b.hasil.absenKali, 0)}x</td>
                    <td className="px-2 py-1.5" colSpan={5} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

      {/* 2b. RINCIAN PENJUALAN PER VARIAN (YO/OM/OS/YT) PER KUNJUNGAN */}
      <div className="bd-card overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[var(--line)] text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">
          2b. Rincian per Varian (YO · OM · OS · YT) — ketik di sel untuk koreksi; total harian = jumlah 4 varian
        </div>
        <div className="bd-table-wrap max-h-[60vh]">
          <table className="bd-table">
            <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
              <tr>
                <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                <th className="px-2 py-2 text-left bd-label">Varian</th>
                {kolom.map((t) => <th key={t} className="px-2 py-2 bd-label">{fmtTgl(t)}</th>)}
                <th className="px-2 py-2 bd-label">Akumulasi</th>
                <th className="px-2 py-2 bd-label">Rata2 Akhir</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(({ y, a, hasil: h, kor, korPb, korBotol, varian }) => {
                const per = new Map(h.hari.map((x) => [x.tgl, x]));
                const adaKoreksi = Object.keys(kor).length + Object.keys(korPb).length + Object.keys(korBotol).length > 0;
                return (
                  <React.Fragment key={a}>
                    {(["yo", "om", "os", "yt"] as const).map((v, vi) => {
                      let akum = 0;
                      return (
                        <tr key={v}>
                          {vi === 0 && (
                            <td rowSpan={4} className="sticky left-0 z-10 px-2 py-1 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                              {y.nama}
                              {adaKoreksi && (
                                <button type="button" onClick={() => resetKoreksiArea(a)} className="block mt-1 text-[10px] font-bold text-amber-700 dark:text-amber-300 underline">
                                  ↺ reset koreksi
                                </button>
                              )}
                            </td>
                          )}
                          <td className="px-2 py-1 text-left text-xs font-bold uppercase">{v}</td>
                          {kolom.map((t) => {
                            const x = per.get(t);
                            if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1 bd-sub">·</td>;
                            const cur = varian[t] || { yo: 0, om: 0, os: 0, yt: 0 };
                            akum += cur[v];
                            const dikoreksi = typeof kor[t] === "object";
                            return (
                              <td key={t} className="px-1 py-1">
                                <input
                                  key={`${a}-${t}-${v}-${cur[v]}-${dikoreksi ? "k" : "a"}`}
                                  type="number"
                                  inputMode="numeric"
                                  defaultValue={cur[v]}
                                  onBlur={(e) => {
                                    const n = Math.max(0, Number(e.target.value) || 0);
                                    if (n === cur[v]) return;
                                    setKoreksiVarian(a, t, { ...cur, [v]: n });
                                  }}
                                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                  className={`w-14 px-1 py-0.5 text-xs font-semibold text-center rounded border bg-white dark:bg-neutral-800 bd-num outline-none focus:ring-1 focus:ring-red-500 text-neutral-900 dark:text-neutral-100 ${dikoreksi ? "border-amber-500" : "border-neutral-300 dark:border-neutral-700"}`}
                                />
                              </td>
                            );
                          })}
                          <td className="px-2 py-1 bd-num font-bold">{fmtN(akum)}</td>
                          <td className="px-2 py-1 bd-num">{h.pembagi > 0 ? fmtN(Math.floor(akum / h.pembagi)) : "–"}</td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. TABEL SAMPAH BOTOL + PB HARIAN SESUAI KUNJUNGAN */}
      <div className="bd-card overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[var(--line)] text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">
          3. Sampah Botol &amp; PB Harian (Sesuai Kunjungan) — ketik di sel untuk koreksi
        </div>
        <div className="bd-table-wrap max-h-[60vh]">
          <table className="bd-table">
            <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
              <tr>
                <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                <th className="px-2 py-2 text-left bd-label">Jenis</th>
                {kolom.map((t) => <th key={t} className="px-2 py-2 bd-label">{fmtTgl(t)}</th>)}
                <th className="px-2 py-2 bd-label">Total</th>
                <th className="px-2 py-2 bd-label">Syarat</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(({ y, a, s, hasil: h, syaratBotol, syaratPb, korPb, korBotol, autoPb, autoBotol }) => {
                const per = new Map(h.hari.map((x) => [x.tgl, x]));
                const okBotol = !syaratBotol || h.totalBotol >= syaratBotol;
                const okPb = !syaratPb || h.totalPb >= syaratPb;
                const isBaru = s.prof === "baruA" || s.prof === "baruB";
                return (
                  <React.Fragment key={a}>
                    <tr>
                      <td rowSpan={2} className="sticky left-0 z-10 px-2 py-1 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                        {y.nama}
                        {isBaru && <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">{PROF_LABEL[s.prof]}</div>}
                      </td>
                        <td className="px-2 py-1 text-left text-xs font-bold text-emerald-700 dark:text-emerald-400">Botol</td>
                        {kolom.map((t) => {
                          const x = per.get(t);
                          if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1 bd-sub">·</td>;
                          return <td key={t} className="px-1 py-1">{inputLain("koreksiBotol", a, t, korBotol, autoBotol)}</td>;
                        })}
                        <td className={`px-2 py-1 bd-num font-bold ${okBotol ? "bd-ok-text" : "bd-bad-text"}`}>{fmtN(h.totalBotol)}</td>
                        <td className="px-2 py-1 bd-num text-xs">{syaratBotol ? `${fmtN(syaratBotol)} ${okBotol ? "✓" : "✗"}` : "–"}</td>
                      </tr>
                      <tr>
                        <td className="px-2 py-1 text-left text-xs font-bold text-blue-700 dark:text-blue-400">PB</td>
                        {kolom.map((t) => {
                          const x = per.get(t);
                          if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1 bd-sub">·</td>;
                          return <td key={t} className="px-1 py-1">{inputLain("koreksiPb", a, t, korPb, autoPb)}</td>;
                        })}
                        <td className={`px-2 py-1 bd-num font-bold ${okPb ? "bd-ok-text" : "bd-bad-text"}`}>{fmtN(h.totalPb)}</td>
                        <td className="px-2 py-1 bd-num text-xs">{syaratPb ? `${fmtN(syaratPb)} ${okPb ? "✓" : "✗"}` : "–"}</td>
                      </tr>
                    </React.Fragment>
                  );
                })}
                {baris.length > 0 && (
                  <>
                    <tr className="font-bold border-t border-[var(--line)]" style={{ background: "var(--bg-inset)" }}>
                      <td rowSpan={2} className="sticky left-0 z-10 px-2 py-1.5 text-left" style={{ background: "var(--bg-inset)" }}>Total</td>
                      <td className="px-2 py-1.5 text-left text-xs">Botol</td>
                      {kolom.map((t) => {
                        let sumB = 0, ada = false;
                        baris.forEach((b) => {
                          const x = b.hasil.hari.find((d) => d.tgl === t && d.kunjungan);
                          if (x) { sumB += x.botol; ada = true; }
                        });
                        return <td key={t} className="px-2 py-1.5 bd-num">{ada ? fmtN(sumB) : "·"}</td>;
                      })}
                      <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.totalBotol, 0))}</td>
                      <td className="px-2 py-1.5" />
                    </tr>
                    <tr className="font-bold" style={{ background: "var(--bg-inset)" }}>
                      <td className="px-2 py-1.5 text-left text-xs">PB</td>
                      {kolom.map((t) => {
                        let sumP = 0, ada = false;
                        baris.forEach((b) => {
                          const x = b.hasil.hari.find((d) => d.tgl === t && d.kunjungan);
                          if (x) { sumP += x.pb; ada = true; }
                        });
                        return <td key={t} className="px-2 py-1.5 bd-num">{ada ? fmtN(sumP) : "·"}</td>;
                      })}
                      <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.totalPb, 0))}</td>
                      <td className="px-2 py-1.5" />
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>

      {/* 4. TABEL POIN HARIAN + BONUS TERPISAH + GRAND TOTAL POIN */}
      <div className="bd-card overflow-hidden">
        <div className="px-3 py-1.5 border-b border-[var(--line)] text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">
          4. Poin Harian, Poin Bonus &amp; Grand Total Poin
        </div>
        <div className="bd-table-wrap max-h-[60vh]">
          <table className="bd-table">
            <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
              <tr>
                <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                {kolom.map((t) => <th key={t} className="px-2 py-2 bd-label">{fmtTgl(t)}</th>)}
                <th className="px-2 py-2 bd-label">Total Poin Harian</th>
                <th className="px-2 py-2 bd-label">Bonus Kenaikan</th>
                <th className="px-2 py-2 bd-label">Bonus Botol</th>
                <th className="px-2 py-2 bd-label">Bonus Lain</th>
                <th className="px-2 py-2 bd-label">Total Bonus</th>
                <th className="px-2 py-2 bd-label">Grand Total Poin</th>
                <th className="px-2 py-2 bd-label">Status</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(({ y, a, s, rule, hasil: h, perluBasic }) => {
                const per = new Map(h.hari.map((x) => [x.tgl, x]));
                const ok = h.status === "LULUS";
                const naikDiff = Math.floor(h.rata2 - (s.prof === "baruA" ? rule.naik.baseBaru : h.basic));
                const extraAktif = s.prof === "baruB"
                  ? rule.extra.filter((_, i) => s.ex?.[String(i)]).map((x) => `${x.l} (+${x.p})`)
                  : [];
                const isBaru = s.prof === "baruA" || s.prof === "baruB";
                return (
                  <tr key={a}>
                    <td className="sticky left-0 z-10 px-2 py-1 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                      {y.nama}
                      {isBaru && <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">{PROF_LABEL[s.prof]}</div>}
                    </td>
                      {kolom.map((t) => {
                        const x = per.get(t);
                        if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1 bd-sub">·</td>;
                        return (
                          <td key={t} className="px-2 py-1 bd-num text-xs">
                            {x.tanpaPoin ? <span className="bd-sub">tanpa</span>
                              : x.poin > 0 ? <span className={x.kali > 1 ? "bd-warn-text font-bold" : "bd-info-text font-semibold"}>{fmtN(x.poin, 1)}{x.kali > 1 ? ` ×${x.kali}` : ""}</span>
                              : <span className="bd-sub">0</span>}
                          </td>
                        );
                      })}
                      <td className="px-2 py-1 bd-num font-semibold">{fmtN(h.poinHarian, 1)}</td>
                      <td className="px-2 py-1 bd-num font-semibold">
                        {fmtN(h.poinKenaikan)}
                        {naikDiff > 0 && <div className="bd-sub">+{fmtN(naikDiff)}</div>}
                      </td>
                      <td className="px-2 py-1 bd-num font-semibold">
                        {fmtN(h.poinBotol)}
                        <div className="bd-sub">{fmtN(h.totalBotol)} btl</div>
                      </td>
                      <td className="px-2 py-1 bd-num font-semibold">
                        {s.prof === "baruB" ? (
                          <>
                            {fmtN(h.poinExtra)}
                            {extraAktif.length > 0 && <div className="bd-sub max-w-[10rem] truncate" title={extraAktif.join(", ")}>{extraAktif.join(", ")}</div>}
                          </>
                        ) : <span className="bd-sub">–</span>}
                      </td>
                      <td className="px-2 py-1 bd-num font-bold">{fmtN(h.totalBonus, 1)}</td>
                      <td className={`px-2 py-1 bd-num font-bold text-sm ${ok ? "bd-ok-text" : ""}`}>
                        {fmtN(h.totalPoin, 1)}
                        {!ok && <div className="bd-sub">diakui 0</div>}
                      </td>
                      <td className="px-2 py-1">
                        {perluBasic ? <span className="bd-chip bd-chip-bad">Isi basic</span>
                          : <span className={`bd-chip ${ok ? "bd-chip-ok" : "bd-chip-bad"}`}>{h.status}</span>}
                      </td>
                    </tr>
                  );
                })}
                {baris.length > 0 && (
                  <tr className="font-bold border-t border-[var(--line)]" style={{ background: "var(--bg-inset)" }}>
                    <td className="sticky left-0 z-10 px-2 py-1.5 text-left" style={{ background: "var(--bg-inset)" }}>Total</td>
                    {kolom.map((t) => {
                      let sumP = 0, ada = false;
                      baris.forEach((b) => {
                        const x = b.hasil.hari.find((d) => d.tgl === t && d.kunjungan);
                        if (x) { sumP += x.poin; ada = true; }
                      });
                      return <td key={t} className="px-2 py-1.5 bd-num">{ada ? fmtN(sumP, 1) : "·"}</td>;
                    })}
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.poinHarian, 0), 1)}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.poinKenaikan, 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.poinBotol, 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.poinExtra, 0))}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.totalBonus, 0), 1)}</td>
                    <td className="px-2 py-1.5 bd-num">{fmtN(baris.reduce((acc, b) => acc + b.hasil.totalPoin, 0), 1)}</td>
                    <td className="px-2 py-1.5" />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

      {baris.length === 0 && (
        <div className="bd-card p-4 text-center bd-sub">Belum ada peserta kontes aktif.</div>
      )}
    </div>
  );
}

export default KontesView;
