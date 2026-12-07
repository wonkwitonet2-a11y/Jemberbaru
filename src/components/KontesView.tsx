import React from "react";
import { safeFetchJson } from "../lib/safeFetch";
import {
  KontesConfig, KontesRule, KontesTku, KontesProfil, KontesYlSetting, KontesHasil, KontesYlData, KontesPoinRow, KontesTier,
  hitungKontes, kontesNormalisasi, kontesYlBawaan, kontesRentang, kontesDow, kontesRuleBawaan,
} from "../lib/kontes";
type KontesYlEntry = { nama: string; area?: string; status?: string };

// ---------------------------------------------------------------------------
// Menu KONTES (admin Joss). Hasil ditarik otomatis dari BD & Realisasi admin,
// PB dan sampah botol dari BK, sesuai periode kontes. Aturan diatur di tombol Pengaturan.
// ---------------------------------------------------------------------------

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
  "min-w-0 text-sm font-semibold py-1.5 px-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 outline-none focus:ring-2 focus:ring-red-500/40";
const btnGhost =
  "px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700";

// ---------- kontrol kecil (di luar komponen utama supaya input tidak kehilangan fokus) ----------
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
      <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} className="w-4 h-4 accent-red-600" />
      {children}
    </label>
  );
}
function Kartu({ judul, sub, children }: { judul: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="bd-card p-4 space-y-3">
      <div>
        <div className="bd-title">{judul}</div>
        {sub && <div className="bd-sub">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

// ---------- tabel baris (poin harian / tier) ----------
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
      <div className="bd-sub">Poin diambil dari baris tertinggi yang batasnya tercapai.</div>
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

// ---------- kalender double poin ----------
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
          const cls = aktif1 ? "bg-red-600 text-white border-red-600" : aktif2 ? "bg-amber-600 text-white border-amber-600"
            : "bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700";
          return (
            <button key={t} onClick={() => ketuk(t)} className={`py-2 rounded-lg border text-xs font-bold bd-num ${cls}`}>
              {+t.slice(8)}<span className="block text-[9px] font-medium opacity-80">{+t.slice(5, 7)}/{t.slice(2, 4)}</span>
            </button>
          );
        })}
      </div>
      <div className="bd-sub">Ketuk tanggal: pengali 1 (merah) → pengali 2 (oranye) → kosong.</div>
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
      // geser indeks isian manual YL yang memakai aturan ini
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div>
          <div className="bd-title">Pengaturan Kontes</div>
          <div className="bd-sub">Semua syarat dan poin bisa diubah tiap kontes. Klik Simpan setelah selesai.</div>
        </div>
        <div className="flex items-center gap-2">
          {pesan && <span className="bd-sub">{pesan}</span>}
          <button className={btnGhost} onClick={tutup}>Kembali ke hasil</button>
          <button className="bd-btn" onClick={simpan} disabled={menyimpan}>{menyimpan ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </div>

      <Kartu judul="Umum">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-full sm:w-80"><Txt v={cfg.judul} on={(s) => update((c) => { c.judul = s; })} /></div>
          <Cek v={cfg.enabled} on={(b) => update((c) => { c.enabled = b; })}>Tampilkan menu Kontes di akun YL (BK)</Cek>
        </div>
      </Kartu>

      <Kartu judul="Peserta (tiap YL)" sub="Kelompok (Center / Dropping Ganjil / Dropping Genap) otomatis ikut Jadwal Kunjungan di menu Target. Pilih manual hanya bila jadwalnya belum diatur atau berpola manual. Basic dipakai YL Lama dan Helper.">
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
                          <span className="bd-sub whitespace-nowrap">{TKU_LABEL[dariJadwal]} <span className="opacity-70">(dari Jadwal Kunjungan)</span></span>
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
                              <div className="bd-label mb-1">Syarat manual (dicentang bila terpenuhi)</div>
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
        <button className={btnGhost} onClick={() => { if (window.confirm(`Kembalikan semua aturan ${TKU_LABEL[tku]} ke aturan awal Lebaran 2027? Perubahan Anda di kelompok ini akan hilang.`)) update((c) => { c.rules[tku] = kontesRuleBawaan(tku); }); }}>Kembalikan aturan awal</button>
      </div>

      <Kartu judul={`Periode & absen · ${TKU_LABEL[tku]}`}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold">Mulai <Tgl v={r.mulai} on={(s) => setR((x) => { x.mulai = s; })} /></label>
          <label className="text-xs font-semibold">Selesai <Tgl v={r.selesai} on={(s) => setR((x) => { x.selesai = s; })} /></label>
          <label className="text-xs font-semibold">Pembagi rata-rata <Num v={Number(r.pembagi) || 0} on={(n) => setR((x) => { x.pembagi = n > 0 ? n : ""; })} /> <span className="bd-sub">(0 = jumlah hari kalender periode: {kontesRentang(r.mulai, r.selesai).length})</span></label>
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
          <div className="bd-label mb-1">Hari yang memakai kolom “Mulai B” di tabel poin</div>
          <div className="flex flex-wrap gap-1">
            {r.hari.map((d) => (
              <button key={d} onClick={() => setR((x) => { x.grpB = toggleHari(x.grpB, d); })}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${r.grpB.includes(d) ? "bg-red-600 text-white border-red-600" : "bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700"}`}>{HARI[d]}</button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Cek v={r.absen.on} on={(b) => setR((x) => { x.absen.on = b; })}>Batasi absen</Cek>
          <label className="text-xs font-semibold">Absen bila di bawah <Num v={r.absen.batas} on={(n) => setR((x) => { x.absen.batas = n; })} /> btl</label>
          <label className="text-xs font-semibold">Maksimal <Num v={r.absen.maks} on={(n) => setR((x) => { x.absen.maks = n; })} /> kali</label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold">Syarat lulus YL Baru (basic) <Num v={r.basicBaru} on={(n) => setR((x) => { x.basicBaru = n; })} /> btl</label>
        </div>
      </Kartu>

      <Kartu judul="Poin harian · YL Lama dan Helper">
        <TabelPoin rows={r.poin.lama} a={grpA} b={grpB} onChange={(rows) => setR((x) => { x.poin.lama = rows; })} />
      </Kartu>
      <Kartu judul="Poin harian · YL Baru A dan B">
        <TabelPoin rows={r.poin.baru} a={grpA} b={grpB} onChange={(rows) => setR((x) => { x.poin.baru = rows; })} />
      </Kartu>

      <Kartu judul="Double poin" sub="Dua pengali. Tiap tanggal bisa memakai pengali 1, pengali 2, atau tidak ada.">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold inline-flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded bg-red-600" /> Pengali 1 <Num v={r.dblX} on={(n) => setR((x) => { x.dblX = n; })} /></label>
          <label className="text-xs font-semibold inline-flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded bg-amber-600" /> Pengali 2 <Num v={r.dblY} on={(n) => setR((x) => { x.dblY = n; })} /></label>
          <button className={btnGhost} onClick={() => setR((x) => { x.dbl = kontesRentang(x.mulai, x.selesai); x.dbl2 = []; })}>Semua pengali 1</button>
          <button className={btnGhost} onClick={() => setR((x) => { x.dbl = []; x.dbl2 = []; })}>Kosongkan</button>
        </div>
        <KalenderDouble r={r} onChange={(dbl, dbl2) => setR((x) => { x.dbl = dbl; x.dbl2 = dbl2; })} />
      </Kartu>

      <Kartu judul="Poin kenaikan rata-rata" sub="Selisih rata-rata kontes terhadap basic (dibulatkan ke bawah).">
        <TabelTier rows={r.naik.t} kepala="Naik dari basic (btl) mulai" onChange={(rows) => setR((x) => { x.naik.t = rows; })} />
        <div className="flex flex-wrap items-center gap-3">
          <span className="bd-label">Berlaku untuk</span>
          <Cek v={r.naik.lama} on={(b) => setR((x) => { x.naik.lama = b; })}>Lama & Helper</Cek>
          <Cek v={r.naik.baruA} on={(b) => setR((x) => { x.naik.baruA = b; })}>Baru A</Cek>
          <Cek v={r.naik.baruB} on={(b) => setR((x) => { x.naik.baruB = b; })}>Baru B</Cek>
          <label className="text-xs font-semibold">Basis hitung Baru A <Num v={r.naik.baseBaru} on={(n) => setR((x) => { x.naik.baseBaru = n; })} /> btl</label>
        </div>
      </Kartu>

      <Kartu judul="Poin bonus sampah botol" sub="Jumlah botol diambil dari BK pada rentang tanggal di bawah.">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold">Dari <Tgl v={r.botol.dari} on={(s) => setR((x) => { x.botol.dari = s; })} /></label>
          <label className="text-xs font-semibold">Sampai <Tgl v={r.botol.sampai} on={(s) => setR((x) => { x.botol.sampai = s; })} /></label>
          <Cek v={r.botol.baruB} on={(b) => setR((x) => { x.botol.baruB = b; })}>Berlaku juga untuk YL Baru B</Cek>
        </div>
        <TabelTier rows={r.botol.t} kepala="Botol terkumpul mulai" onChange={(rows) => setR((x) => { x.botol.t = rows; })} />
      </Kartu>

      <Kartu judul="Syarat lulus" sub="Rata-rata dan absen selalu wajib. Syarat lain bisa dijadikan wajib.">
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
// Tampilan Hasil (admin): semua YL, tanggal ke samping
// ---------------------------------------------------------------------------
interface KontesDataServer {
  ok: boolean;
  hariBuka: Record<string, boolean>;
  yl: Record<string, KontesYlData & { nama: string; area: string }>;
}

export function KontesView({ ylList }: { ylList: KontesYlEntry[] }) {
  const [cfg, setCfg] = React.useState<KontesConfig | null>(null);
  const [data, setData] = React.useState<KontesDataServer | null>(null);
  const [tkuJadwal, setTkuJadwal] = React.useState<Record<string, KontesTku>>({});
  const [memuat, setMemuat] = React.useState(true);
  const [galat, setGalat] = React.useState("");
  const [mode, setMode] = React.useState<"hasil" | "setting">("hasil");
  // Tampilan hasil selalu semua YL: TKU tiap YL sudah mengikuti Jadwal Kunjungan, jadi tidak ada lagi pilihan TKU di sini.
  const [filter] = React.useState<"semua" | KontesTku>("semua");
  const [menyimpan, setMenyimpan] = React.useState(false);
  const [pesan, setPesan] = React.useState("");

  const muat = React.useCallback(async () => {
    setMemuat(true);
    setGalat("");
    const c = await safeFetchJson<{ ok: boolean; config: any; tkuJadwal?: Record<string, KontesTku> }>("/api/getKontesConfig");
    const d = await safeFetchJson<KontesDataServer>("/api/getKontesData");
    if (c?.ok) { setCfg(kontesNormalisasi(c.config)); setTkuJadwal(c.tkuJadwal || {}); } else setGalat("Pengaturan kontes gagal dimuat.");
    if (d?.ok) setData(d); else if (c?.ok) setGalat("Data penjualan kontes gagal dimuat.");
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
      setPesan("Tersimpan.");
      // periode bisa berubah, tarik data lagi
      const d = await safeFetchJson<KontesDataServer>("/api/getKontesData");
      if (d?.ok) setData(d);
      setTimeout(() => setPesan(""), 3000);
    } else setPesan("Gagal menyimpan. Coba lagi.");
    setMenyimpan(false);
  };

  const baris = React.useMemo(() => {
    if (!cfg || !data) return [];
    const kosong: KontesYlData = { sales: {}, pb: {}, botol: {} };
    return ylList
      .filter((y) => String(y.status || "").toLowerCase() !== "resign")
      .map((y) => {
        const a = areaYl(y);
        const s0 = cfg.yl[a] || kontesYlBawaan();
        const s: KontesYlSetting = { ...s0, tku: tkuJadwal[a] || s0.tku };
        const hasil: KontesHasil = hitungKontes(cfg.rules[s.tku], s, data.yl[a] || kosong, data.hariBuka);
        return { y, a, s, hasil, perluBasic: (s.prof === "lama" || s.prof === "helper") && !(Number(s.basic) > 0) };
      })
      .filter((x) => !!x.a && (filter === "semua" || x.s.tku === filter))
      .sort((p, q) => q.hasil.poinDiakui - p.hasil.poinDiakui || q.hasil.totalPoin - p.hasil.totalPoin);
  }, [cfg, data, ylList, filter, tkuJadwal]);

  const kolom = React.useMemo(() => {
    if (!cfg) return [] as string[];
    const rs = (filter === "semua" ? (Object.values(cfg.rules) as KontesRule[]) : [cfg.rules[filter]]);
    const mulai = rs.map((r) => r.mulai).sort()[0];
    const selesai = rs.map((r) => r.selesai).sort().reverse()[0];
    return kontesRentang(mulai, selesai);
  }, [cfg, filter]);

  const [savingSwitch, setSavingSwitch] = React.useState(false);
  const toggleEnabled = async () => {
    if (!cfg || savingSwitch) return;
    const next = { ...cfg, enabled: !cfg.enabled };
    setSavingSwitch(true);
    setPesan("");
    const res = await safeFetchJson<{ ok: boolean; config: any }>("/api/saveKontesConfig", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: next }),
    });
    if (res?.ok) {
      setCfg(kontesNormalisasi(res.config));
    } else {
      setGalat("Gagal mengubah saklar Kontes. Coba lagi.");
    }
    setSavingSwitch(false);
  };

  if (memuat && !cfg) return <div className="bd-card p-8 text-center bd-sub">Memuat kontes...</div>;
  if (!cfg) return <div className="bd-card p-8 text-center bd-bad-text">{galat || "Kontes gagal dimuat."} <button className={btnGhost} onClick={muat}>Coba lagi</button></div>;

  if (mode === "setting") {
    return <Pengaturan cfg={cfg} update={update} ylList={ylList} tkuJadwal={tkuJadwal} simpan={simpan} menyimpan={menyimpan} pesan={pesan} tutup={() => setMode("hasil")} />;
  }

  const lulus = baris.filter((b) => b.hasil.status === "LULUS").length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div>
          <div className="bd-title">{cfg.judul}</div>
          <div className="bd-sub">{baris.length} YL · {lulus} lulus · penjualan dari BD & Realisasi, PB dan botol dari BK</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleEnabled}
            disabled={savingSwitch}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              cfg.enabled
                ? "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700"
                : "bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            } disabled:opacity-50`}
            title="Atur apakah menu Kontes tampil di aplikasi BK milik YL"
          >
            {savingSwitch ? "Menyimpan..." : cfg.enabled ? "Menu di BK: ON" : "Menu di BK: OFF"}
          </button>
          <button className={btnGhost} onClick={muat} disabled={memuat}>{memuat ? "Memuat..." : "Segarkan"}</button>
          <button className="bd-btn" onClick={() => setMode("setting")}>Pengaturan</button>
        </div>
      </div>
      {galat && <div className="bd-card p-3 bd-bad-text text-xs font-semibold">{galat}</div>}
      {baris.some((b) => b.perluBasic) && (
        <div className="bd-card p-3 text-xs font-semibold bd-warn-text">Ada YL Lama/Helper yang basic-nya belum diisi. Isi di Pengaturan, bagian Peserta.</div>
      )}

      <div className="bd-card overflow-hidden">
        <div className="bd-table-wrap max-h-[72vh]">
          <table className="bd-table">
            <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
              <tr>
                <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                {kolom.map((t) => <th key={t} className="px-2 py-2 bd-label">{fmtTgl(t)}</th>)}
                <th className="px-2 py-2 bd-label">Total jual</th>
                <th className="px-2 py-2 bd-label">Rata2</th>
                <th className="px-2 py-2 bd-label">Poin harian</th>
                <th className="px-2 py-2 bd-label">Bonus rata2</th>
                <th className="px-2 py-2 bd-label">Bonus botol</th>
                <th className="px-2 py-2 bd-label">Bonus lain</th>
                <th className="px-2 py-2 bd-label">Total poin</th>
                <th className="px-2 py-2 bd-label">Status</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(({ y, a, hasil: h, perluBasic }) => {
                const per = new Map(h.hari.map((x) => [x.tgl, x]));
                const ok = h.status === "LULUS";
                return (
                  <React.Fragment key={a}>
                    <tr>
                      <td rowSpan={2} className="sticky left-0 z-10 px-2 py-1 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                        {y.nama}
                        <div className="bd-sub">{PROF_LABEL[(cfg.yl[a] || kontesYlBawaan()).prof]}</div>
                      </td>
                      {kolom.map((t) => {
                        const x = per.get(t);
                        if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1 bd-sub">·</td>;
                        return (
                          <td key={t} className={`px-2 py-1 bd-num ${x.absen ? "bd-bad-text font-bold" : "text-neutral-900 dark:text-neutral-100"}`}>
                            {x.sales === null ? "–" : fmtN(x.sales)}
                          </td>
                        );
                      })}
                      <td rowSpan={2} className="px-2 py-1 bd-num font-semibold">{fmtN(h.totalPenjualan)}</td>
                      <td rowSpan={2} className="px-2 py-1 bd-num font-semibold">{perluBasic ? "–" : fmtN(Math.floor(h.rata2))}<div className="bd-sub">basic {fmtN(h.basic)}</div></td>
                      <td rowSpan={2} className="px-2 py-1 bd-num font-semibold">{fmtN(h.poinHarian, 1)}</td>
                      <td rowSpan={2} className="px-2 py-1 bd-num font-semibold">{fmtN(h.poinKenaikan)}</td>
                      <td rowSpan={2} className="px-2 py-1 bd-num font-semibold">{fmtN(h.poinBotol)}<div className="bd-sub">{fmtN(h.totalBotol)} btl</div></td>
                      <td rowSpan={2} className="px-2 py-1 bd-num font-semibold">{fmtN(h.poinExtra)}<div className="bd-sub">PB {fmtN(h.totalPb)}</div></td>
                      <td rowSpan={2} className="px-2 py-1 bd-num font-bold">{fmtN(h.totalPoin, 1)}</td>
                      <td rowSpan={2} className="px-2 py-1">
                        {perluBasic ? <span className="bd-chip bd-chip-bad">Isi basic</span>
                          : <span className={`bd-chip ${ok ? "bd-chip-ok" : "bd-chip-bad"}`}>{h.status}</span>}
                      </td>
                    </tr>
                    <tr>
                      {kolom.map((t) => {
                        const x = per.get(t);
                        if (!x || !x.kunjungan) return <td key={t} className="px-2 py-1" />;
                        return (
                          <td key={t} className="px-2 py-1 bd-num text-[11px]">
                            {x.tanpaPoin ? <span className="bd-sub">tanpa</span>
                              : x.poin > 0 ? <span className={x.kali > 1 ? "bd-warn-text font-bold" : "bd-info-text font-semibold"}>{fmtN(x.poin, 1)}{x.kali > 1 ? ` ×${x.kali}` : ""}</span>
                              : <span className="bd-sub">0</span>}
                          </td>
                        );
                      })}
                    </tr>
                  </React.Fragment>
                );
              })}
              {baris.length === 0 && (
                <tr><td colSpan={kolom.length + 9} className="p-6 bd-sub">Belum ada YL yang cocok dengan filter ini.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="bd-sub">Baris atas = penjualan hari itu (merah = absen). Baris bawah = poin harian, sudah dikali pengali double (×). Total poin baru diakui bila status LULUS.</div>
    </div>
  );
}

export default KontesView;
