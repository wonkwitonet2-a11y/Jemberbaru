import React, { useMemo, useState } from "react";
import {
  Target, Shirt, CalendarDays, Trophy, Flag, MapPin, Wallet, UserCog,
  Database, Archive, Monitor, Bot, Settings, ChevronRight, Search, Recycle,
} from "lucide-react";

// Pusat semua pengaturan admin. Setiap item membuka komponen yang SUDAH ADA (tidak ditulis ulang).
export type PengaturanItemId =
  | "target" | "jadwal_seragam" | "jadwal_kunjungan" | "kontes" | "konvensi" | "sesi_kerja"
  | "kompensasi" | "profil_yl" | "rekap" | "tukar_botol" | "arsip" | "presentasi" | "tanya_ai" | "umum";

interface Item {
  id: PengaturanItemId;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const PENGATURAN_ITEMS: Item[] = [
  { id: "target", label: "Target", desc: "Target harian TKU dan YL, pembanding bulan & tahun lalu", icon: Target },
  { id: "jadwal_seragam", label: "Jadwal Seragam", desc: "Atur seragam yang dipakai tiap tanggal", icon: Shirt },
  { id: "jadwal_kunjungan", label: "Jadwal Kunjungan", desc: "Tanggal kunjungan tiap YL (ganjil, genap, center)", icon: CalendarDays },
  { id: "kontes", label: "Kontes", desc: "Pengaturan dan hasil kontes YL", icon: Trophy },
  { id: "konvensi", label: "Konvensi", desc: "Syarat lulus tahunan & status YL", icon: Flag },
  { id: "sesi_kerja", label: "Sesi Kerja YL", desc: "Sesi kerja dan jejak perjalanan YL", icon: MapPin },
  { id: "kompensasi", label: "Kompensasi & Harga Setoran", desc: "Rumus kompensasi, harga setoran, estimasi per YL", icon: Wallet },
  { id: "profil_yl", label: "Profil & Status YL", desc: "Data, PIN, dan status aktif Yakult Lady", icon: UserCog },
  { id: "rekap", label: "Rekap (PLG PJL, RRK, KP)", desc: "Pelanggan, penjualan, dan rekap kunjungan", icon: Database },
  { id: "tukar_botol", label: "Pelanggan Tukar Botol", desc: "Penukaran botol dari aplikasi TB: nama, tanggal, jumlah, total bulanan", icon: Recycle },
  { id: "arsip", label: "Arsip", desc: "Arsip bulanan dan tahunan", icon: Archive },
  { id: "presentasi", label: "Presentasi", desc: "Alat presentasi dan slide", icon: Monitor },
  { id: "tanya_ai", label: "Tanya AI", desc: "Asisten AI untuk analisa data", icon: Bot },
  { id: "umum", label: "Pengaturan Umum", desc: "Supabase, motivasi harian, branding, reset, backup", icon: Settings },
];

export function PengaturanHub({ onOpen }: { onOpen: (id: PengaturanItemId) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? PENGATURAN_ITEMS.filter((i) => (i.label + " " + i.desc).toLowerCase().includes(k)) : PENGATURAN_ITEMS;
  }, [q]);

  return (
    <div className="space-y-2 max-w-3xl mx-auto w-full">
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cari pengaturan"
          aria-label="Cari pengaturan"
          className="w-full pl-9 pr-3 py-2 text-sm rounded-xl bg-[var(--bg-inset)] border border-[var(--line)] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40"
        />
      </div>

      <div className="bd-card overflow-hidden divide-y divide-[var(--line)]">
        {list.map((it) => {
          const Icon = it.icon;
          return (
            <button
              key={it.id}
              type="button"
              onClick={() => onOpen(it.id)}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-left cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800/70 transition-colors"
            >
              <span className="w-9 h-9 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/50 flex items-center justify-center">
                <Icon className="w-[18px] h-[18px] text-brand-600 dark:text-brand-400" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate">{it.label}</span>
                <span className="block text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{it.desc}</span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-neutral-400" />
            </button>
          );
        })}
        {list.length === 0 && <div className="px-3 py-6 text-center text-xs text-neutral-500 dark:text-neutral-400">Tidak ada pengaturan yang cocok.</div>}
      </div>
    </div>
  );
}
