import React, { useMemo, useState } from "react";
import { PK_DATA } from "../lib/productKnowledgeData";
import { ArrowLeft, BookOpen } from "lucide-react";

// Tampilan Product Knowledge SAMA dengan di apk BK: daftar topik (akordeon), tiap topik berisi poin
// "Tanya: …" dan "Jawab: …". Sumber data sama persis dengan yang dikirim ke BK (lihat bkPk.js → buildPkItems),
// jadi isi PK di Joss dan di BK selalu identik.
type PkItem = { judul: string; isi: string[] };

const oneLine = (s: unknown) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

// Sama dengan buildPkItems() di bkPk.js
const buildItems = (): PkItem[] =>
  PK_DATA.map((c) => ({
    judul: oneLine(c.title === c.subtitle ? c.title : `${c.title} — ${c.subtitle}`),
    isi: (c.questions || []).flatMap((x) => [`Tanya: ${oneLine(x.q)}`, `Jawab: ${oneLine(x.a)}`]),
  })).filter((t) => t.judul && t.isi.length > 0);

export default function ProductKnowledgeView({ theme, onBack }: { theme?: string; onBack?: () => void }) {
  const items = useMemo(buildItems, []);
  const [open, setOpen] = useState<number>(-1);

  return (
    <div className="flex flex-col h-full bg-neutral-50 dark:bg-neutral-950 relative z-0">
      <div className="bg-brand-900 dark:bg-brand-950 border-b border-brand-800 text-white px-3 py-2 flex items-center gap-2 shadow-sm flex-shrink-0">
        {onBack && (
          <button onClick={onBack} className="p-1.5 hover:bg-white/10 rounded-full transition-colors -ml-1 cursor-pointer" aria-label="Kembali">
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-sky-300" />
          <h1 className="text-sm font-bold tracking-wide uppercase">Product Knowledge</h1>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 pb-20">
        <div className="space-y-2 max-w-3xl mx-auto">
          {items.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3 text-sm text-neutral-700 dark:text-neutral-300">
              Product Knowledge belum diisi.
            </div>
          ) : (
            items.map((x, i) => (
              <div
                key={i}
                className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpen(open === i ? -1 : i)}
                  aria-expanded={open === i}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left font-bold text-sm sm:text-base leading-snug text-neutral-900 dark:text-neutral-100 cursor-pointer"
                >
                  <span>{x.judul}</span>
                  <span className="text-neutral-500 dark:text-neutral-400 text-xl leading-none">{open === i ? "−" : "+"}</span>
                </button>
                {open === i && (
                  <div className="px-3 pb-3 space-y-2 text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-200">
                    {(() => {
                      let n = 0;
                      return x.isi.map((t, j) => {
                        const isQ = /^Tanya:/i.test(t);
                        if (isQ) n++;
                        return isQ ? (
                          <div key={j} className="flex gap-2 pt-2 font-bold text-neutral-900 dark:text-neutral-100 border-t border-neutral-100 dark:border-neutral-800 first:border-t-0 first:pt-0">
                            <span className="shrink-0 tabular-nums">{n}.</span>
                            <span>{t}</span>
                          </div>
                        ) : (
                          <div key={j} className="pl-7">{t}</div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
