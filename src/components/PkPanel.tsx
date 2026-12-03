import React, { useCallback, useEffect, useState } from "react";
import { getStoredManagerPin } from "../lib/storage";

interface PkPanelProps {
  managerPin?: string;
}

interface Topik {
  judul: string;
  isi: string; // satu poin per baris
}

const kartu = "rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3";
const input =
  "w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100";

export function PkPanel({ managerPin }: PkPanelProps) {
  const [topik, setTopik] = useState<Topik[]>([]);
  const [versi, setVersi] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const headers = useCallback(
    () => ({ "x-joss-role": "manager", "x-joss-pin": (managerPin || getStoredManagerPin() || "").trim() }),
    [managerPin]
  );

  const terapkan = (pk: any) => {
    const items = Array.isArray(pk?.items) ? pk.items : [];
    setTopik(items.map((t: any) => ({ judul: String(t?.judul || ""), isi: Array.isArray(t?.isi) ? t.isi.join("\n") : "" })));
    setVersi(Number(pk?.v) || 0);
    setDirty(false);
  };

  useEffect(() => {
    let batal = false;
    (async () => {
      setLoading(true);
      setErr("");
      try {
        const res = await fetch("/api/bk-admin/pk", { headers: headers() });
        const j = await res.json().catch(() => null);
        if (batal) return;
        if (!res.ok || !j?.ok) setErr(j?.error || "Gagal memuat PK.");
        else terapkan(j.pk);
      } catch {
        if (!batal) setErr("Tidak bisa menghubungi server.");
      } finally {
        if (!batal) setLoading(false);
      }
    })();
    return () => {
      batal = true;
    };
  }, [headers]);

  const ubah = (i: number, patch: Partial<Topik>) => {
    setTopik((p) => p.map((t, k) => (k === i ? { ...t, ...patch } : t)));
    setDirty(true);
    setInfo("");
  };
  const tambah = () => {
    setTopik((p) => [...p, { judul: "", isi: "" }]);
    setDirty(true);
    setInfo("");
  };
  const hapus = (i: number) => {
    setTopik((p) => p.filter((_, k) => k !== i));
    setDirty(true);
    setInfo("");
  };
  const geser = (i: number, arah: -1 | 1) => {
    setTopik((p) => {
      const j = i + arah;
      if (j < 0 || j >= p.length) return p;
      const n = [...p];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
    setDirty(true);
    setInfo("");
  };

  const simpan = async () => {
    setSaving(true);
    setErr("");
    setInfo("");
    try {
      const items = topik.map((t) => ({
        judul: t.judul.trim(),
        isi: t.isi.split("\n").map((x) => x.trim()).filter(Boolean),
      }));
      const res = await fetch("/api/bk-admin/pk", {
        method: "PUT",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ items, oleh: "manager" }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) {
        setErr(j?.error || "Gagal menyimpan PK.");
        return;
      }
      terapkan(j.pk);
      setInfo("PK disimpan. HP YL menerimanya otomatis saat online.");
    } catch {
      setErr("Tidak bisa menghubungi server.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={kartu}>
      <div>
        <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">Product Knowledge (PK)</h2>
        <p className="text-xs text-neutral-500 leading-relaxed">
          Admin mengisi PK di sini. YL membacanya di menu PK pada Buku Kunjung. Satu baris = satu poin. Versi tersimpan: {versi || "belum ada"}.
        </p>
      </div>

      {loading ? (
        <div className="text-xs text-neutral-500">Memuat…</div>
      ) : (
        <>
          {topik.length === 0 && <div className="text-xs text-neutral-500">Belum ada topik. Tekan “Tambah topik”.</div>}
          {topik.map((t, i) => (
            <div key={i} className="rounded-xl border border-neutral-200 dark:border-neutral-700 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  value={t.judul}
                  onChange={(e) => ubah(i, { judul: e.target.value })}
                  placeholder="Judul topik"
                  maxLength={100}
                  className={input + " font-semibold"}
                />
                <button type="button" onClick={() => geser(i, -1)} disabled={i === 0} aria-label="Naikkan" className="h-9 w-9 shrink-0 rounded-lg border border-neutral-300 dark:border-neutral-700 text-sm disabled:opacity-30">↑</button>
                <button type="button" onClick={() => geser(i, 1)} disabled={i === topik.length - 1} aria-label="Turunkan" className="h-9 w-9 shrink-0 rounded-lg border border-neutral-300 dark:border-neutral-700 text-sm disabled:opacity-30">↓</button>
                <button type="button" onClick={() => hapus(i)} aria-label="Hapus topik" className="h-9 shrink-0 rounded-lg border border-red-300 text-red-700 px-2 text-xs font-semibold">Hapus</button>
              </div>
              <textarea
                value={t.isi}
                onChange={(e) => ubah(i, { isi: e.target.value })}
                rows={5}
                placeholder={"Poin 1\nPoin 2\nPoin 3"}
                className={input}
              />
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={tambah} className="rounded-xl border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs font-bold">
              + Tambah topik
            </button>
            <button
              type="button"
              onClick={simpan}
              disabled={saving || !dirty}
              className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-bold disabled:opacity-40"
            >
              {saving ? "Menyimpan…" : "Simpan PK"}
            </button>
            {dirty && <span className="text-[11px] text-amber-700">Belum disimpan</span>}
          </div>
        </>
      )}

      {err && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</div>}
      {info && <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{info}</div>}
    </div>
  );
}

export default PkPanel;
