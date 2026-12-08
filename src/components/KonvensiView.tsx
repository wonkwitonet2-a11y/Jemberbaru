import React from "react";
import { safeFetchJson } from "../lib/safeFetch";
import type { KontesTku } from "../lib/kontes";
import type { KonvensiArsipBulan, KonvensiConfig, KonvensiHasil, KonvensiStatus } from "../lib/konvensi";
import { hitungKonvensi, konvensiNormalisasi, konvensiBawaan } from "../lib/konvensi";

// ---------------------------------------------------------------------------
// Menu KONVENSI (admin Joss). Syarat bisa diatur manual (tombol Pengaturan) dan berubah tiap tahun.
// Penjualan dari BD, Realisasi & Arsip Bulanan, botol dari BK. Hitungan di src/lib/konvensi.ts.
// ---------------------------------------------------------------------------

const TKU_LABEL: Record<KontesTku, string> = { center: "TKU Center", ganjil: "Dropping Ganjil", genap: "Dropping Genap" };
const fN = (n: number) => Math.round(n).toLocaleString("id-ID");
const fieldCls = "min-w-0 text-sm font-semibold py-1.5 px-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 outline-none focus:ring-2 focus:ring-red-500/40";
const btnGhost = "px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200";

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
const Chip = ({ s }: { s: KonvensiStatus }) => <span className={STATUS_UI[s].cls} style={s === "BELUM" ? { background: "var(--warn-soft)", color: "var(--warn-text)" } : undefined}>{STATUS_UI[s].teks}</span>;

function Num({ v, on, w = "w-24" }: { v: number; on: (n: number) => void; w?: string }) {
  const [t, setT] = React.useState(String(v));
  React.useEffect(() => { if (Number(t) !== v) setT(String(v)); }, [v]);
  return <input type="number" inputMode="decimal" step="any" value={t} className={`${fieldCls} ${w} text-center bd-num`} onChange={(e) => { setT(e.target.value); const n = Number(e.target.value); if (e.target.value !== "" && !isNaN(n)) on(n); }} />;
}
function Cek({ v, on, children }: { v: boolean; on: (b: boolean) => void; children?: React.ReactNode }) {
  return <label className="inline-flex items-center gap-1.5 text-sm font-semibold cursor-pointer"><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} className="w-4 h-4 accent-red-600" />{children}</label>;
}
function Baris({ l, children }: { l: string; children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-[var(--line)]"><span className="text-sm font-semibold">{l}</span><div className="flex flex-wrap items-center gap-2">{children}</div></div>;
}
function Bar({ nilai, syarat, ok }: { nilai: number; syarat: number; ok: boolean }) {
  const p = syarat > 0 ? Math.min(100, (nilai / syarat) * 100) : 0;
  return <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--bg-inset)" }}><div className="h-full rounded-full" style={{ width: `${p}%`, background: ok ? "var(--ok)" : "var(--warn)" }} /></div>;
}

export function KonvensiView() {
  const [srv, setSrv] = React.useState<Server | null>(null);
  const [cfg, setCfg] = React.useState<KonvensiConfig>(konvensiBawaan());
  const [draft, setDraft] = React.useState<KonvensiConfig | null>(null);
  const [tahun, setTahun] = React.useState<number | null>(null);
  const [memuat, setMemuat] = React.useState(true);
  const [galat, setGalat] = React.useState("");
  const [filter, setFilter] = React.useState<"semua" | "lulus" | "belum" | "gugur">("semua");
  const [buka, setBuka] = React.useState<string | null>(null);
  const [menyimpan, setMenyimpan] = React.useState(false);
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

  // Hanya YL yang dipilih pada pengaturan Konvensi yang tampil dan dikontrol di layar utama Admin maupun BK.
  const baris = React.useMemo(
    () => semuaBaris.filter((b) => cfg.ylAktif.includes(b.a)),
    [semuaBaris, cfg.ylAktif]
  );

  const hit = { lulus: baris.filter((b) => b.h.status === "SEMENTARA" || b.h.status === "LULUS").length, belum: baris.filter((b) => b.h.status === "BELUM").length, gugur: baris.filter((b) => b.h.status === "GUGUR" || b.h.status === "TIDAK LULUS").length };
  const tampil = baris.filter((b) => filter === "semua" || (filter === "lulus" ? b.h.status === "SEMENTARA" || b.h.status === "LULUS" : filter === "belum" ? b.h.status === "BELUM" : b.h.status === "GUGUR" || b.h.status === "TIDAK LULUS"));

  const simpan = async () => {
    if (!draft) return;
    setMenyimpan(true); setPesan("");
    const r = await safeFetchJson<{ ok: boolean; config: any }>("/api/saveKonvensiConfig", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: draft }) });
    setMenyimpan(false);
    if (r?.ok) { setCfg(konvensiNormalisasi(r.config)); setDraft(null); muat(draft.tahun); } else setPesan("Gagal menyimpan. Coba lagi.");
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
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="bd-title">Pengaturan Konvensi</div>
          <button className={btnGhost} onClick={() => setDraft(null)}>Batal</button>
        </div>
        <div className="bd-card p-4">
          <div className="bd-label mb-1">Pilih YL Peserta Konvensi (Admin &amp; BK)</div>
          <Baris l="Tampilkan Menu Konvensi di BK"><Cek v={d.aktif} on={(b) => up((c) => { c.aktif = b; })}>{d.aktif ? "ON (tampil di BK)" : "OFF (disembunyikan di BK)"}</Cek></Baris>
          <div className="flex flex-wrap items-center gap-2 py-2">
            <button type="button" className={btnGhost} onClick={() => up((c) => { c.ylAktif = semuaBaris.map((b) => b.a); })}>Pilih semua</button>
            <button type="button" className={btnGhost} onClick={() => up((c) => { c.ylAktif = []; })}>Kosongkan</button>
            <span className="bd-sub">{d.ylAktif.length} dari {semuaBaris.length} YL dipilih</span>
          </div>
          <div>
            {semuaBaris.map((b) => (
              <Baris key={b.a} l={b.nama}>
                <Cek v={d.ylAktif.includes(b.a)} on={(on) => up((c) => { const s2 = new Set(c.ylAktif); if (on) s2.add(b.a); else s2.delete(b.a); c.ylAktif = Array.from(s2); })}>Ikut Konvensi</Cek>
              </Baris>
            ))}
          </div>
        </div>
        <div className="bd-card p-4">
          <div className="bd-label mb-1">Periode penilaian</div>
          <Baris l="Tahun"><Num v={d.tahun} on={(n) => up((c) => { c.tahun = Math.round(n); })} /></Baris>
          <Baris l="Dari bulan ke (1-12)"><Num v={d.bulanMulai} on={(n) => up((c) => { c.bulanMulai = Math.min(12, Math.max(1, Math.round(n))); })} /></Baris>
          <Baris l="Sampai bulan ke (1-12)"><Num v={d.bulanSelesai} on={(n) => up((c) => { c.bulanSelesai = Math.min(12, Math.max(1, Math.round(n))); })} /></Baris>
          <Baris l="Pembagi rata-rata setahun (0 = hari kalender)"><Num v={d.pembagiTahun} on={(n) => up((c) => { c.pembagiTahun = n; })} /></Baris>
        </div>
        <div className="bd-card p-4">
          <div className="bd-label mb-1">Syarat penjualan</div>
          <Baris l="Rata-rata tiap bulan minimal"><Cek v={d.rataBulan.on} on={(b) => up((c) => { c.rataBulan.on = b; })}>Aktif</Cek><Num v={d.rataBulan.min} on={(n) => up((c) => { c.rataBulan.min = n; })} /></Baris>
          <Baris l="Syarat lulus rata-rata setahun (umum)"><Num v={d.syaratDefault} on={(n) => up((c) => { c.syaratDefault = n; })} /></Baris>
        </div>
        <div className="bd-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="bd-label">Syarat sampah botol</div>
            <button
              type="button"
              className={btnGhost}
              onClick={() => up((c) => {
                const next = !botolAnyOn;
                c.botol.bulan.on = next;
                c.botol.tahun.on = next;
              })}
            >
              {botolAnyOn ? "Matikan Sampah Botol" : "Aktifkan Sampah Botol"}
            </button>
          </div>
          <Baris l="Minimal per bulan"><Cek v={d.botol.bulan.on} on={(b) => up((c) => { c.botol.bulan.on = b; })}>Aktif</Cek><Num v={d.botol.bulan.min} on={(n) => up((c) => { c.botol.bulan.min = n; })} /></Baris>
          <Baris l="Rata-rata per bulan setahun minimal"><Cek v={d.botol.tahun.on} on={(b) => up((c) => { c.botol.tahun.on = b; })}>Aktif</Cek><Num v={d.botol.tahun.min} on={(n) => up((c) => { c.botol.tahun.min = n; })} /></Baris>
          <Baris l="Mulai berlaku dari bulan ke (1-12)">
            <Num w="w-20" v={d.botol.mulaiBulan} on={(n) => up((c) => { c.botol.mulaiBulan = Math.min(12, Math.max(1, Math.round(n))); })} />
          </Baris>
          <Baris l="Kecualikan bulan tanpa data botol di arsip">
            <Cek v={d.botol.kecualiTanpaData} on={(b) => up((c) => { c.botol.kecualiTanpaData = b; })}>
              {d.botol.kecualiTanpaData ? "Ya (otomatis dikecualikan)" : "Tidak"}
            </Cek>
          </Baris>
        </div>
        <div className="bd-card p-4">
          <div className="bd-label mb-1">Syarat absen</div>
          <Baris l="Hitung absen"><Cek v={d.absen.on} on={(b) => up((c) => { c.absen.on = b; })}>Aktif</Cek></Baris>
          {(["center", "ganjil", "genap"] as KontesTku[]).map((k) => (
            <Baris key={k} l={TKU_LABEL[k]}>
              <span className="bd-sub">absen jika &lt;</span><Num w="w-20" v={d.absen[k].batas} on={(n) => up((c) => { c.absen[k].batas = n; })} />
              <span className="bd-sub">maks</span><Num w="w-16" v={d.absen[k].maks} on={(n) => up((c) => { c.absen[k].maks = n; })} />
            </Baris>
          ))}
        </div>
        <div className="bd-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="bd-label">Syarat lulus rata-rata per YL terpilih (kosong = umum)</div>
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
                Ambil syarat dari arsip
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
        {pesan && <div className="bd-card p-3 bd-bad-text text-xs font-semibold">{pesan}</div>}
        <div className="flex gap-2">
          <button className={`${btnGhost} flex-1 py-2.5`} onClick={() => setDraft(null)}>Batal</button>
          <button className="bd-btn flex-1" onClick={simpan} disabled={menyimpan}>{menyimpan ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------ Hasil
  const th = tahun || cfg.tahun;
  const openPengaturan = () => { setPesan(""); setDraft(JSON.parse(JSON.stringify({ ...cfg, tahun: th }))); };
  const botolRuleOff = !cfg.botol.bulan.on && !cfg.botol.tahun.on;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="bd-title">{cfg.judul} {th}</div>
          <div className="bd-sub">{baris.length} YL terpilih (dari {semuaBaris.length}) · bulan {cfg.bulanMulai}-{cfg.bulanSelesai} · s/d {srv.hariIni}</div>
          <div className="bd-sub">Menu di BK: {cfg.aktif ? `ON untuk ${baris.length} YL terpilih` : "OFF (disembunyikan di BK)"}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button className={btnGhost} onClick={() => muat(th - 1)} aria-label="Tahun sebelumnya">‹</button>
          <b className="bd-num text-sm">{th}</b>
          <button className={btnGhost} onClick={() => muat(th + 1)} aria-label="Tahun berikutnya">›</button>
          <button className={btnGhost} onClick={() => muat(th, true)} disabled={memuat}>{memuat ? "Memuat..." : "Segarkan"}</button>
          <button className="bd-btn" onClick={openPengaturan}>Pengaturan</button>
        </div>
      </div>
      {galat && <div className="bd-card p-3 bd-bad-text text-xs font-semibold">{galat}</div>}

      <div className="bd-seg">
        <button data-active={filter === "semua"} onClick={() => setFilter("semua")}>Semua {baris.length}</button>
        <button data-active={filter === "lulus"} onClick={() => setFilter("lulus")}>Lulus {hit.lulus}</button>
        <button data-active={filter === "belum"} onClick={() => setFilter("belum")}>Belum {hit.belum}</button>
        <button data-active={filter === "gugur"} onClick={() => setFilter("gugur")}>Gugur {hit.gugur}</button>
      </div>

      <div className="space-y-2">
        {tampil.map(({ a, nama, tku, h }) => {
          const terbuka = buka === a;
          const rata = h.sisaHari === 0 ? h.rataFinal : h.rataSementara;
          const rataOk = rata >= h.syarat;
          const botolDikecualikanSemua = botolRuleOff || h.bulanBotol === 0;
          const botolOk = botolDikecualikanSemua || !cfg.botol.tahun.on || h.botolRata >= cfg.botol.tahun.min;
          const absOk = !cfg.absen.on || h.absenTotal <= h.absenCfg.maks;
          const ketRingkas = h.gugur[0] || h.evaluasi[0] || "";
          return (
            <div key={a} className="bd-card overflow-hidden">
              <button type="button" className="w-full text-left p-3" onClick={() => setBuka(terbuka ? null : a)}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-neutral-900 dark:text-neutral-100 truncate">{nama}</div>
                    <div className="bd-sub">{TKU_LABEL[tku]} · Akm {fN(h.akm)} btl ({h.hariBerjalan}/{h.hariPeriode} hr)</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Chip s={h.status} />
                    <span className="bd-sub">{terbuka ? "▲" : "▼"}</span>
                  </div>
                </div>
                {ketRingkas && (
                  <div className={`text-xs font-semibold mt-1.5 ${h.gugur.length > 0 || h.status === "TIDAK LULUS" ? "bd-bad-text" : "text-neutral-600 dark:text-neutral-300"}`}>
                    Ket: {ketRingkas}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2.5">
                  <div>
                    <div className="bd-label">{h.sisaHari === 0 ? "Rata2 tahunan (akhir)" : "Rata2 tahunan (bln berjalan)"}</div>
                    <div className={`bd-num font-bold ${rataOk ? "" : "bd-bad-text"}`}>{fN(rata)} <span className="bd-sub">/ {fN(h.syarat)} btl/hr</span></div>
                    <Bar nilai={rata} syarat={h.syarat} ok={rataOk} />
                  </div>
                  <div>
                    <div className="bd-label">Sampah botol</div>
                    {botolRuleOff ? (
                      <div className="bd-num font-bold text-neutral-500">Dimatikan <span className="bd-sub">(total {fN(h.botolTotal)})</span></div>
                    ) : h.bulanBotol === 0 ? (
                      <div className="bd-num font-bold text-neutral-500">Dikecualikan <span className="bd-sub">(total {fN(h.botolTotal)})</span></div>
                    ) : (
                      <>
                        <div className={`bd-num font-bold ${botolOk ? "" : "bd-bad-text"}`}>{fN(h.botolRata)} <span className="bd-sub">/ {fN(cfg.botol.tahun.min)} per bln (total {fN(h.botolTotal)})</span></div>
                        <Bar nilai={h.botolRata} syarat={cfg.botol.tahun.min} ok={botolOk} />
                      </>
                    )}
                  </div>
                  <div>
                    <div className="bd-label">Absensi</div>
                    {!cfg.absen.on ? (
                      <div className="bd-num font-bold text-neutral-500">Dimatikan</div>
                    ) : (
                      <>
                        <div className={`bd-num font-bold ${absOk ? "" : "bd-bad-text"}`}>{h.absenTotal}x <span className="bd-sub">/ maks {h.absenCfg.maks}x · sisa {h.sisaAbsen}x</span></div>
                        <div className="bd-sub">Batas absen &lt; {fN(h.absenCfg.batas)} btl</div>
                      </>
                    )}
                  </div>
                </div>
              </button>
              {terbuka && (
                <div className="border-t border-[var(--line)] p-3 space-y-3">
                  <div className="bd-table-wrap">
                    <table className="bd-table">
                      <thead>
                        <tr>
                          <th className="px-2 py-1.5 text-left bd-label">Bulan</th>
                          <th className="px-2 bd-label">Rata2 bln</th>
                          <th className="px-2 bd-label">Rata2 tahunan (s/d bln ini)</th>
                          <th className="px-2 bd-label">Sampah botol</th>
                          <th className="px-2 bd-label">Absensi</th>
                          <th className="px-2 bd-label">Keterangan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {h.bulan.map((b) => (
                          <tr key={b.bulan}>
                            <td className="bd-td text-left font-semibold">{b.nama}{b.mulai && !b.selesai ? <span className="bd-sub"> (berjalan)</span> : null}</td>
                            <td className={`bd-td ${!b.mulai ? "bd-td-zero" : b.gagalRata ? "bd-td-neg" : ""}`}>{b.mulai ? fN(b.rata) : "–"}</td>
                            <td className={`bd-td font-bold ${!b.mulai ? "bd-td-zero" : b.rataKum < h.syarat ? "bd-bad-text" : ""}`}>{b.mulai ? fN(b.rataKum) : "–"}</td>
                            <td className={`bd-td ${!b.mulai ? "bd-td-zero" : b.gagalBotol ? "bd-td-neg" : b.botolDikecualikan ? "bd-td-zero" : ""}`}>
                              {!b.mulai ? "–" : b.botolDikecualikan ? (b.botol > 0 ? `${fN(b.botol)} (kecuali)` : "– (kecuali)") : fN(b.botol)}
                            </td>
                            <td className={`bd-td ${b.absen > 0 ? "bd-td-neg" : "bd-td-zero"}`}>{b.mulai ? `${b.absen}x` : "–"}</td>
                            <td className="bd-td">{b.mulai ? <Chip s={b.status} /> : <span className="bd-sub">belum mulai</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {h.gugur.length > 0 && (
                    <div className="space-y-1"><div className="bd-label bd-bad-text">Penyebab gugur</div>{h.gugur.map((g, i) => <div key={i} className="text-sm bd-bad-text font-semibold">• {g}</div>)}</div>
                  )}
                  <div className="space-y-1">
                    <div className="bd-label">Keterangan &amp; yang perlu diperbaiki</div>
                    {h.evaluasi.map((e, i) => <div key={i} className="text-sm">• {e}</div>)}
                    {h.butuhPerHari != null && h.butuhTotal > 0 && !h.gugur.length && (
                      <div className="text-sm font-semibold">• Kurang {fN(h.butuhTotal)} btl lagi dalam {h.sisaHari} hari ({fN(h.butuhPerHari)}/hari) untuk mencapai {fN(h.syarat)}.</div>
                    )}
                  </div>
                  <div className="bd-sub">Akm {fN(h.akm)} btl · {h.hariBerjalan} dari {h.hariPeriode} hari · pembagi akhir {h.pembagi}. Rata2 setahun = akm ÷ {h.pembagi}.</div>
                </div>
              )}
            </div>
          );
        })}
        {baris.length === 0 ? (
          <div className="bd-card p-6 text-center space-y-2">
            <div className="text-sm font-semibold">Belum ada YL yang dipilih untuk ikut Konvensi.</div>
            <div className="bd-sub">Pilih YL peserta di menu Pengaturan agar tampil dan dapat dikontrol di sini maupun di BK.</div>
            <div><button type="button" className="bd-btn mt-1" onClick={openPengaturan}>Buka Pengaturan &amp; Pilih YL</button></div>
          </div>
        ) : tampil.length === 0 ? (
          <div className="bd-card p-6 text-center bd-sub">Tidak ada YL di kelompok ini.</div>
        ) : null}
      </div>
    </div>
  );
}

export default KonvensiView;
