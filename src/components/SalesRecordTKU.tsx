import { bbColorClass } from "../utils/numberFormat";
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Save, Plus, ChevronDown, ChevronRight, ClipboardCheck, Download, X } from 'lucide-react';
import { saveToSupabase, loadFromSupabase } from '../lib/supabaseClient';
import { lookupPreviousYearData } from '../lib/historicalArchiveLookup';
import { cleanYlName } from '../types';
import {
  SALES_RECORD_MONTHS,
  SALES_RECORD_MONTH_LABELS,
  SEED_DATA_2026,
  isEmptySalesRecordMonth,
  mergeRemoteSalesRecordIntoLocal,
  applySalesRecordAutoCalculations,
  extractSalesRecordFieldsFromArchive,
  applyArchiveFieldsToSalesRecord,
  syncSalesRecordFromArchive,
  createEmptySalesRecordMonth,
  createInitialSalesRecordForYear,
} from '../lib/salesRecordSync';

export { SEED_DATA_2026 };

const MONTHS = SALES_RECORD_MONTHS;
const MONTH_LABELS = SALES_RECORD_MONTH_LABELS;

export default function SalesRecordTKU({ defaultYear, defaultMonthIndex }: { defaultYear?: string, defaultMonthIndex?: number }) {
  const [data, setData] = useState<any>(null);
  const [selectedYear, setSelectedYear] = useState<string>(defaultYear || "2026");
  const [selectedMonthIndex, setSelectedMonthIndex] = useState<number>(defaultMonthIndex ?? 0);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [showRekapRataModal, setShowRekapRataModal] = useState(false);
  const [editData, setEditData] = useState<any>(null);
  const [expandedYLs, setExpandedYLs] = useState<Record<number, boolean>>({});
  const [isFetchingArchive, setIsFetchingArchive] = useState(false);
  const autoFilledYmRef = useRef<string>("");

  const toggleExpandYL = (idx: number) => {
    setExpandedYLs(prev => ({ ...prev, [idx]: !prev[idx] }));
  };

  // Initialize data
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        const localData = localStorage.getItem(`sales_record_tku_${selectedYear}`);
        if (localData) {
          let parsed = JSON.parse(localData);
          // Migration: if area codes are 1-10, change to 201-210
          if (parsed && parsed.perYL && parsed.perYL.length > 0) {
            let migrated = false;
            parsed.perYL = parsed.perYL.map((yl: any) => {
              if (['1','2','3','4','5','6','7','8','9','10'].includes(String(yl.area))) {
                migrated = true;
                return { ...yl, area: String(200 + parseInt(yl.area)) };
              }
              return yl;
            });

            // Periksa & sinkronkan data bulanan yang rusak atau belum terisi
            if (parsed.bulanan) {
              const SEED_MONTHS = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu'];
              SEED_MONTHS.forEach((mKey) => {
                let md = parsed.bulanan[mKey];
                if (!md && (SEED_DATA_2026.bulanan as any)[mKey]) {
                  parsed.bulanan[mKey] = JSON.parse(JSON.stringify((SEED_DATA_2026.bulanan as any)[mKey]));
                  md = parsed.bulanan[mKey];
                  migrated = true;
                }
                if (md) {
                  // Hitung ulang kondisi strata YL berdasarkan data penjualan per-YL
                  let kurang250 = 0, r250_279 = 0, r280_299 = 0, r300_329 = 0, r330_349 = 0, lebih350 = 0;
                  let countSales = 0;
                  parsed.perYL.forEach((yl: any) => {
                    const val = Number(yl.penjualan?.[mKey]) || 0;
                    if (val > 0) {
                      countSales++;
                      const rataYl = val > 1000 ? Math.round(val / (md.jwp ? Math.round(md.jwp / 10) : 31)) : Math.round(val);
                      if (rataYl < 250) kurang250++;
                      else if (rataYl <= 279) r250_279++;
                      else if (rataYl <= 299) r280_299++;
                      else if (rataYl <= 329) r300_329++;
                      else if (rataYl <= 349) r330_349++;
                      else lebih350++;
                    }
                  });

                  if (countSales > 0 && (!md.kondisiYL || md.kondisiYL.kurang250 === 10 || md.kondisiYL._manuallyEdited !== true)) {
                    md.kondisiYL = {
                      propaganda: Number(md.kondisiYL?.propaganda) || 0,
                      kurang250,
                      r250_279,
                      r280_299,
                      r300_329,
                      r330_349,
                      lebih350,
                      persenYLKurang250: Number(((kurang250 / (parsed.jumlahYL || 10)) * 100).toFixed(1))
                    };
                    migrated = true;
                  }

                  // Default data potensi area jika belum ada
                  if (mKey === 'agu' && (!md.kondisiPotensi || (Number(md.kondisiPotensi.persenPJLRumah) === 0 && Number(md.kondisiPotensi.persenPJLToko) === 0))) {
                    md.kondisiPotensi = { persenPJLRumah: 52.3, persenPJLToko: 8.0 };
                    md.jumlahArea = 10;
                    md.persenAreaTercover = 100.0;
                    migrated = true;
                  }
                }
              });
            }

            if (migrated) {
              // Migrasi hanya disimpan lokal. JANGAN tulis ke Supabase di sini: cache lokal bisa basi
              // (bulan Sep-Nov masih kosong) dan akan menimpa data bulan yang sudah tersimpan di Supabase.
              localStorage.setItem(`sales_record_tku_${selectedYear}`, JSON.stringify(parsed));
            }
          }
          setData(parsed);
          // Sinkron latar belakang: ambil dari Supabase, isi bulan yang masih kosong di cache lokal.
          try {
            const remote = await loadFromSupabase<any>(`sales_record_tku_${selectedYear}`);
            if (remote && remote.tahun) {
              const m = mergeRemoteSalesRecordIntoLocal(parsed, remote);
              if (m.changed) {
                setData(m.value);
                localStorage.setItem(`sales_record_tku_${selectedYear}`, JSON.stringify(m.value));
              }
            }
          } catch (e) {
            console.warn("Gagal sinkron Record TKU dari Supabase:", e);
          }
        } else {
          // fetch from supabase
          const res = await loadFromSupabase<any>(`sales_record_tku_${selectedYear}`);
          if (res && res.tahun) {
            setData(res);
            localStorage.setItem(`sales_record_tku_${selectedYear}`, JSON.stringify(res));
          } else {
            // Seed
            if (selectedYear === "2026") {
              setData(SEED_DATA_2026);
              await saveToSupabase(`sales_record_tku_2026`, SEED_DATA_2026);
              localStorage.setItem(`sales_record_tku_2026`, JSON.stringify(SEED_DATA_2026));
            } else {
              setData(null);
            }
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        setIsLoading(false);
      }
    };
    fetchData();
  }, [selectedYear]);

  // Dengarkan pembaruan otomatis saat Tutup Bulan / Arsip disimpan
  useEffect(() => {
    const onUpdated = (e: Event) => {
      if (isEditing) return;
      const detail = (e as CustomEvent)?.detail;
      if (detail?.year && String(detail.year) !== String(selectedYear)) return;
      try {
        const localRaw = localStorage.getItem(`sales_record_tku_${selectedYear}`);
        if (localRaw) {
          const parsed = JSON.parse(localRaw);
          if (parsed && parsed.bulanan) setData(parsed);
        }
      } catch {}
    };
    window.addEventListener("sales_record_updated", onUpdated);
    return () => window.removeEventListener("sales_record_updated", onUpdated);
  }, [selectedYear, isEditing]);

  // Hormati defaultMonthIndex jika dibuka dari menu Arsip; jika kosong, auto-sync sekali dari arsip bulan tsb
  useEffect(() => {
    if (defaultMonthIndex === undefined && !isEditing && data && data.bulanan) {
      let latestIndex = 0;
      for (let i = 11; i >= 0; i--) {
        if (data.bulanan[MONTHS[i]] !== null) {
          latestIndex = i;
          break;
        }
      }
      setSelectedMonthIndex(latestIndex);
    }
  }, [data, isEditing, defaultMonthIndex]);

  useEffect(() => {
    if (isLoading || isEditing || defaultMonthIndex === undefined) return;
    const mKey = MONTHS[defaultMonthIndex];
    if (!mKey) return;
    const curMonth = data?.bulanan?.[mKey];
    if (!isEmptySalesRecordMonth(curMonth)) return;

    const mPad = String(defaultMonthIndex + 1).padStart(2, "0");
    const ymStr = `${selectedYear}-${mPad}`;
    if (autoFilledYmRef.current === ymStr) return;
    autoFilledYmRef.current = ymStr;

    let cancelled = false;
    const autoFillFromArchive = async () => {
      try {
        let snapshot: any = null;
        const archiveKey = `monthly_archive_${ymStr}`;
        try {
          const localArc = localStorage.getItem(archiveKey);
          if (localArc) {
            const parsed = JSON.parse(localArc);
            if (parsed && (parsed.dashboardData || parsed.summaryData || parsed.rata2Data)) {
              snapshot = parsed;
            }
          }
        } catch {}

        if (!snapshot) {
          const remoteArc = await loadFromSupabase<any>(archiveKey);
          if (remoteArc) {
            const raw = (remoteArc as any).data || remoteArc;
            if (raw && (raw.dashboardData || raw.summaryData || raw.rata2Data)) {
              snapshot = raw;
            }
          }
        }

        if (!snapshot || cancelled) return;
        const res = await syncSalesRecordFromArchive({
          monthKey: ymStr,
          snapshot,
          ylList: snapshot.ylList,
          allowOverwrite: false,
        });
        if (!cancelled && res.ok) {
          const updatedRaw = localStorage.getItem(`sales_record_tku_${selectedYear}`);
          if (updatedRaw) {
            setData(JSON.parse(updatedRaw));
          }
        }
      } catch (err) {
        console.warn("Gagal auto-fill Sales Record dari arsip:", err);
      }
    };
    autoFillFromArchive();
    return () => {
      cancelled = true;
    };
  }, [isLoading, isEditing, defaultMonthIndex, selectedYear, data]);

  const activeMonthKey = MONTHS[selectedMonthIndex];
  const activeMonthLabel = MONTH_LABELS[selectedMonthIndex];

  const handleEditModeToggle = () => {
    if (isEditing) {
      setIsEditing(false);
      setEditData(null);
    } else {
      setIsEditing(true);
      const newData = JSON.parse(JSON.stringify(data || createInitialSalesRecordForYear(selectedYear)));
      if (!newData.bulanan) newData.bulanan = {};
      if (!newData.bulanan[activeMonthKey]) {
        newData.bulanan[activeMonthKey] = createEmptySalesRecordMonth();
      }
      setEditData(newData);
    }
  };

  const handleFetchFromCurrentArchive = async () => {
    if (!isEditing) {
      alert("Silakan klik 'Edit / Isi Bulan' terlebih dahulu untuk mengaktifkan mode pengisian data.");
      return;
    }

    setIsFetchingArchive(true);
    try {
      const monthNum = selectedMonthIndex + 1;
      const mPad = String(monthNum).padStart(2, "0");
      const ymStr = `${selectedYear}-${mPad}`;
      const archiveKey = `monthly_archive_${ymStr}`;

      let snapshot: any = null;
      let sourceName = "";

      const localArc = localStorage.getItem(archiveKey);
      if (localArc) {
        try {
          const parsed = JSON.parse(localArc);
          if (parsed && (parsed.dashboardData || parsed.summaryData)) {
            snapshot = parsed;
            sourceName = `Arsip Snapshot Lokal (${archiveKey})`;
          }
        } catch {}
      }

      if (!snapshot) {
        try {
          const remoteArc = await loadFromSupabase<any>(archiveKey);
          if (remoteArc) {
            const raw = (remoteArc as any).data || remoteArc;
            if (raw && (raw.dashboardData || raw.summaryData)) {
              snapshot = raw;
              sourceName = `Arsip Snapshot Supabase (${archiveKey})`;
            }
          }
        } catch (err) {
          console.warn("Gagal cek snapshot arsip Supabase:", err);
        }
      }

      let dashboardData: any = null;
      let planMap: any = null;

      if (snapshot) {
        dashboardData = snapshot.dashboardData || snapshot.summaryData;
        planMap = snapshot.breakdownPlanMap || snapshot.breakdownPlan || null;
      }

      if (!dashboardData) {
        sourceName = `Data Live Operasional (/api/getDashboardDP1?month=${ymStr})`;
        try {
          const dashRes = await fetch(`/api/getDashboardDP1?month=${ymStr}`);
          if (dashRes.ok) {
            dashboardData = await dashRes.json();
          }
        } catch (e) {
          console.error("Gagal fetch /api/getDashboardDP1:", e);
        }

        try {
          const planRes = await fetch(`/api/getBreakdownPlan?month=${ymStr}`);
          if (planRes.ok) {
            const planJson = await planRes.json();
            planMap = planJson.breakdownPlan || planJson.breakdownPlanMap || null;
          }
        } catch (e) {
          console.error("Gagal fetch /api/getBreakdownPlan:", e);
        }
      }

      if (!dashboardData && !snapshot?.rata2Data?.rows?.length) {
        alert(`❌ Tidak ditemukan data arsip tersimpan maupun data live untuk bulan ${MONTH_LABELS[selectedMonthIndex]} ${selectedYear}.`);
        setIsFetchingArchive(false);
        return;
      }

      let prevYearLookup: any = null;
      try {
        prevYearLookup = await lookupPreviousYearData(selectedYear, selectedMonthIndex);
      } catch (err) {
        console.warn("Lookup prev year data warning:", err);
      }

      const extracted = extractSalesRecordFieldsFromArchive({
        snapshot,
        dashboardData,
        planMap,
        prevYearLookup,
      });
      const { incomingFields, perYlEntries, pembagiVal } = extracted;

      const curMD = editData?.bulanan?.[activeMonthKey] || {};
      const fieldLabels: Record<string, string> = {
        kolomPembagi: "Kolom Pembagi",
        akmPenjualan: "AKM Penjualan",
        ratarataPenjualanYL: "Rata2 Penjualan YL",
        salesPerYL: "Sales/YL",
        jwp: "JWP",
        ratarataYO: "Rata2 YO",
        ratarataOM: "Rata2 OM",
        ratarataOS: "Rata2 OS",
        ratarataYT: "Rata2 YT",
        akmKembaliBotol: "AKM Kembali Botol",
        targetRataRataPenjualan: "Target Rata2 Penjualan",
        targetYO: "Target YO",
        targetOM: "Target OM",
        targetOS: "Target OS",
        targetYT: "Target YT",
        ratarataPenjualanTahunLalu: "Rata2 Pjl Thn Lalu",
        ratarataYOTahunLalu: "Rata2 YO Thn Lalu",
        ratarataOMTahunLalu: "Rata2 OM Thn Lalu",
        ratarataOSTahunLalu: "Rata2 OS Thn Lalu",
        ratarataYTTahunLalu: "Rata2 YT Thn Lalu",
        salesPerYLTahunLalu: "Sales/YL Thn Lalu",
      };

      const conflicts: string[] = [];
      Object.entries(incomingFields).forEach(([k, newVal]) => {
        if (typeof newVal === "object" && newVal !== null) return;
        const curVal = curMD[k];
        if (
          curVal !== undefined &&
          curVal !== null &&
          Number(curVal) !== 0 &&
          Number(curVal) !== newVal &&
          newVal !== 0
        ) {
          const lbl = fieldLabels[k] || k;
          conflicts.push(`${lbl}: saat ini ${Number(curVal).toLocaleString("id-ID")}, arsip ${newVal.toLocaleString("id-ID")}`);
        }
      });

      let perYlConflictCount = 0;
      perYlEntries.forEach(([areaKey, ylInfo]: [string, any]) => {
        const targetAreaStr = String(areaKey || ylInfo?.area || "").trim();
        const targetNamaStr = cleanYlName(String(ylInfo?.nama || "").trim()).toLowerCase();

        let ylIdx = editData?.perYL?.findIndex((yl: any) => String(yl.area).trim() === targetAreaStr);
        if (ylIdx === -1 && targetNamaStr) {
          ylIdx = editData?.perYL?.findIndex((yl: any) => cleanYlName(String(yl.nama || "").trim()).toLowerCase() === targetNamaStr);
        }
        if (ylIdx === -1 && targetAreaStr) {
          ylIdx = editData?.perYL?.findIndex((yl: any) => {
            const a1 = parseInt(String(yl.area).replace(/\D/g, "")) || 0;
            const a2 = parseInt(targetAreaStr.replace(/\D/g, "")) || 0;
            return a1 > 0 && a2 > 0 && (a1 === a2 || (a1 > 200 && a1 - 200 === a2) || (a2 > 200 && a2 - 200 === a1));
          });
        }

        if (ylIdx !== undefined && ylIdx >= 0) {
          const curYl = editData?.perYL?.[ylIdx];
          const curPjl = curYl?.penjualan?.[activeMonthKey];
          const rawRata2 = Number(ylInfo?.rata2) || 0;
          const rawAkm = Number(ylInfo?.akumulasi) || 0;
          const newPjl = rawRata2 > 0 ? Number(rawRata2.toFixed(2)) : pembagiVal > 0 ? Number((rawAkm / pembagiVal).toFixed(2)) : 0;
          if (curPjl !== undefined && curPjl !== null && Number(curPjl) !== 0 && Number(curPjl) !== newPjl && newPjl !== 0) {
            perYlConflictCount++;
          }
        }
      });

      let allowOverwrite = true;
      const totalConflicts = conflicts.length + perYlConflictCount;
      if (totalConflicts > 0) {
        const msg =
          `⚠️ Perhatian: Ditemukan ${totalConflicts} field yang sudah berisi angka non-nol dan berbeda dari data arsip:\n\n` +
          conflicts.slice(0, 6).map((c) => `• ${c}`).join("\n") +
          (conflicts.length > 6 ? `\n• ...dan ${conflicts.length - 6} field lainnya` : "") +
          (perYlConflictCount > 0 ? `\n• Termasuk ${perYlConflictCount} data penjualan YL yang berbeda` : "") +
          `\n\nApakah Anda ingin MENIMPA data yang sudah ada dengan data dari arsip?\n\n` +
          `• Klik [OK] untuk MENIMPA semua field dengan data arsip/live.\n` +
          `• Klik [Cancel] untuk HANYA MENGISI field yang masih KOSONG atau bernilai 0.`;
        allowOverwrite = window.confirm(msg);
      }

      let perYlFilledCount = 0;
      setEditData((prev: any) => {
        const applied = applyArchiveFieldsToSalesRecord(prev, selectedYear, selectedMonthIndex, extracted, { allowOverwrite });
        perYlFilledCount = applied.perYlFilledCount;
        return applied.record;
      });

      const summaryLines = [
        `✅ Berhasil menarik data bulan ${MONTH_LABELS[selectedMonthIndex]} ${selectedYear}!`,
        ``,
        `📌 Sumber Data: ${sourceName}`,
        `• Kolom Pembagi: ${incomingFields.kolomPembagi}`,
        `• AKM Penjualan: ${incomingFields.akmPenjualan.toLocaleString("id-ID")} btl`,
        `• Rata2 Penjualan: ${incomingFields.ratarataPenjualanYL.toLocaleString("id-ID")} btl/hari`,
        `• S/YL: ${incomingFields.salesPerYL.toLocaleString("id-ID")} btl`,
        `• JWP: ${incomingFields.jwp}`,
        `• Rata2 YO/OM/OS/YT: ${incomingFields.ratarataYO} / ${incomingFields.ratarataOM} / ${incomingFields.ratarataOS} / ${incomingFields.ratarataYT}`,
        `• AKM Kembali Botol: ${incomingFields.akmKembaliBotol.toLocaleString("id-ID")} btl`,
        `• Target Rata2 Penjualan: ${incomingFields.targetRataRataPenjualan.toLocaleString("id-ID")} btl/hari`,
        `• Target YO/OM/OS/YT: ${incomingFields.targetYO} / ${incomingFields.targetOM} / ${incomingFields.targetOS} / ${incomingFields.targetYT}`,
        `• Rata2 Thn Lalu (Total & Varian): ${incomingFields.ratarataPenjualanTahunLalu} (YO:${incomingFields.ratarataYOTahunLalu}, OM:${incomingFields.ratarataOMTahunLalu}, OS:${incomingFields.ratarataOSTahunLalu}, YT:${incomingFields.ratarataYTTahunLalu})`,
        `• S/YL Tahun Lalu: ${incomingFields.salesPerYLTahunLalu}`,
        `• Absensi (Jml YL / Frekuensi): ${incomingFields.absen.jumlahYL} / ${incomingFields.absen.frekuensi}`,
      ];
      summaryLines.push(`• Data Akumulasi & Rincian Per-YL: ${perYlFilledCount} Ibu YL berhasil dipetakan`);

      alert(summaryLines.join("\n"));
    } catch (err) {
      console.error("Gagal menarik data arsip bulan ini:", err);
      alert("❌ Terjadi kesalahan saat menarik data arsip bulan ini.");
    } finally {
      setIsFetchingArchive(false);
    }
  };

  const handleFetchRata2TahunLalu = async () => {
    try {
      const res = await lookupPreviousYearData(selectedYear, selectedMonthIndex);
      if (res && res.found && res.ratarataPenjualanTahunLalu > 0) {
        setEditData((prev: any) => {
          const newD = JSON.parse(JSON.stringify(prev));
          const md = newD.bulanan[activeMonthKey];
          md.ratarataPenjualanTahunLalu = res.ratarataPenjualanTahunLalu;
          md.salesPerYLTahunLalu = res.salesPerYLTahunLalu;
          if (res.ratarataYOTahunLalu) md.ratarataYOTahunLalu = res.ratarataYOTahunLalu;
          if (res.ratarataOMTahunLalu) md.ratarataOMTahunLalu = res.ratarataOMTahunLalu;
          if (res.ratarataOSTahunLalu) md.ratarataOSTahunLalu = res.ratarataOSTahunLalu;
          if (res.ratarataYTTahunLalu) md.ratarataYTTahunLalu = res.ratarataYTTahunLalu;
          
          if (md.ratarataPenjualanYL > 0 && md.ratarataPenjualanTahunLalu > 0) {
            md.persenTahunLalu = Number(((md.ratarataPenjualanYL / md.ratarataPenjualanTahunLalu) * 100).toFixed(2));
          }
          if (md.salesPerYL && md.salesPerYLTahunLalu) {
            md.salesSelisih = Number((Number(md.salesPerYL) - Number(md.salesPerYLTahunLalu)).toFixed(2));
          }
          return newD;
        });

        alert(`✅ Berhasil menarik data Tahun Lalu (${res.sourceDescription}):\n• Rata-rata Penjualan: ${res.ratarataPenjualanTahunLalu} btl/hari\n• S/YL: ${res.salesPerYLTahunLalu} btl/hari\n• AKM Penjualan: ${res.akmPenjualanTahunLalu.toLocaleString('id-ID')} btl`);
      } else {
        alert(`Data arsip tahun lalu untuk bulan ${MONTH_LABELS[selectedMonthIndex]} (${selectedYear}) tidak ditemukan.`);
      }
    } catch (e) {
      console.error(e);
      alert("Terjadi kesalahan saat menarik data tahun lalu.");
    }
  };

  const handleSyncFromRata2 = async () => {
    try {
      const ymStr = `${selectedYear}-${String(selectedMonthIndex + 1).padStart(2, '0')}`;
      let parsed = null;
      
      const localData = localStorage.getItem(`rata2_bulanan_${ymStr}`);
      if (localData) {
        parsed = JSON.parse(localData);
      } else {
        try {
          const res = await loadFromSupabase(`rata2_bulanan_${ymStr}`);
          if (res && (res as any).rows) {
            parsed = res;
          }
        } catch (e) {
          console.error(e);
        }
      }

      if (parsed) {
        if (parsed.rows && parsed.rows.length > 0) {
          setEditData((prev: any) => {
            // FULL DEEP CLONE to ensure React re-renders all inputs
            const nd = JSON.parse(JSON.stringify(prev));
            let matchedCount = 0;
            parsed.rows.forEach((r2row: any) => {
              let ylIndex = nd.perYL.findIndex((yl: any) => String(yl.area).trim() === String(r2row.area).trim());
              
              if (ylIndex === -1) {
                ylIndex = nd.perYL.findIndex((yl: any) => String(yl.nama).trim().toLowerCase() === String(r2row.nama).trim().toLowerCase());
              }
              if (ylIndex === -1) {
                ylIndex = nd.perYL.findIndex((yl: any) => {
                  const a1 = parseInt(String(yl.area).replace(/\D/g, '')) || 0;
                  const a2 = parseInt(String(r2row.area).replace(/\D/g, '')) || 0;
                  return (a1 > 0 && a2 > 0) && ((a1 === a2) || (a1 > 200 && a1 - 200 === a2) || (a2 > 200 && a2 - 200 === a1));
                });
              }

              if (ylIndex >= 0) {
                matchedCount++;
                if (!nd.perYL[ylIndex].penjualan) nd.perYL[ylIndex].penjualan = {};
                if (!nd.perYL[ylIndex].rincian) nd.perYL[ylIndex].rincian = {};
                if (!nd.perYL[ylIndex].rincian[activeMonthKey]) nd.perYL[ylIndex].rincian[activeMonthKey] = { yo: 0, om: 0, os: 0, yt: 0 };
                
                // Parse float to ensure valid numbers, fallback 0
                const yo = parseFloat(r2row.yo);
                const om = parseFloat(r2row.om);
                const os = parseFloat(r2row.os);
                const yt = parseFloat(r2row.yt);
                const t = parseFloat(r2row.totalRata2);

                nd.perYL[ylIndex].penjualan[activeMonthKey] = isNaN(t) ? 0 : t;
                nd.perYL[ylIndex].rincian[activeMonthKey].yo = isNaN(yo) ? 0 : yo;
                nd.perYL[ylIndex].rincian[activeMonthKey].om = isNaN(om) ? 0 : om;
                nd.perYL[ylIndex].rincian[activeMonthKey].os = isNaN(os) ? 0 : os;
                nd.perYL[ylIndex].rincian[activeMonthKey].yt = isNaN(yt) ? 0 : yt;
              }
            });
            
            (window as any).__lastMatchedCount = matchedCount;
            return nd;
          });
          
          setTimeout(() => {
            const count = (window as any).__lastMatchedCount;
            if (count > 0) {
              alert(`Berhasil menarik ${count} baris data Rata-rata dari bulan ${activeMonthLabel} ${selectedYear}!`);
            } else {
              alert(`Data Rata-Rata berhasil ditemukan, tetapi tidak ada KODE AREA atau NAMA YL yang cocok. Pastikan Nama/Area YL sama persis.`);
            }
          }, 100);
        } else {
          alert(`Data Rata-Rata Bulanan untuk ${activeMonthLabel} ${selectedYear} kosong.`);
        }
      } else {
        alert(`Tidak menemukan data Rata-Rata Bulanan untuk ${activeMonthLabel} ${selectedYear}. Silakan isi dulu di menu tersebut.`);
      }
    } catch (e) {
      alert("Gagal menarik data rata-rata bulanan.");
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveStatus(null);
    try {
      const payload = JSON.parse(JSON.stringify(editData));
      await saveToSupabase(`sales_record_tku_${selectedYear}`, payload);
      localStorage.setItem(`sales_record_tku_${selectedYear}`, JSON.stringify(payload));
      setData(payload);
      setIsEditing(false);
      setSaveStatus(`✅ Data bulan ${activeMonthLabel} ${selectedYear} berhasil disimpan.`);
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (e) {
      setSaveStatus(`❌ Gagal menyimpan data: ${(e as any).message}`);
    } finally {
      setIsSaving(false);
    }
  };

  // Field change handler for edit mode
  const handleFieldChange = (field: string, value: any, nestedKey?: string) => {
    setEditData((prev: any) => {
      const newD = JSON.parse(JSON.stringify(prev)); // Deep clone to avoid mutating prev
      if (nestedKey) {
        newD.bulanan[activeMonthKey][field][nestedKey] = value;
      } else {
        newD.bulanan[activeMonthKey][field] = value;
      }

      // Auto-calculations
      applySalesRecordAutoCalculations(newD.bulanan[activeMonthKey], newD.perYL, activeMonthKey);

      return newD;
    });
  };

  const currentDisplayData = isEditing ? editData : data;
  const currentMonthData = currentDisplayData?.bulanan?.[activeMonthKey];

  // Computation for subtotal and total
  const computeTotals = useMemo(() => {
    if (!currentDisplayData) return null;
    
    // YL Sales Subtotals (Rata-Rata Penjualan Harian per Period)
    const ylTotals = currentDisplayData.perYL?.map((yl: any) => {
      const sem1Vals = ["jan", "feb", "mar", "apr", "mei", "jun"]
        .map(m => Number(yl.penjualan?.[m]))
        .filter(v => !isNaN(v) && v > 0);
      const sem2Vals = ["jul", "agu", "sep", "okt", "nov", "des"]
        .map(m => Number(yl.penjualan?.[m]))
        .filter(v => !isNaN(v) && v > 0);
      const allVals = [...sem1Vals, ...sem2Vals];

      const sem1 = sem1Vals.length > 0 ? Math.round(sem1Vals.reduce((a, b) => a + b, 0) / sem1Vals.length) : 0;
      const sem2 = sem2Vals.length > 0 ? Math.round(sem2Vals.reduce((a, b) => a + b, 0) / sem2Vals.length) : 0;
      const total = allVals.length > 0 ? Math.round(allVals.reduce((a, b) => a + b, 0) / allVals.length) : 0;

      return { sem1, sem2, total };
    }) || [];

    const sm1NonZero = ylTotals.map(y => y.sem1).filter(v => v > 0);
    const sm1Total = sm1NonZero.length > 0 ? Math.round(sm1NonZero.reduce((a, b) => a + b, 0) / sm1NonZero.length) : 0;

    const sm2NonZero = ylTotals.map(y => y.sem2).filter(v => v > 0);
    const sm2Total = sm2NonZero.length > 0 ? Math.round(sm2NonZero.reduce((a, b) => a + b, 0) / sm2NonZero.length) : 0;

    const overallNonZero = ylTotals.map(y => y.total).filter(v => v > 0);
    const overallTotal = overallNonZero.length > 0 ? Math.round(overallNonZero.reduce((a, b) => a + b, 0) / overallNonZero.length) : 0;
    
    // Bottom summary
    const summary = {
      totalSales: 0,
      totalTarget: 0,
      totalYL: 0,
      totalBaru: 0,
      totalResign: 0,
      monthsCount: 0
    };

    MONTHS.forEach(m => {
      const md = currentDisplayData.bulanan[m];
      if (md && md.ratarataPenjualanYL != null) {
        summary.totalSales += md.ratarataPenjualanYL;
        summary.totalTarget += md.targetSalesRingkasan || 0;
        summary.totalYL += md.jumlahYL || 0;
        summary.totalBaru += md.jumlahYLBaru || 0;
        summary.totalResign += md.jumlahYLResign || 0;
        summary.monthsCount += 1;
      }
    });

    return { ylTotals, sm1Total, sm2Total, overallTotal, summary };
  }, [currentDisplayData]);

  if (isLoading) {
    return <div className="p-8 text-center text-neutral-500 dark:text-neutral-400 font-bold">Memuat Data Sales Record TKU...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-neutral-900 rounded-3xl p-4 sm:p-6 border border-neutral-200 dark:border-neutral-800 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
        <div>
          <h2 className="text-xl md:text-2xl font-bold text-neutral-800 dark:text-neutral-200">Sales Record & Evaluasi TKU</h2>
          <p className="text-xs font-bold text-neutral-500 dark:text-neutral-400 mt-1 uppercase tracking-widest">
            {currentDisplayData?.tku || "DP JEMBER 1"} - {selectedYear}
          </p>
        </div>
        <div className="flex gap-2">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            disabled={isEditing}
            className="p-2 bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-xl font-bold text-sm outline-none text-neutral-900 dark:text-neutral-100"
          >
            <option value="2026">2026</option>
            <option value="2027">2027</option>
            <option value="2028">2028</option>
          </select>
          <select
            value={selectedMonthIndex}
            onChange={(e) => setSelectedMonthIndex(Number(e.target.value))}
            disabled={isEditing}
            className="p-2 bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-xl font-bold text-sm outline-none text-neutral-900 dark:text-neutral-100"
          >
            {MONTH_LABELS.map((m, i) => (
              <option key={i} value={i}>{m}</option>
            ))}
          </select>
        </div>
      </div>

      {saveStatus && (
        <div className={`p-4 rounded-xl font-bold text-sm ${saveStatus.includes('✅') ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          {saveStatus}
        </div>
      )}

      {/* Main Content Area */}
      <div className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="p-3.5 sm:p-4 border-b border-neutral-100 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
          <div className="text-sm font-bold text-neutral-700 dark:text-neutral-300">
            Data Bulan: <span className="text-brand-600 dark:text-brand-400">{activeMonthLabel} {selectedYear}</span>
            {!currentMonthData && !isEditing && <span className="ml-2 px-2 py-1 bg-neutral-200 dark:bg-neutral-700 text-neutral-500 dark:text-neutral-400 rounded text-xs">Kosong</span>}
          </div>
          <div>
            {!isEditing ? (
              <button
                onClick={handleEditModeToggle}
                className="bg-brand-600 hover:bg-brand-700 text-white px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Edit / Isi Bulan {activeMonthLabel}
              </button>
            ) : (
              <div className="flex gap-2 flex-wrap items-center">
                <button
                  type="button"
                  onClick={handleFetchFromCurrentArchive}
                  disabled={isFetchingArchive}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm disabled:opacity-50"
                  title="Tarik seluruh data bulan ini dari Arsip Bulanan / Data Live Operasional"
                >
                  <Download className="w-4 h-4" /> {isFetchingArchive ? "Menarik Data..." : "Tarik Data Arsip Bulan Ini"}
                </button>
                <button
                  onClick={handleSyncFromRata2}
                  className="bg-purple-100 dark:bg-purple-900/50 hover:bg-purple-200 text-purple-700 dark:text-purple-300 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer"
                  title="Tarik data dari menu Rata-Rata Bulanan"
                >
                  <Download className="w-4 h-4" /> Tarik Data Rata2
                </button>
                <button
                  onClick={handleEditModeToggle}
                  className="bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 text-neutral-700 dark:text-neutral-300 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  Batal
                </button>
                <button
                  onClick={handleSave}
                  disabled={isSaving}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4" /> {isSaving ? "Menyimpan..." : "Simpan Data"}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Rekap 1 Tahun Modal */}
        {showRekapRataModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-neutral-900/60 backdrop-blur-sm">
            <div className="bg-white dark:bg-neutral-900 w-full max-w-7xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
              <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex justify-between items-center bg-neutral-50 dark:bg-neutral-800/40">
                <h2 className="text-sm sm:text-base font-bold text-neutral-800 dark:text-neutral-200 uppercase">
                  Tabel Rata-Rata Penjualan YL - Tahun {selectedYear}
                </h2>
                <button 
                  onClick={() => setShowRekapRataModal(false)}
                  className="p-2 bg-neutral-200 dark:bg-neutral-700 hover:bg-rose-100 hover:text-rose-600 rounded-full text-neutral-500 dark:text-neutral-400 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-auto p-4">
                <div className="min-w-[1000px] sm:w-full">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-brand-900 text-white font-bold uppercase text-[9px] sm:text-[10px] sticky top-0 z-10">
                      <tr>
                        <th className="p-2 sm:p-3 border border-brand-800">No</th>
                        <th className="p-2 sm:p-3 border border-brand-800">Nama YL</th>
                        {MONTHS.map(m => (
                          <th key={m} className="p-2 sm:p-3 border border-brand-800 text-center">{m}</th>
                        ))}
                        <th className="p-2 sm:p-3 border border-brand-800 text-right bg-brand-950">Rata² Smt 1</th>
                        <th className="p-2 sm:p-3 border border-brand-800 text-right bg-brand-950">Rata² Smt 2</th>
                        <th className="p-2 sm:p-3 border border-brand-800 text-right bg-emerald-700">Rata² YTD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 bg-white dark:bg-neutral-900">
                      {currentDisplayData?.perYL?.map((yl: any, idx: number) => {
                        const totals = computeTotals?.ylTotals[idx] || { sem1: 0, sem2: 0, total: 0 };
                        return (
                          <tr key={idx} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors">
                            <td className="p-2 sm:p-3 border border-neutral-200 dark:border-neutral-800 text-center">{idx + 1}</td>
                            <td className="p-2 sm:p-3 border border-neutral-200 dark:border-neutral-800 font-bold text-neutral-800 dark:text-neutral-200 whitespace-nowrap">{yl.nama}</td>
                            {MONTHS.map(m => (
                              <td key={m} className="p-2 sm:p-3 border border-neutral-200 dark:border-neutral-800 text-center text-neutral-600 dark:text-neutral-400 font-medium">
                                {formatNumberDisplay(yl.penjualan?.[m])}
                              </td>
                            ))}
                            <td className="p-2 sm:p-3 border border-neutral-200 dark:border-neutral-800 text-right font-bold text-brand-900 dark:text-brand-300 bg-brand-50/50 dark:bg-brand-950/40">{formatNumberDisplay(totals.sem1)}</td>
                            <td className="p-2 sm:p-3 border border-neutral-200 dark:border-neutral-800 text-right font-bold text-brand-900 dark:text-brand-300 bg-brand-50/50 dark:bg-brand-950/40">{formatNumberDisplay(totals.sem2)}</td>
                            <td className="p-2 sm:p-3 border border-neutral-200 dark:border-neutral-800 text-right font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/40">{formatNumberDisplay(totals.total)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-neutral-100 dark:bg-neutral-800 font-bold sticky bottom-0 z-10 text-[9px] sm:text-[10px] uppercase">
                      <tr>
                        <td colSpan={2} className="p-2 sm:p-3 border border-neutral-300 dark:border-neutral-700 text-right text-neutral-700 dark:text-neutral-300">Total Keseluruhan</td>
                        {MONTHS.map(m => {
                          const monthSum = currentDisplayData?.perYL?.reduce((sum: number, yl: any) => sum + (Number(yl.penjualan?.[m]) || 0), 0) || 0;
                          return (
                            <td key={m} className="p-2 sm:p-3 border border-neutral-300 dark:border-neutral-700 text-center text-neutral-700 dark:text-neutral-300">{monthSum > 0 ? formatNumberDisplay(monthSum) : "-"}</td>
                          );
                        })}
                        <td className="p-2 sm:p-3 border border-neutral-300 dark:border-neutral-700 text-right text-brand-900 dark:text-brand-300">{formatNumberDisplay(computeTotals?.sm1Total)}</td>
                        <td className="p-2 sm:p-3 border border-neutral-300 dark:border-neutral-700 text-right text-brand-900 dark:text-brand-300">{formatNumberDisplay(computeTotals?.sm2Total)}</td>
                        <td className="p-2 sm:p-3 border border-neutral-300 dark:border-neutral-700 text-right text-emerald-800 dark:text-emerald-300">{formatNumberDisplay(computeTotals?.overallTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Form / View Content */}
        <div className="p-4 sm:p-6 overflow-x-auto">
          {!currentMonthData && !isEditing ? (
            <div className="text-center p-12 bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700">
              <ClipboardCheck className="w-12 h-12 text-neutral-300 mx-auto mb-3" />
              <p className="text-neutral-500 dark:text-neutral-400 font-bold">Data bulan {activeMonthLabel} belum diisi.</p>
              <button
                onClick={handleEditModeToggle}
                className="mt-4 text-brand-600 dark:text-brand-400 font-bold text-sm hover:underline cursor-pointer"
              >
                Isi Data Sekarang
              </button>
            </div>
          ) : (
            <div className="space-y-8">
              {/* Pembagi Section */}
              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 rounded-xl">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="w-full sm:w-1/3">
                    <InputBox label="KOLOM PEMBAGI" val={currentMonthData?.kolomPembagi} isEditing={isEditing} onChange={(v) => handleFieldChange('kolomPembagi', v)} className="bg-white dark:bg-neutral-900 border-emerald-300 dark:border-emerald-700 shadow-sm font-bold text-emerald-700 dark:text-emerald-300" />
                  </div>
                  <div className="text-xs text-emerald-800 dark:text-emerald-300 flex-1">
                    <span className="font-bold">Info:</span> Angka pada Kolom Pembagi ini digunakan sebagai dasar untuk menghitung Rata-rata, Akm Target, JWP secara otomatis.
                  </div>
                </div>
              </div>

              {/* Rata-Rata Section */}
              <section>
                <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">1. Data Rata-Rata Penjualan</h3>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <InputBox label="Rata-rata YO" val={currentMonthData?.ratarataYO} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataYO', v)} step="0.01" />
                    <InputBox label="Rata-rata OM" val={currentMonthData?.ratarataOM} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataOM', v)} step="0.01" />
                    <InputBox label="Rata-rata OS" val={currentMonthData?.ratarataOS} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataOS', v)} step="0.01" />
                    <InputBox label="Rata-rata YT" val={currentMonthData?.ratarataYT} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataYT', v)} step="0.01" />
                    <InputBox label="Rata2 Penjualan YL" val={currentMonthData?.ratarataPenjualanYL} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataPenjualanYL', v)} className="bg-brand-50 dark:bg-brand-950/40 border-brand-200 dark:border-brand-800 font-bold text-brand-900 dark:text-brand-300" step="0.01" />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                    <InputBox label="Target YO" val={currentMonthData?.targetYO} isEditing={isEditing} onChange={(v) => handleFieldChange('targetYO', v)} className="bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800" step="0.01" />
                    <InputBox label="Target OM" val={currentMonthData?.targetOM} isEditing={isEditing} onChange={(v) => handleFieldChange('targetOM', v)} className="bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800" step="0.01" />
                    <InputBox label="Target OS" val={currentMonthData?.targetOS} isEditing={isEditing} onChange={(v) => handleFieldChange('targetOS', v)} className="bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800" step="0.01" />
                    <InputBox label="Target YT" val={currentMonthData?.targetYT} isEditing={isEditing} onChange={(v) => handleFieldChange('targetYT', v)} className="bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800" step="0.01" />
                    <InputBox label="Target Rata2 Pjl" val={currentMonthData?.targetRataRataPenjualan} isEditing={isEditing} onChange={(v) => handleFieldChange('targetRataRataPenjualan', v)} className="bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800 font-bold text-orange-950" step="0.01" />
                    <InputBox label="% Capaian" val={currentMonthData?.persenCapaian} isEditing={isEditing} onChange={(v) => handleFieldChange('persenCapaian', v)} step="0.01" suffix="%" />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                    <InputBox label="Rata2 YO Thn Lalu" val={currentMonthData?.ratarataYOTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataYOTahunLalu', v)} className="bg-neutral-100 dark:bg-neutral-800" step="0.01" />
                    <InputBox label="Rata2 OM Thn Lalu" val={currentMonthData?.ratarataOMTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataOMTahunLalu', v)} className="bg-neutral-100 dark:bg-neutral-800" step="0.01" />
                    <InputBox label="Rata2 OS Thn Lalu" val={currentMonthData?.ratarataOSTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataOSTahunLalu', v)} className="bg-neutral-100 dark:bg-neutral-800" step="0.01" />
                    <InputBox label="Rata2 YT Thn Lalu" val={currentMonthData?.ratarataYTTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataYTTahunLalu', v)} className="bg-neutral-100 dark:bg-neutral-800" step="0.01" />
                    <div className="relative">
                      <InputBox label="Rata2 Pjl Thn Lalu" val={currentMonthData?.ratarataPenjualanTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('ratarataPenjualanTahunLalu', v)} className="bg-neutral-100 dark:bg-neutral-800" step="0.01" />
                      {isEditing && (
                        <div className="absolute -top-2.5 -right-1 flex gap-1 z-10">
                          <button
                            type="button"
                            onClick={handleFetchFromCurrentArchive}
                            disabled={isFetchingArchive}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold px-2 py-0.5 rounded shadow cursor-pointer transition-colors disabled:opacity-50"
                            title="Tarik seluruh data bulan ini dari Arsip/Live"
                          >
                            {isFetchingArchive ? "Menarik..." : "Tarik Arsip"}
                          </button>
                          <button
                            type="button"
                            onClick={handleFetchRata2TahunLalu}
                            className="bg-brand-500 hover:bg-brand-600 text-white text-[9px] font-bold px-2 py-0.5 rounded shadow cursor-pointer transition-colors"
                            title="Tarik dari Data Rata2 Bulan Sama Tahun Lalu"
                          >
                            Tarik Thn Lalu
                          </button>
                        </div>
                      )}
                    </div>
                    <InputBox label="% Thn Lalu" val={currentMonthData?.persenTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('persenTahunLalu', v)} step="0.01" suffix="%" />
                  </div>
                </div>
              </section>

              {/* Akumulasi & Sales */}
              <section>
                <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">2. Akumulasi & Sales/YL</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-3">
                  <InputBox label="AKM Penjualan" val={currentMonthData?.akmPenjualan} isEditing={isEditing} onChange={(v) => handleFieldChange('akmPenjualan', v)} />
                  <InputBox label="AKM Target" val={currentMonthData?.akmTarget} isEditing={isEditing} onChange={(v) => handleFieldChange('akmTarget', v)} />
                  <InputBox label="AKM Selisih" val={currentMonthData?.akmSelisih} isEditing={isEditing} onChange={(v) => handleFieldChange('akmSelisih', v)} />
                  <InputBox label="JWP" val={currentMonthData?.jwp} isEditing={isEditing} onChange={(v) => handleFieldChange('jwp', v)} />
                  <InputBox label="Sales/YL" val={currentMonthData?.salesPerYL} isEditing={isEditing} onChange={(v) => handleFieldChange('salesPerYL', v)} />
                  <InputBox label="Sales/YL Thn Lalu" val={currentMonthData?.salesPerYLTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('salesPerYLTahunLalu', v)} />
                  <InputBox label="Selisih Sales" val={currentMonthData?.salesSelisih} isEditing={isEditing} onChange={(v) => handleFieldChange('salesSelisih', v)} />
                </div>
              </section>

              {/* Kondisi YL & Rekrutmen */}
              <section>
                <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">3. Kondisi YL, Rekrutmen & Absensi</h3>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <InputBox label="Jumlah YL" val={currentMonthData?.jumlahYL} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYL', v)} className="bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800" />
                    <InputBox label="Target Jml YL" val={currentMonthData?.targetJumlahYL} isEditing={isEditing} onChange={(v) => handleFieldChange('targetJumlahYL', v)} />
                    <InputBox label="Selisih YL" val={currentMonthData?.jumlahYLSelisih} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLSelisih', v)} />
                    <InputBox label="Jml YL Thn Lalu" val={currentMonthData?.jumlahYLTahunLalu} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLTahunLalu', v)} />
                    <InputBox label="Selisih YL Thn Lalu" val={currentMonthData?.jumlahYLTahunLaluSelisih} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLTahunLaluSelisih', v)} />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
                    <InputBox label="YL Delivery" val={currentMonthData?.jumlahYLDelivery} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLDelivery', v)} />
                    <InputBox label="Target Rekrut" val={currentMonthData?.targetRekrut} isEditing={isEditing} onChange={(v) => handleFieldChange('targetRekrut', v)} />
                    <InputBox label="YL Baru" val={currentMonthData?.jumlahYLBaru} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLBaru', v)} className="bg-brand-50 dark:bg-brand-950/40 border-brand-200 dark:border-brand-800" />
                    <InputBox label="Selisih YL Baru" val={currentMonthData?.jumlahYLBaruSelisih} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLBaruSelisih', v)} />
                    <InputBox label="YL Resign" val={currentMonthData?.jumlahYLResign} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLResign', v)} className="bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800" />
                    <InputBox label="Selisih Resign" val={currentMonthData?.jumlahYLResignSelisih} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLResignSelisih', v)} />
                    <InputBox label="Resign <1 Thn" val={currentMonthData?.jumlahYLResignKurang1Tahun} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahYLResignKurang1Tahun', v)} />
                    <InputBox label="% Resign <1 Thn" val={currentMonthData?.persenResignKurang1Tahun} isEditing={isEditing} onChange={(v) => handleFieldChange('persenResignKurang1Tahun', v)} step="0.1" suffix="%" />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <InputBox label="Absen (Jml YL)" val={currentMonthData?.absen?.jumlahYL} isEditing={isEditing} onChange={(v) => handleFieldChange('absen', v, 'jumlahYL')} />
                    <InputBox label="Absen (Frekuensi)" val={currentMonthData?.absen?.frekuensi} isEditing={isEditing} onChange={(v) => handleFieldChange('absen', v, 'frekuensi')} />
                    <InputBox label="EWP %" val={currentMonthData?.absen?.ewpPersen} isEditing={isEditing} onChange={(v) => handleFieldChange('absen', v, 'ewpPersen')} step="0.1" suffix="%" />
                  </div>
                </div>
              </section>

              {/* Kondisi YL Breakdown */}
              <section>
                <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">4. Rincian Kondisi YL</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
                  <InputBox label="Propaganda" val={currentMonthData?.kondisiYL?.propaganda} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'propaganda')} />
                  <InputBox label="< 250" val={currentMonthData?.kondisiYL?.kurang250} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'kurang250')} />
                  <InputBox label="250 - 279" val={currentMonthData?.kondisiYL?.r250_279} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'r250_279')} />
                  <InputBox label="280 - 299" val={currentMonthData?.kondisiYL?.r280_299} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'r280_299')} />
                  <InputBox label="300 - 329" val={currentMonthData?.kondisiYL?.r300_329} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'r300_329')} />
                  <InputBox label="330 - 349" val={currentMonthData?.kondisiYL?.r330_349} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'r330_349')} />
                  <InputBox label="> 350" val={currentMonthData?.kondisiYL?.lebih350} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'lebih350')} />
                  <InputBox label="% YL < 250" val={currentMonthData?.kondisiYL?.persenYLKurang250} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiYL', v, 'persenYLKurang250')} step="0.1" suffix="%" className="bg-rose-50 dark:bg-rose-950/40" />
                </div>
              </section>

              {/* Potensi & Area */}
              <section>
                <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">5. Potensi & Penetrasi Area</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
                  <InputBox label="AKM PDM" val={currentMonthData?.akmPDM} isEditing={isEditing} onChange={(v) => handleFieldChange('akmPDM', v)} />
                  <InputBox label="AKM Kembali Botol" val={currentMonthData?.akmKembaliBotol} isEditing={isEditing} onChange={(v) => handleFieldChange('akmKembaliBotol', v)} />
                  <InputBox label="% Kembali Botol" val={currentMonthData?.persenKembaliBotol} isEditing={isEditing} onChange={(v) => handleFieldChange('persenKembaliBotol', v)} step="0.1" suffix="%" valueClass={bbColorClass(currentMonthData?.persenKembaliBotol)} />
                  <InputBox label="% PJL Rumah" val={currentMonthData?.kondisiPotensi?.persenPJLRumah} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiPotensi', v, 'persenPJLRumah')} step="0.1" suffix="%" />
                  <InputBox label="% PJL Toko" val={currentMonthData?.kondisiPotensi?.persenPJLToko} isEditing={isEditing} onChange={(v) => handleFieldChange('kondisiPotensi', v, 'persenPJLToko')} step="0.1" suffix="%" />
                  <InputBox label="Jumlah Area" val={currentMonthData?.jumlahArea} isEditing={isEditing} onChange={(v) => handleFieldChange('jumlahArea', v)} />
                  <InputBox label="% Area Tercover" val={currentMonthData?.persenAreaTercover} isEditing={isEditing} onChange={(v) => handleFieldChange('persenAreaTercover', v)} step="0.1" suffix="%" />
                </div>
              </section>

              {/* Tabel Penjualan per YL */}
              <section>
                <div className="flex justify-between items-center border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">
                  <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase">6. Penjualan Per YL (Bulan {activeMonthLabel})</h3>
                  <button 
                    onClick={() => setShowRekapRataModal(true)}
                    className="bg-brand-600 text-white text-[10px] sm:text-xs px-3 py-1.5 rounded-lg shadow font-bold hover:bg-brand-700"
                  >
                    Rekap 1 Tahun
                  </button>
                </div>
                <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-neutral-50 dark:bg-neutral-800/40 text-neutral-600 dark:text-neutral-400 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="w-8 p-3 border-b border-neutral-200 dark:border-neutral-800 text-center"></th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800">No</th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800">Area</th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800">Nama YL</th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800 text-right">Penjualan ({activeMonthLabel})</th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800 text-right">Rata² Smt 1</th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800 text-right">Rata² Smt 2</th>
                        <th className="p-3 border-b border-neutral-200 dark:border-neutral-800 text-right">Rata² YTD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                      {currentDisplayData?.perYL?.map((yl: any, idx: number) => {
                        const val = yl.penjualan?.[activeMonthKey];
                        const totals = computeTotals?.ylTotals[idx] || { sem1: 0, sem2: 0, total: 0 };
                        const isExpanded = !!expandedYLs[idx];
                        const rincian = yl.rincian?.[activeMonthKey] || { yo: 0, om: 0, os: 0, yt: 0 };
                        
                        return (
                          <React.Fragment key={idx}>
                            <tr className="hover:bg-neutral-50 dark:hover:bg-neutral-800/50">
                              <td className="p-3 text-center">
                                <button onClick={() => toggleExpandYL(idx)} className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 transition-colors cursor-pointer">
                                  {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                                </button>
                              </td>
                              <td className="p-3 font-medium text-neutral-500 dark:text-neutral-400">{yl.no}</td>
                              <td className="p-3 font-bold text-neutral-700 dark:text-neutral-300">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editData?.perYL?.[idx]?.area ?? ""}
                                    onChange={(e) => {
                                      setEditData((prev: any) => {
                                        const nd = { ...prev };
                                        nd.perYL[idx].area = e.target.value;
                                        return nd;
                                      });
                                    }}
                                    className="w-16 p-1 text-xs border border-neutral-300 dark:border-neutral-700 rounded focus:border-brand-500 outline-none text-neutral-900 dark:text-neutral-100"
                                  />
                                ) : (
                                  <span className="text-neutral-900 dark:text-neutral-100">{yl.area}</span>
                                )}
                              </td>
                              <td className="p-3 font-bold text-neutral-900 dark:text-neutral-100">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editData?.perYL?.[idx]?.nama ?? ""}
                                    onChange={(e) => {
                                      setEditData((prev: any) => {
                                        const nd = { ...prev };
                                        nd.perYL[idx].nama = e.target.value;
                                        return nd;
                                      });
                                    }}
                                    className="w-32 md:w-full p-1 text-xs border border-neutral-300 dark:border-neutral-700 rounded focus:border-brand-500 outline-none text-neutral-900 dark:text-neutral-100"
                                  />
                                ) : (
                                  <span className="text-neutral-900 dark:text-neutral-100">{yl.nama}</span>
                                )}
                              </td>
                              <td className="p-3 text-right">
                                {isEditing ? (
                                  <input
                                    type="number"
                                    value={editData?.perYL?.[idx]?.penjualan?.[activeMonthKey] ?? ""}
                                    onPaste={(e) => {
                                      const pasteData = e.clipboardData.getData('text');
                                      if (pasteData) {
                                        e.preventDefault();
                                        const rows = pasteData.trim().split(/\r?\n/);
                                        if (rows.length > 0) {
                                          setEditData((prev: any) => {
                                            const nd = { ...prev };
                                            rows.forEach((rowStr, offset) => {
                                              const targetIdx = idx + offset;
                                              if (targetIdx < nd.perYL.length) {
                                                const cleaned = rowStr.split('\t')[0].replace(/[^0-9.-]/g, '');
                                                if (cleaned !== '') {
                                                  if (!nd.perYL[targetIdx].penjualan) nd.perYL[targetIdx].penjualan = {};
                                                  nd.perYL[targetIdx].penjualan[activeMonthKey] = Number(cleaned);
                                                }
                                              }
                                            });
                                            return nd;
                                          });
                                        }
                                      }
                                    }}
                                    onChange={(e) => {
                                      const v = e.target.value ? Number(e.target.value) : null;
                                      setEditData((prev: any) => {
                                        const nd = { ...prev };
                                        if (!nd.perYL[idx].penjualan) nd.perYL[idx].penjualan = {};
                                        nd.perYL[idx].penjualan[activeMonthKey] = v;
                                        return nd;
                                      });
                                    }}
                                    className="w-20 p-1.5 text-right border border-neutral-300 dark:border-neutral-700 rounded focus:border-brand-500 outline-none text-neutral-900 dark:text-neutral-100"
                                  />
                                ) : (
                                  <span className="font-bold text-neutral-900 dark:text-neutral-100">{typeof val === "number" && !Number.isInteger(val) ? val.toFixed(2) : (val ?? "-")}</span>
                                )}
                              </td>
                              <td className="p-3 text-right text-neutral-900 dark:text-neutral-100 font-bold">{typeof totals.sem1 === "number" && !Number.isInteger(totals.sem1) ? totals.sem1.toFixed(2) : totals.sem1}</td>
                              <td className="p-3 text-right text-neutral-900 dark:text-neutral-100 font-bold">{typeof totals.sem2 === "number" && !Number.isInteger(totals.sem2) ? totals.sem2.toFixed(2) : totals.sem2}</td>
                              <td className="p-3 text-right font-bold text-neutral-800 dark:text-neutral-200">{typeof totals.total === "number" && !Number.isInteger(totals.total) ? totals.total.toFixed(2) : totals.total}</td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-neutral-50/50 dark:bg-neutral-800/50">
                                <td colSpan={8} className="p-4 border-b border-neutral-100 dark:border-neutral-800">
                                  <div className="flex flex-col sm:flex-row gap-6 items-start sm:items-center text-xs ml-10 border-l-2 border-brand-200 dark:border-brand-800 pl-4 py-1">
                                    <div className="flex gap-4">
                                      <div className="space-y-1.5">
                                        <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-wider">Rincian Varian (Bulan {activeMonthLabel})</p>
                                        <div className="flex gap-2">
                                          {['yo', 'om', 'os', 'yt'].map(vKey => (
                                            <div key={vKey} className="flex flex-col items-center bg-white dark:bg-neutral-900 p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 min-w-[60px] shadow-sm">
                                              <span className="text-[10px] font-bold text-neutral-500 dark:text-neutral-400 uppercase mb-1">{vKey}</span>
                                              {isEditing ? (
                                                <input
                                                  type="number"
                                                  value={editData?.perYL?.[idx]?.rincian?.[activeMonthKey]?.[vKey] ?? ""}
                                                  onPaste={(e) => {
                                                    const pasteData = e.clipboardData.getData('text');
                                                    if (pasteData) {
                                                      e.preventDefault();
                                                      const rows = pasteData.trim().split(/\r?\n/);
                                                      const variantKeys = ['yo', 'om', 'os', 'yt'];
                                                      const startColIndex = variantKeys.indexOf(vKey);
                                                      
                                                      if (rows.length > 0) {
                                                        setEditData((prev: any) => {
                                                          const nd = { ...prev };
                                                          rows.forEach((rowStr, rowOffset) => {
                                                            const targetIdx = idx + rowOffset;
                                                            if (targetIdx < nd.perYL.length) {
                                                              const cols = rowStr.split('\t');
                                                              cols.forEach((colStr, colOffset) => {
                                                                const targetColIndex = startColIndex + colOffset;
                                                                if (targetColIndex < variantKeys.length) {
                                                                  const targetKey = variantKeys[targetColIndex];
                                                                  let parsedStr = colStr;
                                                                  if (parsedStr.includes(',')) parsedStr = parsedStr.replace(/\./g, '').replace(',', '.');
                                                                  const cleaned = parsedStr.replace(/[^0-9.-]/g, '');
                                                                  if (cleaned !== '') {
                                                                    if (!nd.perYL[targetIdx].rincian) nd.perYL[targetIdx].rincian = {};
                                                                    if (!nd.perYL[targetIdx].rincian[activeMonthKey]) nd.perYL[targetIdx].rincian[activeMonthKey] = { yo: 0, om: 0, os: 0, yt: 0 };
                                                                    nd.perYL[targetIdx].rincian[activeMonthKey][targetKey] = Number(cleaned);
                                                                  }
                                                                }
                                                              });
                                                            }
                                                          });
                                                          return nd;
                                                        });
                                                      }
                                                    }
                                                  }}
                                                  onChange={(e) => {
                                                    const v = e.target.value ? Number(e.target.value) : 0;
                                                    setEditData((prev: any) => {
                                                      const nd = { ...prev };
                                                      if (!nd.perYL[idx].rincian) nd.perYL[idx].rincian = {};
                                                      if (!nd.perYL[idx].rincian[activeMonthKey]) nd.perYL[idx].rincian[activeMonthKey] = { yo: 0, om: 0, os: 0, yt: 0 };
                                                      nd.perYL[idx].rincian[activeMonthKey][vKey] = v;
                                                      return nd;
                                                    });
                                                  }}
                                                  className="w-14 p-1 text-center text-xs font-bold border border-neutral-300 dark:border-neutral-700 rounded focus:border-brand-500 outline-none bg-neutral-50 dark:bg-neutral-800/40 text-neutral-900 dark:text-neutral-100"
                                                />
                                              ) : (
                                                <span className="font-bold text-neutral-700 dark:text-neutral-300 text-sm">{typeof rincian[vKey] === "number" && !Number.isInteger(rincian[vKey]) ? Number(rincian[vKey]).toFixed(2) : (rincian[vKey] ?? 0)}</span>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="space-y-1.5 hidden md:block">
                                      <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-wider">Informasi YL</p>
                                      <div className="bg-white dark:bg-neutral-900 p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-[11px] space-y-1 min-w-[200px] shadow-sm">
                                        <div className="flex justify-between items-center"><span className="text-neutral-400">Tgl Lulus:</span> 
                                          {isEditing ? (
                                            <input type="date" value={editData?.perYL?.[idx]?.tglLulus || ""} onChange={(e) => {
                                              setEditData((prev: any) => {
                                                const nd = { ...prev };
                                                nd.perYL[idx].tglLulus = e.target.value;
                                                return nd;
                                              });
                                            }} className="border p-0.5 rounded text-[10px] text-neutral-900 dark:text-neutral-100 w-24" />
                                          ) : (
                                            <span className="font-bold text-neutral-900 dark:text-neutral-100">{yl.tglLulus || "-"}</span>
                                          )}
                                        </div>
                                        <div className="flex justify-between items-center"><span className="text-neutral-400">Tgl Delivery:</span> 
                                          {isEditing ? (
                                            <input type="date" value={editData?.perYL?.[idx]?.tglDelivery || ""} onChange={(e) => {
                                              setEditData((prev: any) => {
                                                const nd = { ...prev };
                                                nd.perYL[idx].tglDelivery = e.target.value;
                                                return nd;
                                              });
                                            }} className="border p-0.5 rounded text-[10px] text-neutral-900 dark:text-neutral-100 w-24" />
                                          ) : (
                                            <span className="font-bold text-neutral-900 dark:text-neutral-100">{yl.tglDelivery || "-"}</span>
                                          )}
                                        </div>
                                        <div className="flex justify-between items-center"><span className="text-neutral-400">Tgl Resign:</span> 
                                          {isEditing ? (
                                            <input type="date" value={editData?.perYL?.[idx]?.tglResign || ""} onChange={(e) => {
                                              setEditData((prev: any) => {
                                                const nd = { ...prev };
                                                nd.perYL[idx].tglResign = e.target.value;
                                                return nd;
                                              });
                                            }} className="border p-0.5 rounded text-[10px] text-neutral-900 dark:text-neutral-100 w-24" />
                                          ) : (
                                            <span className="font-bold text-neutral-900 dark:text-neutral-100">{yl.tglResign || "-"}</span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Evaluasi Section */}
              <section>
                <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-200 uppercase border-b pb-2 mb-4 border-neutral-200 dark:border-neutral-800">7. Evaluasi Kondisi TKU (Bulan {activeMonthLabel})</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4">
                    <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase mb-2">Hal Positif (+)</p>
                    {isEditing ? (
                      <textarea
                        value={(editData?.bulanan?.[activeMonthKey]?.evaluasiPlus || []).join('\n')}
                        onChange={(e) => {
                          const lines = e.target.value.split('\n');
                          handleFieldChange('evaluasiPlus', lines);
                        }}
                        className="w-full h-24 p-2 text-xs border border-emerald-300 dark:border-emerald-700 rounded-xl outline-none focus:border-emerald-500 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100"
                        placeholder="Tulis poin-poin positif di sini (satu poin per baris)..."
                      />
                    ) : (
                      <ul className="list-disc pl-4 text-xs font-medium text-emerald-900 dark:text-emerald-300 space-y-1">
                        {(currentMonthData?.evaluasiPlus || []).filter((s: string) => s.trim() !== "").map((pt: string, i: number) => (
                          <li key={i}>{pt}</li>
                        ))}
                        {!(currentMonthData?.evaluasiPlus || []).some((s: string) => s.trim() !== "") && (
                          <li className="text-emerald-600/50 dark:text-emerald-400 italic list-none -ml-4">Belum ada catatan evaluasi positif.</li>
                        )}
                      </ul>
                    )}
                  </div>
                  <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-4">
                    <p className="text-xs font-bold text-rose-800 dark:text-rose-300 uppercase mb-2">Hal Negatif / Kendala (-)</p>
                    {isEditing ? (
                      <textarea
                        value={(editData?.bulanan?.[activeMonthKey]?.evaluasiMinus || []).join('\n')}
                        onChange={(e) => {
                          const lines = e.target.value.split('\n');
                          handleFieldChange('evaluasiMinus', lines);
                        }}
                        className="w-full h-24 p-2 text-xs border border-rose-300 dark:border-rose-700 rounded-xl outline-none focus:border-rose-500 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100"
                        placeholder="Tulis poin-poin kendala di sini (satu poin per baris)..."
                      />
                    ) : (
                      <ul className="list-disc pl-4 text-xs font-medium text-rose-900 dark:text-rose-300 space-y-1">
                        {(currentMonthData?.evaluasiMinus || []).filter((s: string) => s.trim() !== "").map((pt: string, i: number) => (
                          <li key={i}>{pt}</li>
                        ))}
                        {!(currentMonthData?.evaluasiMinus || []).some((s: string) => s.trim() !== "") && (
                          <li className="text-rose-600/50 dark:text-rose-400 italic list-none -ml-4">Belum ada catatan kendala.</li>
                        )}
                      </ul>
                    )}
                  </div>
                </div>
              </section>

              {/* Summary Bottom */}
              <section>
                <div className="bg-neutral-800 text-white rounded-2xl p-4 sm:p-6 flex flex-col md:flex-row gap-6 justify-between items-center shadow-lg">
                  <div className="text-center md:text-left">
                    <p className="text-xs text-neutral-400 font-bold uppercase tracking-wider">Total Sales {selectedYear}</p>
                    <p className="text-2xl font-bold text-emerald-400">{computeTotals?.summary.totalSales.toLocaleString()}</p>
                    <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1">
                      Target: {computeTotals?.summary.totalTarget.toLocaleString()} | 
                      Capaian: {computeTotals?.summary.totalTarget ? ((computeTotals.summary.totalSales / computeTotals.summary.totalTarget) * 100).toFixed(1) : 0}%
                    </p>
                  </div>
                  <div className="flex gap-4 md:gap-8">
                    <div className="text-center">
                      <p className="text-[10px] text-neutral-400 font-bold uppercase">YL Aktif Rata2</p>
                      <p className="text-lg font-bold">{computeTotals?.summary.monthsCount ? Math.round(computeTotals.summary.totalYL / computeTotals.summary.monthsCount) : 0}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] text-neutral-400 font-bold uppercase">Total Baru</p>
                      <p className="text-lg font-bold text-brand-400">{computeTotals?.summary.totalBaru}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] text-neutral-400 font-bold uppercase">Total Resign</p>
                      <p className="text-lg font-bold text-rose-400">{computeTotals?.summary.totalResign}</p>
                    </div>
                  </div>
                </div>
              </section>

            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Helper component for formatting and input fields
function formatNumberDisplay(val: any): string {
  if (val === null || val === undefined || val === "") return "-";
  if (typeof val === "number" || (!isNaN(Number(val)) && typeof val === "string" && val.trim() !== "")) {
    const num = Number(val);
    if (isNaN(num)) return String(val);
    // Bulatkan maksimal 2 angka di belakang koma (misal 330.7690 -> 330,77, 330.0 -> 330)
    const rounded = Number(num.toFixed(2));
    return rounded.toLocaleString("id-ID", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }
  return String(val);
}

function InputBox({
  label,
  val,
  isEditing,
  onChange,
  step = "0.01",
  suffix,
  className,
  valueClass,
}: {
  label: string;
  val: any;
  isEditing: boolean;
  onChange?: (v: any) => void;
  step?: string;
  suffix?: string;
  className?: string;
  valueClass?: string;
}) {
  return (
    <div className={`p-2 sm:p-3 rounded-xl border border-neutral-100 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 ${className || ""}`}>
      <label className="text-[9px] sm:text-[10px] font-bold text-neutral-400 uppercase tracking-tight block mb-1">
        {label}
      </label>
      {isEditing ? (
        <div className="flex items-center">
          <input
            type="number"
            step={step || "0.01"}
            value={val ?? ""}
            onPaste={(e) => {
              const pasteData = e.clipboardData.getData("text");
              if (pasteData) {
                let parsedStr = pasteData;
                if (parsedStr.includes(",")) parsedStr = parsedStr.replace(/\./g, "").replace(",", ".");
                const cleaned = parsedStr.replace(/[^0-9.-]/g, "");
                if (cleaned && onChange) {
                  e.preventDefault();
                  const n = Number(cleaned);
                  onChange(isNaN(n) ? null : Number(n.toFixed(2)));
                }
              }
            }}
            onChange={(e) => {
              if (!onChange) return;
              if (e.target.value === "") {
                onChange(null);
              } else {
                const n = Number(e.target.value);
                onChange(isNaN(n) ? null : n);
              }
            }}
            className="w-full p-1.5 text-xs sm:text-sm font-bold bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded focus:border-brand-500 outline-none text-neutral-900 dark:text-neutral-100"
          />
          {suffix && <span className="text-xs font-bold text-neutral-400 ml-1">{suffix}</span>}
        </div>
      ) : (
        <p className={`text-sm sm:text-base font-bold ${valueClass || "text-neutral-900 dark:text-neutral-100"}`}>
          {formatNumberDisplay(val)}{" "}
          {suffix && val != null && <span className="text-xs font-bold text-neutral-400">{suffix}</span>}
        </p>
      )}
    </div>
  );
}
