import React from "react";
import { safeFetchJson } from "../lib/safeFetch";
import type { KontesTku } from "../lib/kontes";
import type { KonvensiArsipBulan, KonvensiConfig, KonvensiHasil, KonvensiStatus } from "../lib/konvensi";
import { hitungKonvensi, konvensiNormalisasi, konvensiBawaan } from "../lib/konvensi";

const TKU_LABEL: Record<KontesTku, string> = { center: "TKU Center", ganjil: "Dropping Ganjil", genap: "Dropping Genap" };
const BLN_PENDEK = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const fN = (n: number) => Math.round(n).toLocaleString("id-ID");
const fieldCls = "min-w-0 text-xs font-semibold py-1 px-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 outline-none focus:ring-2 focus:ring-red-500/40";
const btnGhost = "px-2 py-1 rounded-lg text-[11px] font-semibold border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700";

interface Server {
  ok: boolean; config: any; tahun: number; hariIni: string;
  tkuJadwal: Record<string, KontesTku>; tkuManual: Record<string, KontesTku>;
  hari: Record<KontesTku, number[]>; hariBuka: Record<string, boolean>;
  bulanAdaBotol?: Record<number, boolean>;
  syaratArsip?: Record<string, number>;
  yl: Record<string, {
    nama: string;
    area: string;
    sales: Record<string, number>;
    botol: Record<string, number>;
    arsipBulan?: Record<string, KonvensiArsipBulan>;
  }>;
}

const STATUS_UI: Record<KonvensiStatus, { teks: string; cls: string; urut: number }> = {
  GUGUR: { teks: "GUGUR", cls: "bd-chip bd-chip-bad", urut: 0 },
  "TIDAK LULUS": { teks: "TIDAK LULUS", cls: "bd-chip bd-chip-bad", urut: 0 },
  BELUM: { teks: "BELUM LULUS", cls: "bd-chip", urut: 1 },
  SEMENTARA: { teks: "LULUS SEMENTARA", cls: "bd-chip bd-chip-ok", urut: 2 },
  LULUS: { teks: "LULUS", cls: "bd-chip bd-chip-ok", urut: 2 },
};
const Chip = ({ s }: { s: KonvensiStatus }) => (
  <span className={STATUS_UI[s].cls} style={s === "BELUM" ? { background: "var(--warn-soft)", color: "var(--warn-text)" } : undefined}>
    {STATUS_UI[s].teks}
  </span>
);

function Num({ v, on, w = "w-24" }: { v: number; on: (n: number) => void; w?: string }) {
  const [t, setT] = React.useState(String(v));
  React.useEffect(() => { if (Number(t) !== v) setT(String(v)); }, [v]);
  return <input type="number" inputMode="decimal" step="any" value={t} className={`${fieldCls} ${w} text-center bd-num`} onChange={(e) => { setT(e.target.value); const n = Number(e.target.value); if (e.target.value !== "" && !isNaN(n)) on(n); }} />;
}
function Cek({ v, on, children }: { v: boolean; on: (b: boolean) => void; children?: React.ReactNode }) {
  return <label className="inline-flex items-center gap-1.5 text-sm font-semibold cursor-pointer"><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} className="w-4 h-4 accent-red-600" />{children}</label>;
}
function Baris({ l, children }: { l: string; children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-[var(--line)]"><span className="text-xs sm:text-sm font-semibold">{l}</span><div className="flex flex-wrap items-center gap-1.5">{children}</div></div>;
}

export function KonvensiView() {
  const [srv, setSrv] = React.useState<Server | null>(null);
  const [cfg, setCfg] = React.useState<KonvensiConfig>(konvensiBawaan());
  const [draft, setDraft] = React.useState<KonvensiConfig | null>(null);
  const [tahun, setTahun] = React.useState<number | null>(null);
  const [memuat, setMemuat] = React.useState(true);
  const [galat, setGalat] = React.useState("");
  const [filter, setFilter] = React.useState<"semua" | "lulus" | "belum" | "gugur">("semua");
  const [menyimpan, setMenyimpan] = React.useState(false);
  const [savingBotol, setSavingBotol] = React.useState(false);
  const [pesan, setPesan] = React.useState("");

  const muat = React.useCallback(async (th?: number | null, segar = false) => {
    setMemuat(true); setGalat("");
    const q = [th ? `tahun=${th}` : "", segar ? "segar=1" : ""].filter(Boolean).join("&");
    const r = await safeFetchJson<Server>("/api/getKonvensi" + (q ? "?" + q : ""));
    if (r?.ok) { setSrv(r); setCfg(konvensiNormalisasi(r.config)); setTahun(r.tahun); } else setGalat("Data konvensi gagal dimuat.");
    setMemuat(false);
  }, []);
  React.useEffect(() => { muat(); }, [muat]);

  const semuaBaris = React.useMemo(() => {
    if (!srv) return [] as Array<{ a: string; nama: string; tku: KontesTku; h: KonvensiHasil }>;
    const c = { ...cfg, tahun: tahun || cfg.tahun };
    return Object.keys(srv.yl).map((a) => {
      const y = srv.yl[a];
      const tku = (srv.tkuJadwal[a] || srv.tkuManual[a] || "center") as KontesTku;
      const h = hitungKonvensi(
        c,
        { sales: y.sales, botol: y.botol, arsipBulan: y.arsipBulan || {}, bulanAdaBotol: srv.bulanAdaBotol },
        tku,
        srv.hari[tku] || [],
        srv.hariBuka,
        srv.hariIni,
        c.yl[a]?.syarat ?? null
      );
      return { a, nama: y.nama, tku, h };
    }).sort((p, q) => STATUS_UI[p.h.status].urut - STATUS_UI[q.h.status].urut || p.nama.localeCompare(q.nama));
  }, [srv, cfg, tahun]);

  const baris = React.useMemo(
    () => semuaBaris.filter((b) => cfg.ylAktif.includes(b.a)),
    [semuaBaris, cfg.ylAktif]
  );

  const hit = {
    lulus: baris.filter((b) => b.h.status === "SEMENTARA" || b.h.status === "LULUS").length,
    belum: baris.filter((b) => b.h.status === "BELUM").length,
    gugur: baris.filter((b) => b.h.status === "GUGUR" || b.h.status === "TIDAK LULUS").length,
  };
  const tampil = baris.filter((b) =>
    filter === "semua" ||
    (filter === "lulus" ? b.h.status === "SEMENTARA" || b.h.status === "LULUS"
      : filter === "belum" ? b.h.status === "BELUM"
      : b.h.status === "GUGUR" || b.h.status === "TIDAK LULUS")
  );

  const bulanList = React.useMemo(() => {
    const out: number[] = [];
    for (let m = cfg.bulanMulai; m <= cfg.bulanSelesai; m++) out.push(m);
    return out;
  }, [cfg.bulanMulai, cfg.bulanSelesai]);

  const simpan = async () => {
    if (!draft) return;
    setMenyimpan(true); setPesan("");
    const r = await safeFetchJson<{ ok: boolean; config: any }>("/api/saveKonvensiConfig", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: draft }) });
    setMenyimpan(false);
    if (r?.ok) { setCfg(konvensiNormalisasi(r.config)); setDraft(null); muat(draft.tahun); } else setPesan("Gagal menyimpan.");
  };

  const toggleBotol = async () => {
    if (savingBotol) return;
    const aktifSaatIni = cfg.botol.bulan.on || cfg.botol.tahun.on;
    const nextOn = !aktifSaatIni;
    const nextCfg: KonvensiConfig = {
      ...cfg,
      botol: {
        ...cfg.botol,
        bulan: { ...cfg.botol.bulan, on: nextOn },
        tahun: { ...cfg.botol.tahun, on: nextOn },
      },
    };
    setSavingBotol(true);
    const r = await safeFetchJson<{ ok: boolean; config: any }>("/api/saveKonvensiConfig", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: nextCfg }),
    });
    if (r?.ok) setCfg(konvensiNormalisasi(r.config));
    else setGalat("Gagal mengubah saklar sampah botol.");
    setSavingBotol(false);
  };

  if (memuat && !srv) return <div className="bd-card p-8 text-center bd-sub">Memuat konvensi...</div>;
  if (!srv) return <div className="bd-card p-8 text-center bd-bad-text">{galat || "Konvensi gagal dimuat."} <button className={btnGhost} onClick={() => muat()}>Coba lagi</button></div>;

  // ------------------------------------------------ Pengaturan
  if (draft) {
    const d = draft;
    const up = (fn: (c: KonvensiConfig) => void) => setDraft((p) => { if (!p) return p; const n: KonvensiConfig = JSON.parse(JSON.stringify(p)); fn(n); return n; });
    const draftTerpilih = semuaBaris.filter((b) => d.ylAktif.includes(b.a));
    const listSyaratYl = draftTerpilih.length > 0 ? draftTerpilih : semuaBaris;
    const botolAnyOn = d.botol.bulan.on || d.botol.tahun.on;
    const syaratArsip = srv.syaratArsip || {};
    const adaSyaratArsip = listSyaratYl.some((b) => Number(syaratArsip[b.a]) > 0);
    return (
      <div className="space-y-2.5">
        <div className="bd-card px-3 py-2 flex items-center justify-between gap-2">
          <div className="text-sm font-extrabold text-neutral-900 dark:text-neutral-100">Pengaturan Konvensi</div>
          <button className={btnGhost} onClick={() => setDraft(null)}>Batal</button>
        </div>
        <div className="bd-card p-3">
          <div className="bd-label mb-1">Peserta Konvensi</div>
          <Baris l="Menu di BK"><Cek v={d.aktif} on={(b) => up((c) => { c.aktif = b; })}>{d.aktif ? "ON" : "OFF"}</Cek></Baris>
          <div className="flex flex-wrap items-center gap-1.5 py-1.5">
            <button type="button" className={btnGhost} onClick={() => up((c) => { c.ylAktif = semuaBaris.map((b) => b.a); })}>Pilih semua</button>
            <button type="button" className={btnGhost} onClick={() => up((c) => { c.ylAktif = []; })}>Kosongkan</button>
            <span className="bd-sub">{d.ylAktif.length}/{semuaBaris.length} YL</span>
          </div>
          <div>
            {semuaBaris.map((b) => (
              <Baris key={b.a} l={b.nama}>
                <Cek v={d.ylAktif.includes(b.a)} on={(on) => up((c) => { const s2 = new Set(c.ylAktif); if (on) s2.add(b.a); else s2.delete(b.a); c.ylAktif = Array.from(s2); })}>Ikut</Cek>
              </Baris>
            ))}
          </div>
        </div>
        <div className="bd-card p-3">
          <div className="bd-label mb-1">Periode penilaian</div>
          <Baris l="Tahun"><Num v={d.tahun} on={(n) => up((c) => { c.tahun = Math.round(n); })} /></Baris>
          <Baris l="Bulan mulai (1-12)"><Num v={d.bulanMulai} on={(n) => up((c) => { c.bulanMulai = Math.min(12, Math.max(1, Math.round(n))); })} /></Baris>
          <Baris l="Bulan selesai (1-12)"><Num v={d.bulanSelesai} on={(n) => up((c) => { c.bulanSelesai = Math.min(12, Math.max(1, Math.round(n))); })} /></Baris>
          <Baris l="Pembagi setahun (0 = hari kalender)"><Num v={d.pembagiTahun} on={(n) => up((c) => { c.pembagiTahun = n; })} /></Baris>
        </div>
        <div className="bd-card p-3">
          <div className="bd-label mb-1">Syarat penjualan</div>
          <Baris l="Rata2 minimal tiap bulan"><Cek v={d.rataBulan.on} on={(b) => up((c) => { c.rataBulan.on = b; })}>ON</Cek><Num v={d.rataBulan.min} on={(n) => up((c) => { c.rataBulan.min = n; })} /></Baris>
          <Baris l="Syarat rata2 setahun (umum)"><Num v={d.syaratDefault} on={(n) => up((c) => { c.syaratDefault = n; })} /></Baris>
        </div>
        <div className="bd-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="bd-label">Sampah botol</div>
            <button
              type="button"
              className={btnGhost}
              onClick={() => up((c) => {
                const next = !botolAnyOn;
                c.botol.bulan.on = next;
                c.botol.tahun.on = next;
              })}
            >
              {botolAnyOn ? "Matikan" : "Aktifkan"}
            </button>
          </div>
          <Baris l="Minimal per bulan"><Cek v={d.botol.bulan.on} on={(b) => up((c) => { c.botol.bulan.on = b; })}>ON</Cek><Num v={d.botol.bulan.min} on={(n) => up((c) => { c.botol.bulan.min = n; })} /></Baris>
          <Baris l="Rata2 per bulan setahun minimal"><Cek v={d.botol.tahun.on} on={(b) => up((c) => { c.botol.tahun.on = b; })}>ON</Cek><Num v={d.botol.tahun.min} on={(n) => up((c) => { c.botol.tahun.min = n; })} /></Baris>
          <Baris l="Berlaku mulai bulan ke (1-12)">
            <Num w="w-20" v={d.botol.mulaiBulan} on={(n) => up((c) => { c.botol.mulaiBulan = Math.min(12, Math.max(1, Math.round(n))); })} />
          </Baris>
          <Baris l="Kecualikan bulan tanpa data botol">
            <Cek v={d.botol.kecualiTanpaData} on={(b) => up((c) => { c.botol.kecualiTanpaData = b; })}>{d.botol.kecualiTanpaData ? "Ya" : "Tidak"}</Cek>
          </Baris>
        </div>
        <div className="bd-card p-3">
          <div className="bd-label mb-1">Syarat absen</div>
          <Baris l="Hitung absen"><Cek v={d.absen.on} on={(b) => up((c) => { c.absen.on = b; })}>ON</Cek></Baris>
          {(["center", "ganjil", "genap"] as KontesTku[]).map((k) => (
            <Baris key={k} l={TKU_LABEL[k]}>
              <span className="bd-sub">&lt;</span><Num w="w-20" v={d.absen[k].batas} on={(n) => up((c) => { c.absen[k].batas = n; })} />
              <span className="bd-sub">maks</span><Num w="w-16" v={d.absen[k].maks} on={(n) => up((c) => { c.absen[k].maks = n; })} />
            </Baris>
          ))}
        </div>
        <div className="bd-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="bd-label">Syarat rata2 per YL</div>
            {adaSyaratArsip && (
              <button
                type="button"
                className={btnGhost}
                onClick={() => up((c) => {
                  listSyaratYl.forEach((b) => {
                    const s = Number(syaratArsip[b.a]);
                    if (s > 0) c.yl[b.a] = { syarat: s };
                  });
                })}
              >
                Ambil dari arsip
              </button>
            )}
          </div>
          {listSyaratYl.map((b) => {
            const sArsip = Number(syaratArsip[b.a]) || 0;
            return (
              <Baris key={b.a} l={b.nama}>
                {sArsip > 0 && <span className="bd-sub">Arsip: {fN(sArsip)}</span>}
                <input type="number" inputMode="decimal" placeholder={String(d.syaratDefault)} value={d.yl[b.a]?.syarat ?? ""} className={`${fieldCls} w-24 text-center bd-num`}
                  onChange={(e) => up((c) => { if (e.target.value === "") delete c.yl[b.a]; else c.yl[b.a] = { syarat: Number(e.target.value) }; })} />
              </Baris>
            );
          })}
        </div>
        {pesan && <div className="bd-card p-2.5 bd-bad-text text-xs font-semibold">{pesan}</div>}
        <div className="flex gap-2">
          <button className={`${btnGhost} flex-1 py-1.5 text-xs`} onClick={() => setDraft(null)}>Batal</button>
          <button className="bd-btn flex-1 !min-h-0 !py-1.5 !text-xs" onClick={simpan} disabled={menyimpan}>{menyimpan ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------ Hasil (Tabel Bulanan)
  const th = tahun || cfg.tahun;
  const openPengaturan = () => { setPesan(""); setDraft(JSON.parse(JSON.stringify({ ...cfg, tahun: th }))); };
  const botolOn = cfg.botol.bulan.on || cfg.botol.tahun.on;

  return (
    <div className="space-y-2">
      <div className="bd-card px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm sm:text-base font-extrabold text-neutral-900 dark:text-neutral-100 leading-tight">{cfg.judul} {th}</div>
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{baris.length} YL · bln {cfg.bulanMulai}–{cfg.bulanSelesai} · BK {cfg.aktif ? "ON" : "OFF"}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={toggleBotol}
            disabled={savingBotol}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
              botolOn
                ? "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700"
                : "bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            } disabled:opacity-50`}
          >
            {savingBotol ? "Menyimpan..." : botolOn ? "Botol: ON" : "Botol: OFF"}
          </button>
          <button className={btnGhost} onClick={() => muat(th - 1)} aria-label="Tahun sebelumnya">‹</button>
          <b className="bd-num text-xs">{th}</b>
          <button className={btnGhost} onClick={() => muat(th + 1)} aria-label="Tahun berikutnya">›</button>
          <button className={btnGhost} onClick={() => muat(th, true)} disabled={memuat}>{memuat ? "..." : "Segarkan"}</button>
          <button className="bd-btn !min-h-0 !py-1 !px-2.5 !text-[11px]" onClick={openPengaturan}>Pengaturan</button>
        </div>
      </div>
      {galat && <div className="bd-card p-2.5 bd-bad-text text-xs font-semibold">{galat}</div>}

      <div className="bd-seg">
        <button data-active={filter === "semua"} onClick={() => setFilter("semua")}>Semua {baris.length}</button>
        <button data-active={filter === "lulus"} onClick={() => setFilter("lulus")}>Lulus {hit.lulus}</button>
        <button data-active={filter === "belum"} onClick={() => setFilter("belum")}>Belum {hit.belum}</button>
        <button data-active={filter === "gugur"} onClick={() => setFilter("gugur")}>Gugur {hit.gugur}</button>
      </div>

      {baris.length === 0 ? (
        <div className="bd-card p-6 text-center space-y-2">
          <div className="text-sm font-semibold">Belum ada YL dipilih.</div>
          <div><button type="button" className="bd-btn mt-1" onClick={openPengaturan}>Buka Pengaturan</button></div>
        </div>
      ) : tampil.length === 0 ? (
        <div className="bd-card p-6 text-center bd-sub">Tidak ada YL di filter ini.</div>
      ) : (
        <>
          {/* 1. TABEL RATA-RATA PENJUALAN BULANAN */}
          <div className="bd-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--line)]">
              <div className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">Rata-Rata Penjualan Bulanan</div>
              {cfg.rataBulan.on && <span className="bd-sub">Min bln {fN(cfg.rataBulan.min)}</span>}
            </div>
            <div className="bd-table-wrap max-h-[65vh]">
              <table className="bd-table">
                <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
                  <tr>
                    <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                    {bulanList.map((m) => (
                      <th key={m} className="px-2 py-2 bd-label">{BLN_PENDEK[m - 1]}</th>
                    ))}
                    <th className="px-2 py-2 bd-label">Akm</th>
                    <th className="px-2 py-2 bd-label">Rata2</th>
                    <th className="px-2 py-2 bd-label">Syarat</th>
                    <th className="px-2 py-2 bd-label">Selisih</th>
                    <th className="px-2 py-2 bd-label">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {tampil.map(({ a, nama, h }) => {
                    const byBln = new Map(h.bulan.map((b) => [b.bulan, b]));
                    const rata = h.sisaHari === 0 ? h.rataFinal : h.rataSementara;
                    const selisih = rata - h.syarat;
                    const okRata = rata >= h.syarat;
                    return (
                      <tr key={a}>
                        <td className="sticky left-0 z-10 px-2 py-1.5 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                          {nama}
                        </td>
                        {bulanList.map((m) => {
                          const b = byBln.get(m);
                          if (!b || !b.mulai) return <td key={m} className="px-2 py-1.5 bd-td-zero">–</td>;
                          return (
                            <td key={m} className="px-2 py-1.5 bd-num">
                              <div className={`font-semibold ${b.gagalRata ? "bd-bad-text font-bold" : b.rata < h.syarat ? "bd-warn-text" : "text-neutral-900 dark:text-neutral-100"}`}>
                                {fN(b.rata)}
                              </div>
                              <div className={`text-[10px] ${b.rataKum < h.syarat ? "bd-bad-text" : "bd-sub"}`}>s/d {fN(b.rataKum)}</div>
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5 bd-num font-semibold">{fN(h.akm)}</td>
                        <td className={`px-2 py-1.5 bd-num font-bold ${okRata ? "bd-ok-text" : "bd-bad-text"}`}>
                          {fN(rata)}
                          <div className="bd-sub">{h.sisaHari === 0 ? `÷${h.pembagi}` : `${h.hariBerjalan} hr`}</div>
                        </td>
                        <td className="px-2 py-1.5 bd-num font-semibold">{fN(h.syarat)}</td>
                        <td className={`px-2 py-1.5 bd-num font-semibold ${selisih >= 0 ? "bd-ok-text" : "bd-bad-text"}`}>
                          {selisih >= 0 ? `+${fN(selisih)}` : fN(selisih)}
                        </td>
                        <td className="px-2 py-1.5">
                          <Chip s={h.status} />
                          {h.gugur.length > 0 && (
                            <div className="text-[10px] bd-bad-text mt-0.5 max-w-[11rem] truncate" title={h.gugur.join(" | ")}>{h.gugur[0]}</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. TABEL SAMPAH BOTOL BULANAN (SESUAI SAKLAR ADMIN) */}
          {botolOn && (
            <div className="bd-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--line)]">
                <div className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">Sampah Botol Bulanan</div>
                <span className="bd-sub">
                  {cfg.botol.bulan.on ? `Min bln ${fN(cfg.botol.bulan.min)}` : ""}
                  {cfg.botol.bulan.on && cfg.botol.tahun.on ? " · " : ""}
                  {cfg.botol.tahun.on ? `Rata2/bln ${fN(cfg.botol.tahun.min)}` : ""}
                </span>
              </div>
              <div className="bd-table-wrap max-h-[55vh]">
                <table className="bd-table">
                  <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
                    <tr>
                      <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                      {bulanList.map((m) => (
                        <th key={m} className="px-2 py-2 bd-label">{BLN_PENDEK[m - 1]}</th>
                      ))}
                      <th className="px-2 py-2 bd-label">Total</th>
                      <th className="px-2 py-2 bd-label">Rata2/Bln</th>
                      <th className="px-2 py-2 bd-label">Syarat/Bln</th>
                      <th className="px-2 py-2 bd-label">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tampil.map(({ a, nama, h }) => {
                      const byBln = new Map(h.bulan.map((b) => [b.bulan, b]));
                      const botolOk = h.bulanBotol === 0 || !cfg.botol.tahun.on || h.botolRata >= cfg.botol.tahun.min;
                      const adaGagalBln = h.bulan.some((b) => b.gagalBotol);
                      return (
                        <tr key={a}>
                          <td className="sticky left-0 z-10 px-2 py-1.5 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                            {nama}
                          </td>
                          {bulanList.map((m) => {
                            const b = byBln.get(m);
                            if (!b || !b.mulai) return <td key={m} className="px-2 py-1.5 bd-td-zero">–</td>;
                            if (b.botolDikecualikan) {
                              return <td key={m} className="px-2 py-1.5 bd-num bd-sub">{b.botol > 0 ? `${fN(b.botol)}*` : "kecuali"}</td>;
                            }
                            return (
                              <td key={m} className={`px-2 py-1.5 bd-num font-semibold ${b.gagalBotol ? "bd-bad-text font-bold" : "text-neutral-900 dark:text-neutral-100"}`}>
                                {fN(b.botol)}
                              </td>
                            );
                          })}
                          <td className="px-2 py-1.5 bd-num font-semibold">{fN(h.botolTotal)}</td>
                          <td className={`px-2 py-1.5 bd-num font-bold ${h.bulanBotol === 0 ? "bd-sub" : botolOk ? "bd-ok-text" : "bd-bad-text"}`}>
                            {h.bulanBotol === 0 ? "–" : fN(h.botolRata)}
                          </td>
                          <td className="px-2 py-1.5 bd-num">{cfg.botol.tahun.on ? fN(cfg.botol.tahun.min) : "–"}</td>
                          <td className="px-2 py-1.5">
                            {adaGagalBln ? <span className="bd-chip bd-chip-bad">GUGUR</span>
                              : h.bulanBotol === 0 ? <span className="bd-sub">kecuali</span>
                              : botolOk ? <span className="bd-chip bd-chip-ok">OK</span>
                              : <span className="bd-chip" style={{ background: "var(--warn-soft)", color: "var(--warn-text)" }}>KURANG</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. TABEL ABSENSI BULANAN (SESUAI SAKLAR ADMIN) */}
          {cfg.absen.on && (
            <div className="bd-card overflow-hidden">
              <div className="px-3 py-1.5 border-b border-[var(--line)] text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">
                Absensi Bulanan
              </div>
              <div className="bd-table-wrap max-h-[55vh]">
                <table className="bd-table">
                  <thead className="sticky top-0 z-20" style={{ background: "var(--bg-card)" }}>
                    <tr>
                      <th className="sticky left-0 z-30 px-2 py-2 text-left bd-label" style={{ background: "var(--bg-card)" }}>YL</th>
                      {bulanList.map((m) => (
                        <th key={m} className="px-2 py-2 bd-label">{BLN_PENDEK[m - 1]}</th>
                      ))}
                      <th className="px-2 py-2 bd-label">Total / Maks</th>
                      <th className="px-2 py-2 bd-label">Sisa</th>
                      <th className="px-2 py-2 bd-label">Butuh/Hr</th>
                      <th className="px-2 py-2 bd-label">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tampil.map(({ a, nama, h }) => {
                      const byBln = new Map(h.bulan.map((b) => [b.bulan, b]));
                      const absOk = h.absenTotal <= h.absenCfg.maks;
                      return (
                        <tr key={a}>
                          <td className="sticky left-0 z-10 px-2 py-1.5 text-left font-semibold whitespace-nowrap text-neutral-900 dark:text-neutral-100" style={{ background: "var(--bg-card)" }}>
                            {nama}
                            <div className="bd-sub">&lt;{fN(h.absenCfg.batas)}</div>
                          </td>
                          {bulanList.map((m) => {
                            const b = byBln.get(m);
                            if (!b || !b.mulai) return <td key={m} className="px-2 py-1.5 bd-td-zero">–</td>;
                            return <td key={m} className={`px-2 py-1.5 bd-num ${b.absen > 0 ? "bd-bad-text font-bold" : "bd-td-zero"}`}>{b.absen}x</td>;
                          })}
                          <td className={`px-2 py-1.5 bd-num font-bold ${absOk ? "" : "bd-bad-text"}`}>{h.absenTotal}x / {h.absenCfg.maks}x</td>
                          <td className="px-2 py-1.5 bd-num">{h.sisaAbsen}x</td>
                          <td className="px-2 py-1.5 bd-num">{h.butuhPerHari != null && h.butuhTotal > 0 ? fN(h.butuhPerHari) : "–"}</td>
                          <td className="px-2 py-1.5"><Chip s={h.status} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default KonvensiView;
