// MotivasiBar.jsx — Kalimat motivasi kecil sebaris di bawah header BK.
// - Statis (tidak berjalan/marquee) dan tidak ikut bergulir: dipasang di luar area <main> yang di-scroll.
// - Tampil tanpa internet: isinya dibaca dari data BK di HP (S.mot) yang diisi saat sinkron.
// - Maksimal 2 baris (kalimat panjang turun ke baris kedua), tinggi tetap kecil.
// - Komponen terpisah + memo: pergantian kalimat tidak membuat seluruh halaman BK dirender ulang (hemat CPU HP entri).
import React, { useEffect, useState, memo } from "react";

const pickIdx = (n, iv) => (n > 0 ? Math.floor(Date.now() / (Math.max(10, iv) * 1000)) % n : 0);

function MotivasiBarImpl({ mot }) {
  const items = mot && mot.on && Array.isArray(mot.items) && mot.items.length ? mot.items : null;
  const n = items ? items.length : 0;
  const iv = (mot && Number(mot.iv)) || 30;
  const [idx, setIdx] = useState(() => pickIdx(n, iv));

  useEffect(() => {
    setIdx(pickIdx(n, iv));
    if (n < 2) return undefined;
    const upd = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      setIdx(pickIdx(n, iv));
    };
    const t = setInterval(upd, Math.max(10, iv) * 1000);
    document.addEventListener("visibilitychange", upd);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", upd);
    };
  }, [n, iv, mot && mot.v]);

  if (!items) return null;
  const text = items[idx % n] || items[0];
  // Dua baris: kalimat panjang turun ke baris kedua. Huruf sedikit mengecil bila sangat panjang; paling akhir dipotong "…".
  const fs = text.length > 150 ? 10.5 : text.length > 100 ? 11.5 : 12.5;
  return (
    <div
      role="note"
      aria-label="Kalimat motivasi"
      className="shrink-0 bg-[#fef2f2] border-b border-[#fecaca] text-[#991b1b]"
    >
      <div className="min-h-[44px] px-3 py-1 flex items-center justify-center gap-1.5 min-w-0">
        <span aria-hidden="true" className="shrink-0 text-[10px] leading-none text-[#dc2626]">✦</span>
        <span
          title={text}
          className="min-w-0 text-center font-semibold break-words"
          style={{ fontSize: fs + "px", lineHeight: 1.25, display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" }}
        >
          {text}
        </span>
      </div>
    </div>
  );
}

export const MotivasiBar = memo(MotivasiBarImpl, (a, b) => (a.mot && a.mot.v) === (b.mot && b.mot.v) && !!(a.mot && a.mot.on) === !!(b.mot && b.mot.on));
export default MotivasiBar;
