import { saveToSupabase, loadFromSupabase } from "./supabaseClient";
import { lookupPreviousYearData } from "./historicalArchiveLookup";
import {
  SALES_RECORD_MONTHS,
  SEED_DATA_2026,
  createEmptySalesRecordMonth,
  createInitialSalesRecordForYear,
  isEmptySalesRecordMonth,
  mergeRemoteSalesRecordIntoLocal,
  applySalesRecordAutoCalculations,
  extractSalesRecordFieldsFromArchive,
  applyArchiveFieldsToSalesRecord,
} from "./salesRecordCore";

export {
  SALES_RECORD_MONTHS,
  SALES_RECORD_MONTH_LABELS,
  SEED_DATA_2026,
  createEmptySalesRecordMonth,
  createInitialSalesRecordForYear,
  isEmptySalesRecordMonth,
  mergeRemoteSalesRecordIntoLocal,
  applySalesRecordAutoCalculations,
  extractSalesRecordFieldsFromArchive,
  applyArchiveFieldsToSalesRecord,
} from "./salesRecordCore";

/**
 * Sinkronkan otomatis data Sales Record TKU untuk bulan yang baru diarsipkan (`YYYY-MM`)
 * lalu simpan permanen ke Supabase (`sales_record_tku_YYYY`) & localStorage.
 */
export async function syncSalesRecordFromArchive(params: {
  monthKey: string;
  snapshot: any;
  ylList?: any[];
  allowOverwrite?: boolean;
}): Promise<{ ok: boolean; year: string; ym: string; monthKey: string; perYlFilledCount: number; error?: string }> {
  const { monthKey: ym, snapshot, ylList, allowOverwrite = true } = params;
  const match = /^(\d{4})-(\d{2})$/.exec(String(ym || ""));
  if (!match) {
    return { ok: false, year: "", ym: String(ym || ""), monthKey: "", perYlFilledCount: 0, error: "Format bulan tidak valid" };
  }
  const yearStr = match[1];
  const monthIndex = parseInt(match[2], 10) - 1;
  if (monthIndex < 0 || monthIndex > 11) {
    return { ok: false, year: yearStr, ym, monthKey: "", perYlFilledCount: 0, error: "Indeks bulan tidak valid" };
  }
  const activeMonthKey = SALES_RECORD_MONTHS[monthIndex];
  const storageKey = `sales_record_tku_${yearStr}`;

  try {
    let baseRecord: any = null;
    try {
      const remote = await loadFromSupabase<any>(storageKey);
      if (remote && remote.bulanan) baseRecord = remote;
    } catch {
      // lanjut cek lokal
    }

    let localParsed: any = null;
    try {
      const localRaw = typeof localStorage !== "undefined" ? localStorage.getItem(storageKey) : null;
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        if (parsed && parsed.bulanan) localParsed = parsed;
      }
    } catch {
      // abaikan
    }

    if (baseRecord && localParsed) {
      baseRecord = mergeRemoteSalesRecordIntoLocal(baseRecord, localParsed).value;
    } else if (!baseRecord) {
      baseRecord = localParsed || createInitialSalesRecordForYear(yearStr, ylList);
    }

    let prevYearLookup: any = null;
    try {
      prevYearLookup = await lookupPreviousYearData(yearStr, monthIndex);
    } catch {
      // lookup tahun lalu opsional
    }

    const extracted = extractSalesRecordFieldsFromArchive({
      snapshot,
      dashboardData: snapshot?.dashboardData || snapshot?.summaryData,
      planMap: snapshot?.breakdownPlanMap || snapshot?.breakdownPlan || null,
      prevYearLookup,
    });

    const { record: updatedRecord, perYlFilledCount } = applyArchiveFieldsToSalesRecord(
      baseRecord,
      yearStr,
      monthIndex,
      extracted,
      { allowOverwrite, ylList }
    );

    const saveRes = await saveToSupabase(storageKey, updatedRecord);
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(storageKey, JSON.stringify(updatedRecord));
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("sales_record_updated", {
            detail: { year: yearStr, ym, monthKey: activeMonthKey },
          })
        );
      }
    } catch {
      // abaikan jika storage penuh
    }

    if (!saveRes.success) {
      return {
        ok: false,
        year: yearStr,
        ym,
        monthKey: activeMonthKey,
        perYlFilledCount,
        error: saveRes.error || "Gagal menyimpan Sales Record ke Supabase",
      };
    }

    return { ok: true, year: yearStr, ym, monthKey: activeMonthKey, perYlFilledCount };
  } catch (err: any) {
    return {
      ok: false,
      year: yearStr,
      ym,
      monthKey: activeMonthKey,
      perYlFilledCount: 0,
      error: err?.message || "Gagal menyinkronkan Sales Record",
    };
  }
}
