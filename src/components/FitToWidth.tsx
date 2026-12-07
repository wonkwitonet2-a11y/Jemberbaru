import React, { useLayoutEffect, useRef, useState } from "react";

/**
 * Menyesuaikan isi (mis. tabel lebar) agar PAS selebar tempatnya: HP, tablet, maupun komputer.
 * - Isi lebih lebar dari layar -> diperkecil sampai minScale (lebih kecil dari itu baru boleh digeser).
 * - Isi lebih sempit -> diperbesar sampai maxScale (dipakai saat layar penuh).
 * Memakai CSS zoom (layout ikut menyesuaikan, kolom sticky tetap benar) + text-size-adjust 100%
 * agar browser HP (Chrome Android) tidak memperbesar teks tabel secara sepihak.
 */
export function FitToWidth({
  children,
  maxScale = 1,
  minScale = 0.25,
  className = "",
}: {
  children: React.ReactNode;
  maxScale?: number;
  minScale?: number;
  className?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  const measure = () => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!box || !inner) return;
    const prevZoom = inner.style.zoom;
    const prevMinW = inner.style.minWidth;
    inner.style.zoom = "1";
    inner.style.minWidth = "0";
    const natural = inner.scrollWidth || 1;
    inner.style.minWidth = prevMinW;
    inner.style.zoom = prevZoom;
    const avail = Math.max(1, (box.clientWidth || natural) - 2);
    const next = Math.max(minScale, Math.min(maxScale, avail / natural));
    setScale((cur) => (Math.abs(cur - next) < 0.01 ? cur : next));
  };

  useLayoutEffect(measure);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    let lastW = box.clientWidth;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (Math.abs(box.clientWidth - lastW) < 2) return;
      lastW = box.clientWidth;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    });
    ro.observe(box);
    window.addEventListener("orientationchange", measure);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener("orientationchange", measure);
    };
  }, [maxScale, minScale]);

  return (
    <div ref={boxRef} className={`w-full min-w-0 overflow-x-auto ${className}`}>
      <div
        ref={innerRef}
        style={{
          zoom: scale,
          width: "max-content",
          minWidth: "100%",
          WebkitTextSizeAdjust: "100%",
          textSizeAdjust: "100%",
        }}
      >
        {children}
      </div>
    </div>
  );
}
