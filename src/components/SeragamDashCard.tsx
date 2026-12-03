import React, { useEffect, useState } from "react";
import { MenuTitleIcon } from "./AppSidebar";
import { HARI_ID, seragamNameOn, type SeragamKind } from "../lib/seragamLabels";

// Kartu "Seragam hari ini" di Dashboard admin. Gaya ringkas seperti kartu seragam di apk BK:
// teks saja, "hari ini" + "besok", tombol Jadwal untuk melihat 7 hari ke depan. Tanpa gambar.
// Hanya 1 kali ambil data ringan (?lite=1, tanpa gambar) saat Dashboard dibuka; tidak ada polling.

const KINDS: { kind: SeragamKind; label: string }[] = [
  { kind: "karyawan", label: "Karyawan" },
  { kind: "yl", label: "YL" },
];

const shortDate = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}`;

function SeragamDashCardInner() {
  const [data, setData] = useState<{ schedules: any; schedulesKaryawan: any } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/getSeragam?lite=1")
      .then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .then(j => { if (alive) setData({ schedules: j?.schedules || {}, schedulesKaryawan: j?.schedulesKaryawan || {} }); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    return d;
  });
  const schedOf = (k: SeragamKind) => (k === "yl" ? data?.schedules : data?.schedulesKaryawan);

  return (
    <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-sm p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 text-sm font-bold text-neutral-800 dark:text-neutral-100">
          <MenuTitleIcon id="seragam" className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
          <span className="truncate">Seragam hari ini</span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          disabled={!data}
          className="shrink-0 text-xs font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 px-2.5 py-1 rounded-lg cursor-pointer disabled:opacity-50"
        >
          {open ? "Tutup" : "Jadwal"}
        </button>
      </div>

      {!data ? (
        <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
          {failed ? "Jadwal seragam belum bisa dimuat." : "Memuat…"}
        </div>
      ) : (
        <div className="mt-1.5 space-y-1">
          {KINDS.map(({ kind, label }) => {
            const hari = seragamNameOn(kind, schedOf(kind), days[0]);
            const besok = seragamNameOn(kind, schedOf(kind), days[1]);
            return (
              <div key={kind} className="flex flex-wrap items-baseline gap-x-2 text-sm text-neutral-600 dark:text-neutral-300">
                <span className="w-16 shrink-0 text-xs font-semibold text-neutral-500 dark:text-neutral-400">{label}</span>
                <b className={hari.set ? "text-neutral-900 dark:text-neutral-50" : "text-neutral-500 dark:text-neutral-400"}>{hari.name}</b>
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  · Besok: <b className="text-neutral-700 dark:text-neutral-200">{besok.name}</b>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {open && data && (
        <div className="mt-2.5 pt-2 border-t border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-neutral-500 dark:text-neutral-400">
                <th className="font-semibold py-1 pr-2">Tanggal</th>
                {KINDS.map(k => <th key={k.kind} className="font-semibold py-1 pr-2">{k.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={i} className="border-t border-neutral-100 dark:border-neutral-800">
                  <td className={`py-1 pr-2 font-semibold whitespace-nowrap ${i === 0 ? "text-red-600 dark:text-red-400" : "text-neutral-600 dark:text-neutral-300"}`}>
                    {i === 0 ? "Hari ini" : `${HARI_ID[d.getDay()].slice(0, 3)} ${shortDate(d)}`}
                  </td>
                  {KINDS.map(k => {
                    const r = seragamNameOn(k.kind, schedOf(k.kind), d);
                    return (
                      <td key={k.kind} className={`py-1 pr-2 ${r.set ? "font-semibold text-neutral-900 dark:text-neutral-50" : "text-neutral-400 dark:text-neutral-500"}`}>
                        {r.set ? r.name : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export const SeragamDashCard = React.memo(SeragamDashCardInner);
export default SeragamDashCard;
