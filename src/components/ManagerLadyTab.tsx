import { MenuTitleIcon } from "./AppSidebar";
import React from "react";
import { YlProfileRow } from "./YlProfileRow";

interface ManagerLadyTabProps {
  ylList: any[];
  setYlList: React.Dispatch<React.SetStateAction<any[]>>;
  handleSaveYlList: (listToSave?: any[]) => void | Promise<void>;
  handleDeleteYl: (idx: number) => void | Promise<void>;
  handleAddYl: () => void | Promise<void>;
  newYlArea: string;
  setNewYlArea: (val: string) => void;
  newYlKode: string;
  setNewYlKode: (val: string) => void;
  newYlNama: string;
  setNewYlNama: (val: string) => void;
  newYlTanggalMasuk: string;
  setNewYlTanggalMasuk: (val: string) => void;
  newYlPin: string;
  setNewYlPin: (val: string) => void;
  newYlNik: string;
  setNewYlNik: (val: string) => void;
  newYlTglLahir: string;
  setNewYlTglLahir: (val: string) => void;
  ylSavedMsg: string | null;
  newYlNoHP?: string;
  setNewYlNoHP?: (val: string) => void;
  newYlAlamat?: string;
  setNewYlAlamat?: (val: string) => void;
}

function ManagerLadyTabInner({
  ylList,
  setYlList,
  handleSaveYlList,
  handleDeleteYl,
  handleAddYl,
  newYlArea,
  setNewYlArea,
  newYlKode,
  setNewYlKode,
  newYlNama,
  setNewYlNama,
  newYlTanggalMasuk,
  setNewYlTanggalMasuk,
  newYlPin,
  setNewYlPin,
  newYlNik,
  setNewYlNik,
  newYlTglLahir,
  setNewYlTglLahir,
  ylSavedMsg,
}: ManagerLadyTabProps) {
  return (
    <div className="space-y-6">
      {/* KELOLA PROFIL & STATUS YL */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl p-4 border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-bold text-neutral-900 dark:text-white uppercase tracking-wider">
              <span className="inline-flex items-center gap-1.5"><MenuTitleIcon id="lady" className="w-4 h-4 text-brand-600 dark:text-brand-400" />Kelola Profil & Status Yakult Lady (YL)</span>
            </h2>
            <p className="text-[10px] text-neutral-500 dark:text-neutral-400 leading-relaxed font-bold">
              Kelola nama lengkap, PIN login, status keaktifan/resign, serta pendaftaran YL baru. Tombol Hapus akan menghapus YL secara permanen dari seluruh sistem.
            </p>
          </div>
          <span className="text-[10px] font-bold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 px-2.5 py-1 rounded-lg border border-brand-200 dark:border-brand-800">
            Total: {ylList.length} YL ({ylList.filter((y) => y.status !== "Resign").length} Aktif)
          </span>
        </div>

        {/* Table of YLs */}
        <div className="overflow-x-auto max-h-[480px] overflow-y-auto border-2 border-neutral-300 dark:border-neutral-700 rounded-xl bg-white dark:bg-neutral-900 shadow-sm">
          <table className="w-full text-left text-xs border-collapse min-w-[850px]">
            <thead>
              <tr className="bg-neutral-900 dark:bg-neutral-950 text-neutral-100 font-bold uppercase text-xs sticky top-0 z-10 border-b-2 border-neutral-800 divide-x divide-neutral-700">
                <th className="p-3 w-20 text-center">Area</th>
                <th className="p-3 w-28">Kode YL</th>
                <th className="p-3 min-w-[240px] w-72">Nama Lengkap YL</th>
                <th className="p-3 text-center min-w-[140px]">Tanggal Masuk</th>
                <th className="p-3 text-center min-w-[100px]">PIN Login</th>
                <th className="p-3 text-center min-w-[100px]">NIK</th>
                <th className="p-3 text-center min-w-[100px]">Tgl Lahir</th>
                <th className="p-3 text-center min-w-[100px]">Status</th>
                <th className="p-3 text-right min-w-[160px]">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 font-bold">
              {ylList.map((yl: any, idx) => (
                <YlProfileRow
                  key={idx}
                  yl={yl}
                  idx={idx}
                  ylList={ylList}
                  setYlList={setYlList}
                  handleSaveYlList={handleSaveYlList}
                  handleDeleteYl={handleDeleteYl}
                />
              ))}
            </tbody>
          </table>
        </div>

        {/* Form Input / Mendaftar YL Baru */}
        <div className="bg-neutral-50 dark:bg-neutral-800/40 p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-3 shadow-sm">
          <span className="text-[11px] font-bold text-neutral-900 dark:text-neutral-100 uppercase tracking-wider block">
            ➕ Mendaftar Yakult Lady (YL) Baru
          </span>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-8 gap-2.5 items-end [&>*]:min-w-0">
            <div>
              <label className="text-[10px] font-bold text-neutral-600 dark:text-neutral-400 block mb-1">Area</label>
              <input
                type="text"
                placeholder="mis: 211"
                value={newYlArea}
                onChange={(e) => setNewYlArea(e.target.value)}
                className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-neutral-600 dark:text-neutral-400 block mb-1">Kode YL</label>
              <input
                type="text"
                placeholder="mis: YL-211"
                value={newYlKode}
                onChange={(e) => setNewYlKode(e.target.value)}
                className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:border-emerald-500 font-mono"
              />
            </div>
            <div className="col-span-1">
              <label className="text-[10px] font-bold text-neutral-600 dark:text-neutral-400 block mb-1">Nama YL</label>
              <input
                type="text"
                placeholder="mis: Rahmawati"
                value={newYlNama}
                onChange={(e) => setNewYlNama(e.target.value)}
                className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 block mb-1 flex items-center gap-1">
                <span>📅 Tgl Masuk</span>
              </label>
              <div className="relative">
                <input
                  type="date"
                  value={newYlTanggalMasuk}
                  onChange={(e) => setNewYlTanggalMasuk(e.target.value)}
                  className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 focus:border-emerald-500 cursor-pointer min-h-[36px]"
                  style={{ colorScheme: "light" }}
                />
                {!newYlTanggalMasuk && (
                  <span className="absolute left-2.5 right-8 top-2.5 text-xs text-neutral-400 font-bold pointer-events-none select-none flex items-center gap-1 whitespace-nowrap overflow-hidden text-ellipsis">
                    <span>Pilih Tanggal (YYYY-MM-DD)</span>
                  </span>
                )}
              </div>
            </div>
            <div>
              <label className="text-[10px] font-bold text-neutral-600 dark:text-neutral-400 block mb-1">PIN Login</label>
              <input
                type="text"
                placeholder="mis: 211"
                value={newYlPin}
                onChange={(e) => setNewYlPin(e.target.value)}
                className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:border-emerald-500 font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-neutral-600 dark:text-neutral-400 block mb-1">NIK (opsional)</label>
              <input
                type="text"
                placeholder="350xxx"
                value={newYlNik}
                onChange={(e) => setNewYlNik(e.target.value)}
                className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 block mb-1 flex items-center gap-1">
                <span>🎂 Tgl Lahir</span>
              </label>
              <div className="relative">
                <input
                  type="date"
                  value={newYlTglLahir}
                  onChange={(e) => setNewYlTglLahir(e.target.value)}
                  className="w-full p-2 bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs font-bold outline-none text-neutral-900 dark:text-neutral-100 focus:border-emerald-500 cursor-pointer min-h-[36px]"
                  style={{ colorScheme: "light" }}
                />
                {!newYlTglLahir && (
                  <span className="absolute left-2.5 right-8 top-2.5 text-xs text-neutral-400 font-bold pointer-events-none select-none flex items-center gap-1 whitespace-nowrap overflow-hidden text-ellipsis">
                    <span>Pilih Tanggal (YYYY-MM-DD)</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            onClick={handleAddYl}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2.5 rounded-xl transition-all shadow cursor-pointer flex items-center justify-center gap-1.5"
          >
            💾 Simpan Pendaftaran YL Baru
          </button>
        </div>

        <button
          onClick={() => handleSaveYlList(ylList)}
          className="w-full bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs py-2.5 rounded-xl transition-all cursor-pointer shadow-md shadow-brand-900/20 flex items-center justify-center gap-1.5"
        >
          💾 Simpan Perubahan Table Profil YL & PIN
        </button>
        {ylSavedMsg && (
          <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-[11px] font-bold text-emerald-700 dark:text-emerald-300 text-center animate-pulse">
            {ylSavedMsg}
          </div>
        )}
      </div>
    </div>
  );
}

export const ManagerLadyTab = React.memo(ManagerLadyTabInner);
