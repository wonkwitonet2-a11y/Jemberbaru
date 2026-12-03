import React, { useState } from "react";
import { PK_BY_ID } from "../lib/productKnowledgeData";
import { ArrowLeft, ChevronDown, ChevronUp, HelpCircle, Heart, Plus, Sun, Settings, Droplet, Star, BookOpen } from "lucide-react";

type PKCategory = {
  id: string;
  title: string;
  tags: string[];
  pkClass: string;
  gridColor: string;
  headerColor: string;
  textColor?: string;
  icon: React.ReactNode;
  subtitle: string;
  description: string;
  tagTheme?: string;
  questions: { q: string; a: string }[];
};

const CATEGORIES: PKCategory[] = [
  {
    id: "pertanyaan_1",
    tags: ["10 soal", "Mudah"],
    pkClass: "pk-card-krem",
    gridColor: "pk-card-krem",
    headerColor: "bg-[#b45309] dark:bg-[#92400e]",
    textColor: "text-amber-950 dark:text-amber-950",
    icon: <HelpCircle className="w-16 h-16 absolute -bottom-4 -right-4 opacity-15 text-amber-950" />,
    tagTheme: "bg-amber-950/15 text-amber-950 dark:text-amber-950 font-bold",
    ...PK_BY_ID["pertanyaan_1"]
  },
  {
    id: "pertanyaan_2",
    tags: ["10 soal", "Lanjutan"],
    pkClass: "pk-card-ungu",
    gridColor: "pk-card-ungu",
    headerColor: "bg-purple-700 dark:bg-purple-800",
    icon: <Settings className="w-16 h-16 absolute -bottom-4 -right-4 opacity-20" />,
    tagTheme: "bg-white/20 text-white",
    ...PK_BY_ID["pertanyaan_2"]
  },
  {
    id: "cintai_ususmu",
    tags: ["Edukasi", "Kesehatan"],
    pkClass: "pk-card-merah",
    gridColor: "pk-card-merah",
    headerColor: "bg-red-700 dark:bg-red-800",
    icon: <Heart className="w-16 h-16 absolute -bottom-4 -right-4 opacity-20" />,
    tagTheme: "bg-white/20 text-white",
    ...PK_BY_ID["cintai_ususmu"]
  },
  {
    id: "pertanyaan_tambahan",
    tags: ["Bonus", "Senin"],
    pkClass: "pk-card-coklat",
    gridColor: "pk-card-coklat",
    headerColor: "bg-[#8f5e38] dark:bg-[#6b4223]",
    icon: <Plus className="w-20 h-20 absolute -bottom-4 -right-4 opacity-20" />,
    tagTheme: "bg-white/20 text-white",
    ...PK_BY_ID["pertanyaan_tambahan"]
  },
  {
    id: "yakult_light",
    tags: ["Rendah gula"],
    pkClass: "pk-card-biru",
    gridColor: "pk-card-biru",
    headerColor: "bg-blue-700 dark:bg-blue-800",
    icon: <Sun className="w-16 h-16 absolute -bottom-4 -right-4 opacity-20" />,
    tagTheme: "bg-white/20 text-white",
    ...PK_BY_ID["yakult_light"]
  },
  {
    id: "yakult_mangga",
    tags: ["Baru"],
    pkClass: "pk-card-kuning",
    gridColor: "pk-card-kuning",
    headerColor: "bg-amber-600 dark:bg-amber-700",
    textColor: "text-neutral-950",
    icon: <Droplet className="w-16 h-16 absolute -bottom-4 -right-4 opacity-20 text-neutral-950" />,
    tagTheme: "bg-black/15 text-neutral-950 font-bold",
    ...PK_BY_ID["yakult_mangga"]
  },
  {
    id: "yakult_stroberi",
    tags: ["Baru", "Flip Card"],
    pkClass: "pk-card-pink",
    gridColor: "pk-card-pink",
    headerColor: "bg-pink-600 dark:bg-pink-700",
    icon: <Star className="w-16 h-16 absolute -bottom-4 -right-4 opacity-20" />,
    tagTheme: "bg-white/20 text-white",
    ...PK_BY_ID["yakult_stroberi"]
  },
  {
    id: "edukasi_probiotik",
    tags: ["Flashcard", "6 soal"],
    pkClass: "pk-card-hijau",
    gridColor: "pk-card-hijau",
    headerColor: "bg-emerald-700 dark:bg-emerald-800",
    icon: <BookOpen className="w-16 h-16 absolute -bottom-4 -right-4 opacity-20" />,
    tagTheme: "bg-white/20 text-white",
    ...PK_BY_ID["edukasi_probiotik"]
  }
];

export default function ProductKnowledgeView({ theme, onBack }: { theme?: string, onBack?: () => void }) {
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const activeCategory = CATEGORIES.find(c => c.id === selectedCategory);

  if (activeCategory) {
    return (
      <div className="flex flex-col h-full bg-neutral-50 dark:bg-neutral-950 relative z-0">
        {/* Header */}
        <div className={`p-6 ${activeCategory.headerColor} text-white flex-shrink-0 relative overflow-hidden shadow-md`}>
          <div className="absolute right-0 top-0 opacity-10 scale-150 transform translate-x-4 -translate-y-4">
            {activeCategory.icon}
          </div>
          <div className="flex items-center gap-4 relative z-10">
            <button onClick={() => { setSelectedCategory(null); setExpandedId(null); }} className="p-2 hover:bg-white/20 rounded-full transition-colors -ml-2 cursor-pointer">
              <ArrowLeft className="w-6 h-6" />
            </button>
            <h1 className="text-xl font-bold">{activeCategory.title}</h1>
          </div>
          <div className="mt-6 relative z-10">
            <div className="inline-block bg-white/20 backdrop-blur-sm px-3 py-1 rounded-full text-xs font-semibold mb-3">
              {activeCategory.tags.join(" • ")}
            </div>
            <h2 className="text-2xl font-bold mb-1">{activeCategory.subtitle}</h2>
            <p className="text-white/80 text-sm">{activeCategory.description}</p>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 pb-32">
          <div className="space-y-3 max-w-lg md:max-w-none mx-auto">
            {activeCategory.questions.map((q, idx) => {
              const isExpanded = expandedId === idx;
              
              const numColors = [
                "text-blue-600 bg-blue-100 dark:bg-blue-950/60 dark:text-blue-400",
                "text-sky-600 bg-sky-100 dark:bg-sky-950/60 dark:text-sky-400",
                "text-emerald-600 bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-400",
                "text-purple-600 bg-purple-100 dark:bg-purple-950/60 dark:text-purple-400",
                "text-amber-600 bg-amber-100 dark:bg-amber-950/60 dark:text-amber-400",
                "text-teal-600 bg-teal-100 dark:bg-teal-950/60 dark:text-teal-400",
                "text-indigo-600 bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-400",
                "text-rose-600 bg-rose-100 dark:bg-rose-950/60 dark:text-rose-400",
              ];
              const badgeColor = numColors[idx % numColors.length];

              return (
                <div key={idx} className="bg-white dark:bg-neutral-900 rounded-xl shadow-sm border border-neutral-200/80 dark:border-neutral-800 overflow-hidden transition-all duration-200">
                  <button 
                    onClick={() => setExpandedId(isExpanded ? null : idx)}
                    className="w-full text-left p-4 flex items-start gap-3 focus:outline-none cursor-pointer"
                  >
                    <div className={`w-8 h-8 rounded-lg ${badgeColor} flex items-center justify-center font-bold font-mono tabular-nums text-sm shrink-0`}>
                      {idx + 1}
                    </div>
                    <div className="flex-1 pt-1">
                      <p className="font-semibold text-neutral-800 dark:text-neutral-100 text-[15px] pr-2">{q.q}</p>
                    </div>
                    <div className="shrink-0 pt-1">
                      {isExpanded ? (
                        <div className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                          <ChevronUp className="w-4 h-4" />
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-400 flex items-center justify-center">
                          <ChevronDown className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                  </button>
                  {isExpanded && (
                    <div className="px-4 pb-4 pt-1">
                      <div className="pl-11 relative">
                        <div className="absolute left-4 top-0 bottom-0 w-0.5 bg-brand-500 rounded-full" />
                        <p className="text-neutral-600 dark:text-neutral-300 text-sm leading-relaxed whitespace-pre-wrap">
                          {q.a}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-neutral-50 dark:bg-neutral-950 relative z-0">
      <div className="bg-brand-900 dark:bg-brand-950 border-b border-brand-800 text-white p-4 md:p-5 flex items-center gap-3 shadow-md flex-shrink-0">
        {onBack && (
          <button onClick={onBack} className="p-2 hover:bg-white/10 rounded-full transition-colors -ml-2 cursor-pointer">
            <ArrowLeft className="w-6 h-6" />
          </button>
        )}
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-sky-300" />
          <h1 className="text-lg font-bold tracking-wide uppercase">Product Knowledge</h1>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 pb-32">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4 max-w-lg md:max-w-none mx-auto">
          {CATEGORIES.map((c) => (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedCategory(c.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedCategory(c.id);
                }
              }}
              className={`${c.pkClass} rounded-2xl p-4 text-left relative overflow-hidden shadow-sm hover:shadow-lg hover:scale-[1.02] transition-all aspect-[5/4] md:aspect-[4/3] flex flex-col justify-center focus:outline-none cursor-pointer select-none`}
            >
              {c.icon}
              <div className="relative z-10 flex-1 flex flex-col justify-center">
                <h3 className="pk-title font-bold text-[17px] md:text-[19px] leading-tight mb-3">
                  {c.title}
                </h3>
                <div className="flex flex-wrap gap-1.5 mt-auto">
                  {c.tags.map(tag => (
                    <span key={tag} className="pk-tag text-[10px] px-2 py-0.5 rounded-full font-bold">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
