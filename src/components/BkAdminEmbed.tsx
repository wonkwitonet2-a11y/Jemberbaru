import React, { useCallback, useEffect, useRef, useState } from "react";
import BkApp, { KPDEF, normalizeViewerState } from "../bk/App.jsx";
import { applyJadwal, applyMasterToBkState } from "../bk/jossSync.js";
import { getStoredManagerPin } from "../lib/storage";
import { reconcileBkTbState } from "../../tbSyncUtils.js";

interface BkAdminEmbedProps {
  ylId: string;
  ylName: string;
  ylArea?: string;
  managerPin?: string;
  activeMonth: string;
  onBackToAdmin: () => void;
  onDataSaved?: () => void;
  /** Tampilkan hanya satu halaman BK (mis. "Peta") tanpa menu/header BK. */
  lockPage?: string;
  /** Tanggal awal (YYYY-MM-DD) untuk halaman BK. */
  initialDate?: string;
  /** Tampil di dalam kartu (bukan layar penuh). */
  inline?: boolean;
}

export function BkAdminEmbed({
  ylId,
  ylName,
  ylArea = "",
  managerPin,
  activeMonth,
  onBackToAdmin,
  onDataSaved,
  lockPage,
  initialDate,
  inline = false,
}: BkAdminEmbedProps) {
  const shellMin = inline
    ? "bk-light-surface h-[78dvh] min-h-[420px] rounded-xl border border-slate-200 overflow-hidden bg-[#F4F5F7] text-slate-900 flex flex-col"
    : "bk-light-surface min-h-[100dvh] bg-[#F4F5F7] text-slate-900 flex flex-col";
  const shellFull = inline
    ? "bk-light-surface h-[78dvh] min-h-[420px] rounded-xl border border-slate-200 overflow-hidden bg-[#F4F5F7] text-slate-900 flex flex-col"
    : "bk-light-surface h-[100dvh] overflow-hidden bg-[#F4F5F7] text-slate-900 flex flex-col";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [neverSynced, setNeverSynced] = useState(false);
  const [srvWarning, setSrvWarning] = useState("");
  const [rev, setRev] = useState(0);
  const [ylMeta, setYlMeta] = useState<{ yl_id: string; nama: string; area: string }>({
    yl_id: ylId,
    nama: ylName,
    area: ylArea,
  });
  const [viewerState, setViewerState] = useState<Record<string, unknown> | null>(null);

  const authHeaders = useCallback(() => {
    const pin = (managerPin || getStoredManagerPin() || "").trim();
    return {
      "x-joss-role": "manager",
      "x-joss-pin": pin,
    };
  }, [managerPin]);

  const loadState = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setErrorMsg("");
      setNeverSynced(false);
    }

    try {
      const headers = authHeaders();
      const masterQuery = /^\d{4}-\d{2}$/.test(activeMonth) ? `?bulan=${encodeURIComponent(activeMonth)}` : "";
      let [stateRes, seragamRes, jadwalRes, pkRes, masterRes] = await Promise.all([
        fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/state`, { headers }),
        fetch("/api/bk-admin/seragam", { headers }).catch(() => null),
        fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/jadwal`, { headers }).catch(() => null),
        fetch("/api/bk-admin/pk", { headers }).catch(() => null),
        fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/master${masterQuery}`, { headers }).catch(() => null),
      ]);

      let stateJson = await stateRes.json().catch(() => null);
      const seragamJson = seragamRes ? await seragamRes.json().catch(() => null) : null;
      const jadwalJson = jadwalRes ? await jadwalRes.json().catch(() => null) : null;
      const pkJson = pkRes ? await pkRes.json().catch(() => null) : null;
      const masterJson = masterRes ? await masterRes.json().catch(() => null) : null;

      if (stateRes.status === 404 || stateJson?.code === "not_found") {
        // Sinkronisasi otomatis dari Profil YL bila akun BK belum sempat dibuat
        const regRes = await fetch("/api/bk-admin/yl", {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            yl_id: ylId,
            nama: ylName || ylId,
            area: ylArea || ylId,
            aktif: true,
          }),
        });
        if (regRes.ok) {
          stateRes = await fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/state`, { headers });
          stateJson = await stateRes.json().catch(() => null);
        }
      }

      if (!stateRes.ok || !stateJson?.ok) {
        setErrorMsg(stateJson?.error || "Gagal memuat data Buku Kunjung YL dari Cloud.");
        setLoading(false);
        return;
      }

      const ylObj = stateJson.yl || {};
      const resolvedNama = String(ylObj.nama || ylName || ylId);
      const resolvedArea = String(ylObj.area || ylArea || "");
      setYlMeta({
        yl_id: String(ylObj.yl_id || ylId),
        nama: resolvedNama,
        area: resolvedArea,
      });
      setRev(Number(stateJson.rev || 0));
      setSrvWarning(stateJson.warning ? String(stateJson.warning) : "");

      const rawData =
        stateJson.data && typeof stateJson.data === "object" ? stateJson.data : null;
      setNeverSynced(!rawData || Object.keys(rawData).length === 0 || Number(stateJson.rev || 0) === 0);

      const normalized = normalizeViewerState(
        rawData || {
          kp: {
            ...KPDEF,
            nama: resolvedNama,
            kode: ylId,
            area: resolvedArea || KPDEF.area,
          },
          activeYm: activeMonth,
        }
      ) as Record<string, any>;

      // Pastikan identitas dasar & bulan aktif mengikuti pilihan Admin di Joss
      if (!normalized.kp || typeof normalized.kp !== "object") {
        normalized.kp = { ...KPDEF };
      }
      if (!normalized.kp.nama) normalized.kp.nama = resolvedNama;
      if (!normalized.kp.kode) normalized.kp.kode = ylId;
      if (!normalized.kp.area && resolvedArea) normalized.kp.area = resolvedArea;
      if (/^\d{4}-\d{2}$/.test(activeMonth)) {
        normalized.activeYm = activeMonth;
      }

      // Data Joss (target, BD, realisasi, BB, profil) paling baru: HP YL mengambilnya saat sinkron,
      // jadi tampilan admin harus memakai yang sama, bukan salinan lama yang terakhir dikirim HP.
      if (masterJson?.ok && masterJson.data && typeof masterJson.data === "object") {
        // Sama persis dengan yang dilakukan HP YL saat sinkron: simpan master + profil + angka pembanding (target/bln lalu/thn lalu)
        applyMasterToBkState(normalized, { rev: Math.max(1, Number(masterJson.rev || 0)), data: masterJson.data });
        const bulanJoss = String((masterJson.data as any)?.bulan || "");
        if (!/^\d{4}-\d{2}$/.test(activeMonth) && /^\d{4}-\d{2}$/.test(bulanJoss)) {
          normalized.activeYm = bulanJoss;
        }
      }

      // Sinkronkan jadwal seragam terbaru dari Joss bila tersedia
      const srvSeragam = seragamJson?.ok ? seragamJson.seragam : null;
      if (srvSeragam && srvSeragam.items && typeof srvSeragam.items === "object") {
        const curV = Number(normalized.seragam?.v || 0);
        const srvV = Number(srvSeragam.v || 1);
        if (!normalized.seragam || srvV >= curV) {
          normalized.seragam = {
            src: "joss",
            v: srvV,
            items: srvSeragam.items,
          };
        }
      }

      // Jadwal kunjungan diatur admin di Joss (menu Target): pakai yang terbaru bila sudah pernah disimpan
      const srvJadwal = jadwalJson?.ok ? jadwalJson.jadwal : null;
      if (srvJadwal && !srvJadwal.dariBk && Number(srvJadwal.rev) > 0) {
        applyJadwal(normalized, srvJadwal);
      }

      // PK diisi admin di Joss: tampilkan yang terbaru di tampilan admin juga
      if (pkJson?.ok && Array.isArray(pkJson.pk?.items)) {
        (normalized as any).pk = { v: Number(pkJson.pk.v) || 0, items: pkJson.pk.items };
      }

      // Tukar Botol: tampilan admin tidak punya salinan lokal HP, jadi ambil langsung dari server (3 bulan terakhir + bulan aktif)
      try {
        const wib = new Date(Date.now() + 7 * 3600 * 1000);
        const monthsSet = new Set([0, 1, 2].map((k) => new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - k, 1)).toISOString().slice(0, 7)));
        if (/^\d{4}-\d{2}$/.test(activeMonth)) monthsSet.add(activeMonth);
        const months = Array.from(monthsSet);
        const lists = await Promise.all(months.map((m) =>
          fetch(`/api/getTukarBotol?month=${m}`).then((r) => r.json()).catch(() => null)));
        const mine = (x: any) => x && (x.yl_id === ylId || (resolvedNama && x.yl_nama === resolvedNama));
        const syncedMonths: string[] = [];
        const serverMirror: any[] = [];
        lists.forEach((j, idx) => {
          if (!j || !j.ok || !Array.isArray(j.entries)) return;
          syncedMonths.push(months[idx]);
          for (const e of j.entries) {
            if (!mine(e)) continue;
            serverMirror.push({ id: String(e.id), ts: e.ts, tgl: e.tgl, yl_id: ylId, telp: e.telp || "", nama: e.nama || "", alamat: e.alamat || "", jenis: e.jenis || "", jml: e.jml });
          }
          if (Array.isArray(j.plgBaru)) {
            for (const e of j.plgBaru) {
              if (!mine(e)) continue;
              serverMirror.push({ id: String(e.id), type: "reg", ts: e.ts, tgl: e.tgl, yl_id: ylId, telp: e.telp || "", nama: e.nama || "", jenis: e.jenis || "", impor: e.impor });
            }
          }
        });
        if (syncedMonths.length > 0) {
          const rec = reconcileBkTbState({
            currentTb: Array.isArray(normalized.tb) ? normalized.tb : [],
            currentTbReg: Array.isArray((normalized as any).tbReg) ? (normalized as any).tbReg : [],
            mirrorEntries: serverMirror,
            syncedMonths,
            pendingDeleteIds: [],
            ylId,
          });
          normalized.tb = rec.tb;
          (normalized as any).tbReg = rec.tbReg;
        }
        const jd = lists.find((j) => j && j.ok && Array.isArray(j.plgDaftar));
        (normalized as any).tbDaftar = jd ? jd.plgDaftar.filter(mine).map((x: any) => ({ id: String(x.id), tgl: x.tgl, nama: x.nama || "" })) : [];
      } catch {
        // gagal ambil Tukar Botol: tampilan lain tetap jalan
      }

      if (silent && (dirtyRef.current || savingRef.current || Number(stateJson.rev || 0) <= revRef.current)) {
        return;
      }
      revRef.current = Number(stateJson.rev || 0);
      setViewerState(normalized);
    } catch (e: any) {
      if (!silent) setErrorMsg(e?.message || "Tidak dapat menghubungi server.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [authHeaders, ylId, ylName, ylArea, activeMonth]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  // Segarkan otomatis bila YL mengirim data baru. Utama: sinyal realtime dari server (tanpa bertanya terus-menerus);
  // cadangan: cek revisi tiap 15 dtk bila sinyal putus (90 dtk bila sinyal aktif). Tidak menimpa edit admin yang belum tersimpan.
  const dirtyRef = useRef(false);
  const revRef = useRef(0);
  const savingRef = useRef(false);
  savingRef.current = saving;
  useEffect(() => {
    if (loading) return;
    let stop = false;
    let on = false;
    let ctl: AbortController | null = null;
    let debT: ReturnType<typeof setTimeout> | null = null;
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const check = async () => {
      if (stop || document.hidden || savingRef.current || dirtyRef.current) return;
      try {
        const r = await fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/state?rev_only=1`, { headers: authHeaders() });
        const j = await r.json().catch(() => null);
        if (j?.ok && Number(j.rev) > revRef.current && !savingRef.current && !dirtyRef.current) void loadState(true);
      } catch {
        /* jaringan putus: coba lagi pada putaran berikutnya */
      }
    };
    const kick = () => {
      if (debT) clearTimeout(debT);
      debT = setTimeout(() => void check(), 300);
    };
    const loop = async () => {
      let fails = 0;
      while (!stop) {
        if (document.hidden) {
          on = false;
          await sleep(2000);
          continue;
        }
        const ac = new AbortController();
        ctl = ac;
        let beat = Date.now();
        let bye = false;
        const wd = setInterval(() => {
          if (Date.now() - beat > 50000) ac.abort();
        }, 10000);
        try {
          const r = await fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/stream`, { headers: authHeaders(), signal: ac.signal });
          if (!r.ok || !r.body) throw new Error("stream " + r.status);
          const reader = r.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            beat = Date.now();
            buf += dec.decode(value, { stream: true });
            let i: number;
            while ((i = buf.indexOf("\n\n")) >= 0) {
              const blk = buf.slice(0, i);
              buf = buf.slice(i + 2);
              const m = /^event: *(.+)$/m.exec(blk);
              const name = m ? m[1].trim() : "";
              if (name === "hello") {
                on = true;
                fails = 0;
                kick(); // kejar perubahan selama sinyal sempat putus
              } else if (name === "change") kick();
              else if (name === "bye") bye = true;
            }
          }
        } catch {
          /* putus / dibatalkan: coba lagi di bawah */
        } finally {
          clearInterval(wd);
          on = false;
        }
        if (stop) break;
        if (bye) {
          await sleep(300);
          continue;
        }
        fails++;
        await sleep(Math.min(30000, 1000 * Math.pow(2, Math.min(fails, 5))));
      }
    };
    void loop();
    let n = 0;
    const t = setInterval(() => {
      n++;
      if (on && n % 6 !== 0) return;
      void check();
    }, 15000);
    const onVis = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      if (debT) clearTimeout(debT);
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      try {
        ctl?.abort();
      } catch {
        /* abaikan */
      }
    };
  }, [loading, ylId, authHeaders, loadState]);

  const handleSaveCloud = useCallback(
    async (nextState: unknown, rekapRows: unknown[]) => {
      setSaving(true);
      try {
        const res = await fetch(`/api/bk-admin/yl/${encodeURIComponent(ylId)}/state`, {
          method: "PUT",
          headers: {
            ...authHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            data: (() => {
              // PK datang dari Joss, tidak perlu ikut tersimpan di salinan BK
              const { pk: _pk, tbDaftar: _tbDaftar, ...rest } = (nextState && typeof nextState === "object" ? nextState : {}) as Record<string, unknown>;
              return rest;
            })(),
            rekap: Array.isArray(rekapRows) ? rekapRows : [],
            oleh: "manager",
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          return {
            ok: false,
            error: json?.error || "Gagal menyimpan perubahan BK ke Cloud.",
          };
        }
        const newRev = Number(json.rev || revRef.current + 1);
        revRef.current = newRev;
        setRev(newRev);
        setNeverSynced(false);
        onDataSaved?.();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("bd_realisasi_updated"));
        }
        return { ok: true, rev: newRev };
      } catch (e: any) {
        return {
          ok: false,
          error: e?.message || "Terjadi kesalahan jaringan saat menyimpan.",
        };
      } finally {
        setSaving(false);
      }
    },
    [authHeaders, ylId, rev, onDataSaved]
  );

  const handleDeleteTb = useCallback(
    async (id: string) => {
      try {
        const res = await fetch("/api/tbDelete", {
          method: "POST",
          headers: {
            ...authHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ id }),
        });
        const json = await res.json().catch(() => null);
        return { ok: Boolean(res.ok && json?.ok) };
      } catch {
        return { ok: false };
      }
    },
    [authHeaders]
  );

  if (loading) {
    return (
      <div className={shellMin}>
        {!inline && (
        <div className="bg-[#0C2D57] text-white px-3 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBackToAdmin}
            className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer"
          >
            ← Kembali ke Admin
          </button>
          <span className="text-xs font-semibold text-blue-100 truncate">
            {ylName} ({ylId})
          </span>
        </div>
        )}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-9 h-9 border-4 border-red-700 border-t-transparent rounded-full animate-spin mb-3" />
          <p className="text-sm font-semibold text-slate-700">
            Memuat Buku Kunjung {ylName}...
          </p>
        </div>
      </div>
    );
  }

  if (errorMsg || !viewerState) {
    return (
      <div className={shellMin}>
        {!inline && (
        <div className="bg-[#0C2D57] text-white px-3 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBackToAdmin}
            className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer"
          >
            ← Kembali ke Admin
          </button>
          <span className="text-xs font-semibold text-blue-100 truncate">{ylName}</span>
        </div>
        )}
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border border-rose-200 p-6 shadow-sm space-y-4 text-center">
            <h2 className="text-base font-bold text-rose-800">Gagal Memuat BK</h2>
            <p className="text-xs text-slate-600">{errorMsg || "Data tidak tersedia."}</p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={onBackToAdmin}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
              >
                ← Kembali ke Admin
              </button>
              <button
                type="button"
                onClick={() => void loadState()}
                className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer"
              >
                Coba Lagi
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const headerLabel = `${ylMeta.nama}${ylMeta.area ? ` (${ylMeta.area})` : ` (${ylMeta.yl_id})`}`;

  return (
    <div className={shellFull}>
      {srvWarning && (
        <div className="shrink-0 bg-rose-50 border-b border-rose-200 px-3 py-1.5 text-[11px] text-rose-900 font-semibold text-center">
          ⚠ {srvWarning} Jalankan sql/001_bk_schema.sql di Supabase dan isi SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
        </div>
      )}
      {neverSynced && (
        <div className="shrink-0 bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-[11px] text-amber-900 font-medium text-center">
          YL ini belum pernah sinkron dari APK BK. Anda dapat mengisi/impor data langsung di sini lalu tekan <b>Simpan ke Cloud</b>.
        </div>
      )}
      <BkApp
        embedMode={true}
        readOnly={false}
        initialPage={lockPage || "Beranda"}
        lockPage={lockPage || null}
        initialDate={initialDate || null}
        ylHeaderLabel={headerLabel}
        ylArea={String(ylMeta.area || ylMeta.yl_id || "")}
        initialRev={rev}
        viewerState={viewerState}
        onBackToAdmin={onBackToAdmin}
        onSaveCloud={handleSaveCloud}
        onDeleteTb={handleDeleteTb}
        cloudSaving={saving}
        dirtyRef={dirtyRef}
      />
    </div>
  );
}

export default BkAdminEmbed;
