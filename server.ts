import express from "express";
import path from "path";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import compression from "compression";
import sharp from "sharp";
import { normArea, areaPrefix, areaFromName, sameArea, pickByArea, getTargetYL } from "./areaUtils.ts";
import { buildAiDataContext, buildPeriodContext, monthKeysForPeriod, resolveActiveMonth } from "./aiDataContext.ts";
import { findFaqAnswer, isWorkRelatedQuery } from "./src/lib/yakultFaq.ts";
import { DEFAULT_COMP_CONFIG, normalizeCompConfig, calcCompensation } from "./src/lib/compensation.ts";
import { kontesNormalisasi, kontesRentang } from "./src/lib/kontes.ts";
import { konvensiNormalisasi, konvensiTampilUntuk } from "./src/lib/konvensi.ts";
import { bkNotifyYlAll } from "./bkRealtime.js";
import { mountBkAdminApi, resolveYlAreaFromJossDb, resolveYlNameFromJossDb, hashToken, generateYlToken, constantTimePinEqual, createFailRateLimiter, getClientIp } from "./bkAdminApi.js";
import { foldBkPlanIntoJossDb, nextScheduledVisitDate } from "./bkBreakdown.js";
import { DEFAULT_JADWAL_CFG, jadwalFromState } from "./bkJadwal.js";
import { tbNormNama, tbWibDate, tbMatchYl, findDuplicateTbEntry, cleanTbServerData } from "./tbSyncUtils.js";
import { pathToFileURL } from "node:url";
import crypto from "node:crypto";

dotenv.config();

// Mencegah dev-server mati mendadak saat pre-warming atau background tasks
process.on("uncaughtException", (err) => {
  console.error("[Process] Uncaught Exception:", err);
});
process.on("unhandledRejection", (reason, promise) => {
  console.error("[Process] Unhandled Rejection at:", promise, "reason:", reason);
});

const app = express();

// Determine whether we are running as the development dev-server inside AI Studio sandbox
// or as the production deployment in Cloud Run.
const portArgIdx = process.argv.indexOf("--port");
const argPort = portArgIdx !== -1 && process.argv[portArgIdx + 1] ? parseInt(process.argv[portArgIdx + 1], 10) : null;

const isDev =
  process.env.npm_lifecycle_event === "dev" ||
  argPort !== null ||
  (process.env.NODE_ENV !== "production" &&
   process.env.npm_lifecycle_event !== "start" &&
   Boolean(process.env.NGINX_PORT) &&
   fs.existsSync("/etc/nginx/nginx.conf"));

// In dev sandbox: Nginx listens on port 8080 and proxies to port 3000 (DEFAULT_APP_PORT).
// In production Cloud Run: Cloud Run routes ingress traffic directly to process.env.PORT (typically 8080).
const PORT = argPort
  ? argPort
  : process.env.PORT
  ? parseInt(process.env.PORT, 10)
  : isDev
  ? parseInt(process.env.DEFAULT_APP_PORT || "3000", 10)
  : parseInt(process.env.DEFAULT_APP_PORT || "8080", 10);

const isProduction = !isDev;
const DATA_FILE = path.join(process.cwd(), "data.json");

// Helper kompresi gambar server-side agar aset di Supabase Media selalu ringan (<30KB per foto)
async function compressBase64Image(base64Str: string, maxSize = 300, quality = 75): Promise<string> {
  if (!base64Str || typeof base64Str !== "string") return base64Str;
  const match = base64Str.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
  if (!match) return base64Str;
  try {
    const buffer = Buffer.from(match[2], "base64");
    const compressedBuffer = await sharp(buffer)
      .resize({ width: maxSize, height: maxSize, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality, progressive: true })
      .toBuffer();
    return `data:image/jpeg;base64,${compressedBuffer.toString("base64")}`;
  } catch (err) {
    console.warn("Gagal kompresi foto server-side:", err);
    return base64Str;
  }
}

app.use(compression() as any);
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
// Replit routes /api to its shared API service. This prefix maps JOSS browser
// requests back to the existing /api handlers without changing their contracts.
app.use((req, _res, next) => {
  if (req.url === "/joss-api" || req.url.startsWith("/joss-api/")) {
    req.url = req.url.replace(/^\/joss-api(?=\/|$)/, "/api");
  }
  next();
});

// PENGAMAN: Express 4 tidak menangkap error dari handler async. Tanpa ini, kalau
// penyimpanan ke Supabase gagal (dan sekarang memang dilempar sebagai error), request
// akan menggantung. Semua handler dibungkus supaya error diteruskan ke error handler
// global (balasan 500 berisi pesan error), sehingga UI tahu simpan GAGAL.
for (const m of ["get", "post", "put", "delete", "patch", "all"] as const) {
  const orig = (app as any)[m].bind(app);
  (app as any)[m] = (path: any, ...handlers: any[]) => {
    if (m === "get" && handlers.length === 0) return orig(path); // app.get("setting")
    return orig(
      path,
      ...handlers.map((h: any) =>
        typeof h === "function"
          ? (req: any, res: any, next: any) => {
              try {
                const r = h(req, res, next);
                if (r && typeof r.catch === "function") r.catch(next);
              } catch (e) {
                next(e);
              }
            }
          : h
      )
    );
  };
}

// Cloud Run and container health check endpoints
app.get(["/health", "/healthz"], (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// ---------------------------------------------------------------------------
// GERBANG DATA untuk semua /api
// 1) Tunggu data Supabase selesai dimuat SEBELUM melayani request. Dulu server
//    langsung melayani request memakai data lokal/seed saat Supabase masih dimuat,
//    sehingga simpan di jendela itu bisa menimpa Supabase dengan data seed.
// 2) Kalau Supabase gagal dibaca, TOLAK penulisan (503) daripada menimpa data asli.
// 3) Penulisan diserialkan per-instance dan didahului penyegaran dari Supabase,
//    supaya instance yang cache-nya basi tidak menimpa data instance lain.
// ---------------------------------------------------------------------------
const DB_LOCK_EXEMPT = new Set([
  "/ai/chat", "/ai/evaluate-presentasi", "/gemini/evaluate", "/gemini/evaluate-yl",
  "/exportRealisasi", "/saveSupabaseConfig", "/saveSupabaseMediaConfig", "/migrateMediaToStorage", "/uploadMedia", "/deleteMediaFolder", "/mediaStatus",
]);
let dbLockTail: Promise<void> = Promise.resolve();
function acquireDbLock(): Promise<() => void> {
  let release!: () => void;
  const prev = dbLockTail;
  dbLockTail = new Promise<void>((r) => { release = r; });
  return prev.then(() => release);
}

app.use("/api", async (req, res, next) => {
  if (req.path === "/bk" || req.path.startsWith("/bk/") || req.path === "/bk-admin" || req.path.startsWith("/bk-admin/")) {
    return next();
  }
  let release: (() => void) | null = null;
  let released = false;
  const safeRelease = () => { if (!released && release) { released = true; release(); } };
  try {
    await ensureDbReady();
    const isWrite = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
    const exempt = DB_LOCK_EXEMPT.has(req.path);

    if (supabase && !remoteLoadOk && isWrite && !exempt) {
      return res.status(503).json({
        ok: false,
        error: "Server belum berhasil membaca data dari Supabase, jadi penyimpanan ditahan agar data tidak tertimpa. Coba lagi beberapa detik lagi.",
      });
    }

    if (isWrite && !exempt) {
      release = await acquireDbLock();
      res.on("close", safeRelease);
      const t = setTimeout(safeRelease, 60000);
      (t as any).unref?.();
      await refreshFromSupabaseIfStale(0);
    } else if (req.method === "GET" && supabase && remoteLoadOk && Date.now() - lastRemoteCheck >= 30000) {
      const r = await acquireDbLock();
      try { await refreshFromSupabaseIfStale(30000); } finally { r(); }
    }
    next();
  } catch (e) {
    safeRelease();
    next(e);
  }
});

// --- Supabase (database persisten) -----------------------------------------
// Server ini yang menjadi satu-satunya jalur baca/tulis data aplikasi
// (dashboard, ringkasan YL, evaluasi, transaksi, target, dst). Memakai tabel
// app_store yang sama dengan panel "Test Koneksi Supabase" di menu Setting
// Admin (key/data/updated_at) — seluruh data aplikasi disimpan sebagai SATU
// baris JSON di bawah key SUPABASE_DB_KEY. Ini memakai SUPABASE_SERVICE_ROLE_KEY
// (bukan anon key) supaya aman dipakai di sisi server dan tidak tergantung
// pada policy RLS. Kalau env belum diisi, server tetap jalan pakai data.json
// lokal seperti sebelumnya (dev/Termux) — tapi TIDAK persisten di Netlify.
function formatSupabaseUrlServer(rawUrl: string): string {
  let url = (rawUrl || "").trim();
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) {
    url = "https://" + url;
  }
  return url;
}

function isValidHttpUrlServer(urlString: string): boolean {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const SUPABASE_URL = formatSupabaseUrlServer(process.env.SUPABASE_URL || "");
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || "").trim();
const SUPABASE_DB_KEY = "main_db";

// PENTING: fetch bawaan tidak punya timeout sama sekali. Kalau project
// Supabase yang ditunjuk tidak bisa dihubungi (project lama/salah region,
// dihapus, dsb), request bisa menggantung lama tanpa pernah gagal —
// akibatnya tombol Simpan di frontend cuma muter-muter tanpa henti karena
// response dari server juga tidak pernah datang. Fetch custom ini memaksa
// setiap panggilan ke Supabase gagal (throw) dalam waktu maksimal 15 detik,
// supaya error-nya cepat kelihatan (dan bisa ditangkap oleh try/catch yang
// sudah ada di persistToSupabase/loadDataFromSupabase).
function supabaseFetchWithTimeout(timeoutMs: number = 15000) {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
  };
}

function createSupabaseClient(url: string, key: string, timeoutMs: number = 30000) {
  return createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: supabaseFetchWithTimeout(timeoutMs) as any }
  });
}

let supabase: any = null;
if (isValidHttpUrlServer(SUPABASE_URL) && SUPABASE_SERVICE_KEY) {
  try {
    supabase = createSupabaseClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, 30000);
  } catch (e: any) {
    console.warn("[Supabase] Gagal inisialisasi Supabase client di server:", e?.message || e);
    supabase = null;
  }
}

if (!supabase) {
  console.warn(
    "[Supabase] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diset atau URL tidak valid — " +
    "server memakai data.json lokal."
  );
}

// ==========================================
// 2. KLIEN SUPABASE MEDIA (AKUN KEDUA)
// Khusus menyimpan foto YL, data seragam, motivasi, & aset berat
// untuk menghemat kuota penyimpanan & egress pada akun utama.
// ==========================================
const SUPABASE_MEDIA_URL_DEFAULT = "https://wkwjmwxxdfxyfqaseuha.supabase.co";
const SUPABASE_MEDIA_KEY_DEFAULT = "sb_publishable_ZPTUqIJyJzSTb0Jazx_7ZQ_J3ciuWIH";

const SUPABASE_MEDIA_URL = formatSupabaseUrlServer(process.env.SUPABASE_MEDIA_URL || SUPABASE_MEDIA_URL_DEFAULT);
const SUPABASE_MEDIA_KEY = (process.env.SUPABASE_MEDIA_SERVICE_ROLE_KEY || process.env.SUPABASE_MEDIA_KEY || process.env.SUPABASE_MEDIA_ANON_KEY || SUPABASE_MEDIA_KEY_DEFAULT).trim();

let supabaseMedia: any = null;
if (isValidHttpUrlServer(SUPABASE_MEDIA_URL) && SUPABASE_MEDIA_KEY) {
  try {
    supabaseMedia = createSupabaseClient(SUPABASE_MEDIA_URL, SUPABASE_MEDIA_KEY, 60000);
    console.log("[Supabase Media] Secondary client diinisialisasi untuk:", SUPABASE_MEDIA_URL);
  } catch (e: any) {
    console.warn("[Supabase Media] Gagal inisialisasi client:", e?.message || e);
    supabaseMedia = null;
  }
}

// ==========================================
// SUPABASE STORAGE UNTUK FOTO YL & GAMBAR SERAGAM (hemat egress)
// Dulu foto/seragam disimpan sebagai teks base64 di dalam SATU baris app_store
// (main_db_ylPhotos / main_db_seragam). Akibatnya setiap server menyala dari nol
// dan setiap simpan 1 foto, seluruh isi baris (semua foto) ikut diunduh/ditulis ulang.
// Sekarang file gambar disimpan di Storage; baris app_store hanya memuat LINK
// pendek ke gambar. Browser mengunduh gambar langsung dari CDN Supabase dan
// menyimpannya di cache (link berversi, jadi gambar yang sama tidak diunduh ulang).
// Kalau Storage belum siap / gagal, kode otomatis kembali ke cara lama (base64)
// sehingga tidak ada foto yang hilang.
// ==========================================
const MEDIA_BUCKET = (process.env.SUPABASE_MEDIA_BUCKET || "yl-media").trim();
let mediaBucketChecked = false;
let storageFailStreak = 0;
let storageRetryAt = 0;

function storageUsable(): boolean {
  return !!supabaseMedia && Date.now() >= storageRetryAt;
}

function isInlineImage(v: any): boolean {
  return typeof v === "string" && v.startsWith("data:image/");
}

function mediaObjectPath(kind: "foto" | "seragam", key: string): string {
  const slug = String(key || "x").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "x";
  let h = 5381;
  const raw = String(key || "");
  for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
  return `${kind}/${slug}-${h.toString(36)}.jpg`;
}

async function ensureMediaBucket() {
  if (mediaBucketChecked || !supabaseMedia) return;
  mediaBucketChecked = true;
  try {
    // Hanya berhasil dengan service role key; kalau bucket sudah ada / key publik, errornya diabaikan.
    await supabaseMedia.storage.createBucket(MEDIA_BUCKET, { public: true });
  } catch {}
}

/** Upload 1 gambar (data URL) ke Storage. Mengembalikan link publik berversi, atau null kalau gagal. */
async function uploadImageToStorage(objectPath: string, dataUrl: string): Promise<string | null> {
  if (!storageUsable()) return null;
  const m = String(dataUrl).match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!m) return null;
  try {
    await ensureMediaBucket();
    const buf = Buffer.from(m[2], "base64");
    const { error } = await supabaseMedia.storage.from(MEDIA_BUCKET).upload(objectPath, buf, {
      contentType: m[1],
      upsert: true,
      cacheControl: "31536000",
    });
    if (error) throw new Error(error.message || "upload ditolak");
    storageFailStreak = 0;
    const { data } = supabaseMedia.storage.from(MEDIA_BUCKET).getPublicUrl(objectPath);
    if (!data?.publicUrl) return null;
    return `${data.publicUrl}?v=${Date.now()}`;
  } catch (e: any) {
    storageFailStreak++;
    console.warn(`[Supabase Storage] Upload ${objectPath} gagal:`, e?.message || e);
    if (storageFailStreak >= 3) {
      storageRetryAt = Date.now() + 10 * 60 * 1000; // jeda 10 menit, lalu coba lagi
      storageFailStreak = 0;
      console.warn("[Supabase Storage] Gagal 3x berturut-turut, sementara pakai penyimpanan lama (base64). Cek bucket/policy Storage.");
    }
    return null;
  }
}

/** Simpan gambar ke Storage kalau bisa. Kalau bukan data URL (sudah link/kosong) atau gagal, kembalikan apa adanya. */
async function storeImage(kind: "foto" | "seragam", key: string, value: string): Promise<string> {
  if (!isInlineImage(value)) return value;
  const url = await uploadImageToStorage(mediaObjectPath(kind, key), value);
  return url || value;
}

let storageMigrationRunning = false;

/**
 * Pindahkan gambar base64 yang masih tersisa di baris app_store (foto YL & seragam) ke Storage.
 * Aman dijalankan berulang: hanya menyentuh data yang masih base64, dan hanya mengganti
 * entri yang belum berubah sejak diunggah (tidak menimpa foto yang baru disimpan).
 */
async function migrateMediaToStorage(): Promise<{ ok: boolean; migrated: number; remaining: number; message: string }> {
  if (!supabaseMedia) return { ok: false, migrated: 0, remaining: 0, message: "Supabase Media belum aktif." };
  if (storageMigrationRunning) return { ok: true, migrated: 0, remaining: -1, message: "Migrasi sedang berjalan." };
  if (!storageUsable()) return { ok: false, migrated: 0, remaining: -1, message: "Storage sedang dijeda karena gagal berulang. Cek bucket/policy lalu coba lagi nanti." };

  const photos: Record<string, any> = cachedDb?.ylPhotos || {};
  const images: Record<string, any> = cachedDb?.seragam?.images || {};
  const photoJobs = Object.keys(photos).filter((k) => isInlineImage(photos[k]));
  const seragamJobs = Object.keys(images).filter((k) => isInlineImage(images[k]));
  if (photoJobs.length === 0 && seragamJobs.length === 0) {
    return { ok: true, migrated: 0, remaining: 0, message: "Tidak ada gambar base64 yang perlu dipindahkan." };
  }

  storageMigrationRunning = true;
  let migrated = 0;
  let remaining = 0;
  try {
    // Tahap 1 (di luar kunci): unggah gambar ke Storage
    const uploadedPhotos: Record<string, { orig: string; url: string }> = {};
    const uploadedSeragam: Record<string, { orig: string; url: string }> = {};
    for (const k of photoJobs) {
      const orig = photos[k] as string;
      const url = await uploadImageToStorage(mediaObjectPath("foto", k), orig);
      if (url) uploadedPhotos[k] = { orig, url };
      else if (!storageUsable()) break;
    }
    for (const k of seragamJobs) {
      if (!storageUsable()) break;
      const orig = images[k] as string;
      const url = await uploadImageToStorage(mediaObjectPath("seragam", k), orig);
      if (url) uploadedSeragam[k] = { orig, url };
    }

    // Tahap 2 (dalam kunci): tulis ulang baris dengan link, hanya untuk entri yang belum berubah
    const release = await acquireDbLock();
    try {
      if (Object.keys(uploadedPhotos).length > 0) {
        const { data: row } = await (supabaseMedia.from("app_store") as any).select("data").eq("key", "main_db_ylPhotos").maybeSingle();
        if (row?.data && typeof row.data === "object") {
          const data = { ...row.data };
          let n = 0;
          for (const k of Object.keys(uploadedPhotos)) {
            if (data[k] === uploadedPhotos[k].orig) { data[k] = uploadedPhotos[k].url; n++; }
          }
          if (n > 0) {
            const { error } = await (supabaseMedia.from("app_store") as any).upsert(
              [{ key: "main_db_ylPhotos", data, updated_at: new Date().toISOString() }], { onConflict: "key" });
            if (!error) {
              migrated += n;
              if (!cachedDb.ylPhotos) cachedDb.ylPhotos = {};
              for (const k of Object.keys(uploadedPhotos)) {
                if (cachedDb.ylPhotos[k] === uploadedPhotos[k].orig) cachedDb.ylPhotos[k] = uploadedPhotos[k].url;
              }
            } else {
              console.warn("[Supabase Media] Gagal menulis ulang ylPhotos:", error.message);
            }
          }
        }
      }
      if (Object.keys(uploadedSeragam).length > 0) {
        const { data: row } = await (supabaseMedia.from("app_store") as any).select("data").eq("key", "main_db_seragam").maybeSingle();
        if (row?.data && typeof row.data === "object") {
          const data = { ...row.data, images: { ...(row.data.images || {}) } };
          let n = 0;
          for (const k of Object.keys(uploadedSeragam)) {
            if (data.images[k] === uploadedSeragam[k].orig) { data.images[k] = uploadedSeragam[k].url; n++; }
          }
          if (n > 0) {
            const { error } = await (supabaseMedia.from("app_store") as any).upsert(
              [{ key: "main_db_seragam", data, updated_at: new Date().toISOString() }], { onConflict: "key" });
            if (!error) {
              migrated += n;
              if (cachedDb.seragam?.images) {
                for (const k of Object.keys(uploadedSeragam)) {
                  if (cachedDb.seragam.images[k] === uploadedSeragam[k].orig) cachedDb.seragam.images[k] = uploadedSeragam[k].url;
                }
              }
            } else {
              console.warn("[Supabase Media] Gagal menulis ulang seragam:", error.message);
            }
          }
        }
      }
      if (migrated > 0) safeWriteFile(DATA_FILE, JSON.stringify(cachedDb));
    } finally {
      release();
    }
    remaining =
      Object.values(cachedDb?.ylPhotos || {}).filter(isInlineImage).length +
      Object.values(cachedDb?.seragam?.images || {}).filter(isInlineImage).length;
    console.log(`[Supabase Storage] Migrasi gambar: ${migrated} dipindahkan, ${remaining} tersisa.`);
    return {
      ok: true, migrated, remaining,
      message: remaining === 0
        ? `Selesai: ${migrated} gambar dipindahkan ke Storage.`
        : `${migrated} gambar dipindahkan, ${remaining} masih base64 (cek bucket/policy Storage lalu jalankan lagi).`,
    };
  } catch (e: any) {
    console.warn("[Supabase Storage] Migrasi gagal:", e?.message || e);
    return { ok: false, migrated, remaining: -1, message: e?.message || "Migrasi gagal." };
  } finally {
    storageMigrationRunning = false;
  }
}

// Initialize Gemini lazily
const _aiInstances: Record<string, GoogleGenAI> = {};
function getAI(apiKey?: string): GoogleGenAI {
  const keyToUse = apiKey || process.env.GEMINI_API_KEY || "dummy";
  if (!_aiInstances[keyToUse]) {
    if (!process.env.GEMINI_API_KEY && keyToUse === "dummy") {
      console.warn("GEMINI_API_KEY is not set.");
    }
    _aiInstances[keyToUse] = new GoogleGenAI({
      apiKey: keyToUse,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return _aiInstances[keyToUse];
}

// DEFAULT KALIMAT MOTIVASI
const DEFAULT_MOTIVASI = [
  "Yakult Lady hebat bukan yang paling cepat, tapi yang paling konsisten.",
  "Capaian kecil tiap hari, jadi kemenangan besar tiap bulan.",
  "Semangat pagi ini menentukan hasil sore nanti!",
  "Pelanggan setia lahir dari pelayanan yang tulus.",
  "Jangan bandingkan hari ini dengan kemarin, kalahkan diri sendiri.",
  "Rute boleh sama, tapi semangat harus selalu baru.",
  "Kerja keras hari ini, bonus manis akhir bulan.",
  "Satu sapaan ramah bisa membuka satu pelanggan baru.",
  "Semangat menjalani hari ini dengan tulus dan penuh senyuman! 🌸",
  "Fokus pada pelayanan terbaik, senyum tulus adalah kunci keakraban dengan pelanggan! 😊",
  "Setiap botol Yakult membawa kesehatan dan kebahagiaan bagi keluarga Indonesia. 🍾",
  "Usaha dan ketekunan hari ini adalah pijakan sukses esok hari. Terus melangkah! 💪",
  "Jaga kesehatan dan selalu utamakan keselamatan dalam setiap rute aktivitas! 🛵✨",
  "Ibu adalah kebanggaan keluarga, jangan pernah lupakan itu. 💐",
  "Konsisten hari ini, panen hasil di kemudian hari. 🌾",
  "Ibu pantas dapat yang terbaik atas semua kerja kerasnya. 🎁",
  "Jangan takut lelah, karena itu tanda Ibu sedang berusaha. 💦",
  "Setiap rumah yang Ibu datangi, ada cerita perjuangan yang indah. 🏠",
  "Doa dan usaha Ibu hari ini, jawaban rezeki esok hari. 🤲",
  "Ibu tak sendiri, Yakult Lady lain juga berjuang bersama. 🤝",
  "Sukses kecil hari ini, awal dari sukses besar esok hari. 🌱",
  "Yang penting bukan seberapa berat beban, tapi seberapa kuat Ibu memikulnya. 🎒",
  "Ibu Yakult Lady, wajah senyum pembawa berkah tiap pagi. 😊",
  "Panas terik bukan alasan untuk berhenti berjuang. 🔆",
  "Rejeki sudah diatur, tugas Ibu hanya menjemputnya dengan semangat. 🙌",
  "Ibu adalah tulang punggung yang tak pernah terlihat lelah di depan keluarga. 🌾",
  "Setiap penolakan hari ini, latihan menuju keberhasilan besok. 💫",
  "Bukan soal seberapa cepat, tapi seberapa konsisten Ibu melangkah. 🐢",
  "Ibu layak bangga dengan setiap usaha yang dilakukan. 🌟",
  "Ibu adalah contoh nyata kerja keras untuk anak-anak di rumah. 👨👩👧",
  "Yakinlah, usaha Ibu tak pernah sia-sia. ✨",
  "Setiap \"tidak\" hari ini, mendekatkan pada \"iya\" berikutnya. 🔄",
  "Perjuangan Ibu hari ini, tabungan bahagia di masa depan. 💰",
  "Ibu bukan pekerja biasa, tapi penjaga kesehatan keluarga orang lain. 🌷",
  "Rezeki tak akan tertukar, teruslah berjalan dengan yakin. 🚶♀️",
  "Hari ini berat, tapi Ibu lebih kuat dari itu. 🔥",
  "Ibu inspirasi keluarga, jangan pernah ragukan diri sendiri. 💖",
  "Rezeki Ibu ada di setiap langkah dan senyuman. 😊",
  "Semangat pagi ini menentukan berkah hari ini, Bu! ☀️",
  "Ibu adalah pahlawan kecil di setiap pintu rumah pelanggan. 🏡",
  "Satu botol, sejuta manfaat. Terima kasih sudah berjuang, Bu! 🙏",
  "Ibu bukan sekadar jualan, tapi membawa kesehatan untuk banyak keluarga. ✨",
  "Lelah boleh, menyerah jangan. Semangat, Bu! 🌸",
  "Setiap langkah Ibu hari ini adalah rezeki untuk keluarga tercinta. 💪",
  "Terus percaya, rezeki Ibu sudah menunggu di depan sana. 🎯",
  "Ibu hebat, karena tak pernah berhenti mencoba. 💛",
  "Rasa lelah akan hilang, tapi hasil kerja keras akan selalu ada. 🌟",
  "Ibu kuat menghadapi terik dan hujan demi senyum anak di rumah. ☔",
  "Sekecil apapun langkah hari ini, tetap langkah maju. 👣",
  "Ibu layak dihargai atas semua perjuangan yang tak terlihat. 🌸",
  "Hari ini mungkin sulit, tapi Ibu sudah melalui yang lebih sulit dari ini. 💪",
  "Ibu Yakult Lady, penjaga kesehatan sekaligus penjaga rezeki keluarga. 🌼",
  "Ibu adalah bukti bahwa perempuan bisa jadi apa saja. 👩🌾",
  "Semangat Ibu hari ini adalah bekal untuk hari-hari berikutnya. 🎒",
  "Ibu berjalan bukan hanya dengan kaki, tapi dengan hati yang tulus. ❤️"
];

const INITIAL_YL_LIST = [
  { area: "201", nama: "Gusrina", pin: "201", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "202", nama: "Dewi Ati Ani", pin: "202", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "203", nama: "Gusrini", pin: "203", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "204", nama: "Umi Maisaroh", pin: "204", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "205", nama: "Suyik Rahmawati", pin: "205", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "206", nama: "Ria Resti W", pin: "206", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "207", nama: "Endang Setiowati", pin: "207", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "208", nama: "Wakiah", pin: "208", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "209", nama: "Titis", pin: "209", status: "Aktif", tanggalDaftar: "2026-01-01" },
  { area: "210", nama: "Eni", pin: "210", status: "Aktif", tanggalDaftar: "2026-01-01" }
];


const cleanYlName = (fullName: string): string => {
  if (!fullName) return "";
  let s = fullName.trim();
  s = s.replace(/^Area\s+\d+\s*[-_:]?\s*/i, "").trim();
  s = s.replace(/^\d+\s*[-_:]?\s*/, "").trim();
  s = s.replace(/^Area\s+[-_:]?\s*/i, "").trim();
  return s || fullName;
};

const cleanEmptyTransactions = (db: any) => {
  if (!db.transactions || !Array.isArray(db.transactions)) return;
  db.transactions = db.transactions.filter((tx: any) => {
    const fieldsToCheck = [
      'tot_yo', 'tot_om', 'tot_os', 'tot_yt',
      'rmh_yo', 'rmh_om', 'rmh_os', 'rmh_yt',
      'psr_yo', 'psr_om', 'psr_os', 'psr_yt',
      'skh_yo', 'skh_om', 'skh_os', 'skh_yt',
      'ktr_yo', 'ktr_om', 'ktr_os', 'ktr_yt',
      'tk_yo', 'tk_om', 'tk_os', 'tk_yt',
      'ib_yo', 'ib_om', 'ib_os', 'ib_yt',
      'bb_yo', 'bb_om', 'bb_os', 'bb_yt',
      'pb_p', 'pb_s', 'f_plg', 'f_rk', 'f_ra', 'f_rb',
      'apk_plg', 'apk_botol',
      'plan_yo', 'plan_om', 'plan_os', 'plan_yt'
    ];
    return fieldsToCheck.some(field => (Number(tx[field]) || 0) !== 0);
  });
};

// Kalau tanggal itu sudah punya data LHPP, BB mengikuti LHPP (jangan ditimpa form YL)
const hasLhppBb = (db: any, tanggal: string, area: string | null, cleanName: string) => {
  const day = db.lhppPdm?.[tanggal];
  if (!day) return false;
  return !!((area && day[area]) || (cleanName && day[cleanName]));
};

// INITIAL SEED DATA FOR SIMULATOR
const INITIAL_DATA = {
  scriptUrl: "",
  managerPin: "1111",
  ylList: INITIAL_YL_LIST,
  ylPins: INITIAL_YL_LIST.reduce((acc: any, curr) => {
    acc[curr.pin] = curr.nama;
    return acc;
  }, {}),
  compensationConfig: DEFAULT_COMP_CONFIG,
  motivasi: {
    list: [...DEFAULT_MOTIVASI],
    terpilih: [...DEFAULT_MOTIVASI],
    intervalDetik: 5,
    enabled: true,
    chatbotName: "Zuzu",
    tkuName: "DP Jember 1"
  },
  seragam: { images: {}, schedules: {} },
  ca25: 0,
  bl38: 0,
  targetTKU: {
    target: 0, target_yo: 0, target_om: 0, target_os: 0, target_yt: 0,
    bln_lalu: 0, bln_lalu_yo: 0, bln_lalu_om: 0, bln_lalu_os: 0, bln_lalu_yt: 0,
    thn_lalu: 0, thn_lalu_yo: 0, thn_lalu_om: 0, thn_lalu_os: 0, thn_lalu_yt: 0
  },
  targetYL: INITIAL_YL_LIST.reduce((acc: any, curr) => {
    acc[`${curr.area}_2026-07`] = { target: 0, bln_lalu: 0, thn_lalu: 0, plg: 0, rk: 0, ra: 0, rb: 0, totalPb: 0, totalBb: 0, totalSampahBotol: 0 };
    return acc;
  }, {}),
  transactions: [] as any[]
};

// In-memory cache of data.json so repeated requests (dashboard polling etc.)
// don't re-read + re-parse the whole file from disk every single time.
// Writes are debounced instead of hitting the disk synchronously on every
// save, which was blocking the Node event loop and slowing every other
// request down. dashboardCacheDirty tracks whether the cached dashboard
// calculation below is stale.
let cachedDb: any = null;
let writeTimeout: ReturnType<typeof setTimeout> | null = null;
let dashboardDP1Cache: any = null;
let dashboardCacheDirty = true;
// Versi data in-memory: naik setiap data berubah (simpan lokal / disegarkan dari Supabase).
// Dipakai klien manajer untuk polling murah (/api/getDataVersion) tanpa unduh ulang dashboard
// 230 KB setiap 20 detik. bootId acak supaya pindah instance server = versi berbeda.
const DATA_BOOT_ID = Math.random().toString(36).slice(2, 8);
let dataVersion = 0;
let bkAdminHandle: {
  repo?: any;
  bkApiRepo?: any;
  syncYlsFromDb?: (db: any, opts?: { deactivateMissing?: boolean }) => Promise<any>;
  syncMastersForDb?: (db: any, opts?: { bulan?: string; areas?: string[]; oleh?: string }) => Promise<any>;
  computeTeamEval?: (ym: string) => Promise<any>;
  computeMetricsForMonth?: (ym: string, opts?: { targetDateStr?: string | null; targetDatesByArea?: Record<string, string> | null }) => Promise<any>;
  computeDailyEvalForYl?: (ym: string, opts?: { area?: string; name?: string }) => Promise<any>;
  computeDailyEvalAll?: (ym: string) => Promise<Record<string, { nama: string; days: Record<string, { pbPagi?: number; pbSore?: number; sampah?: number }> }>>;
} | null = null;

// Kunci token sesi: pakai env SESSION_SECRET; kalau kosong, simpan kunci acak ke file agar TIDAK berubah saat server restart
// (kunci yang berubah tiap restart membuat semua token YL tidak valid sekaligus -> data tidak sinkron).
function loadBkSessionSecret(): string {
  const env = String(process.env.SESSION_SECRET || "").trim();
  if (env) return env;
  const f = path.join(path.dirname(DATA_FILE), ".bk-session-secret");
  try {
    const cur = fs.readFileSync(f, "utf8").trim();
    if (cur.length >= 32) return cur;
  } catch { /* belum ada: buat baru */ }
  const fresh = crypto.randomBytes(32).toString("hex");
  try { fs.writeFileSync(f, fresh, { mode: 0o600 }); } catch (e) { console.error("[bk] gagal menyimpan kunci sesi:", (e as Error).message); }
  return fresh;
}
const BK_SESSION_SECRET = loadBkSessionSecret();
const bkLoginLimiter = createFailRateLimiter({ maxAttempts: 12, windowMs: 15 * 60 * 1000 });

function signBkSessionToken(ylId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ yl: ylId, exp: Date.now() + 90 * 24 * 60 * 60 * 1000 }),
    "utf8"
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", BK_SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyBkSessionToken(ylId: string, token: string): boolean {
  if (!ylId || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;
  try {
    const expectedSig = crypto.createHmac("sha256", BK_SESSION_SECRET).update(payload).digest("base64url");
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return parsed?.yl === ylId && Number(parsed?.exp || 0) > Date.now();
  } catch {
    return false;
  }
}

// Mode tanpa token (default): YL terdaftar & aktif cukup memakai yl_id-nya, tidak perlu login ulang bila token hangus.
// Set env BK_STRICT_AUTH=1 untuk mewajibkan token sesi lagi.
const BK_LENIENT_AUTH = String(process.env.BK_STRICT_AUTH || "") !== "1";
async function verifyYlAccess(ylId: string, token: string): Promise<boolean> {
  if (!ylId) return false;
  if (verifyBkSessionToken(ylId, token)) return true;
  if (!BK_LENIENT_AUTH) return false;
  try {
    const row = await bkAdminHandle?.repo?.getYlById?.(ylId);
    if (row && row.aktif !== false) return true;
  } catch { /* lanjut cek daftar lokal */ }
  const list: any[] = Array.isArray(loadData().ylList) ? loadData().ylList : INITIAL_YL_LIST;
  return list.some((y: any) => y && String(y.status || "").toLowerCase() !== "off" && [y.kodeYl, y.nik, y.yl_id].some((v: any) => v && String(v) === ylId));
}


// ---------------------------------------------------------------------------
// Perangkat HP per akun YL: model, terakhir aktif, dan lokasi terakhir.
// Dicatat dari permintaan sinkron BK yang sudah ada (pull/push/sesi/jejak). Lokasi hanya
// masuk bila HP memang sedang mengirim titik jejak (sesi kerja berjalan dan Joss terbuka).
// ---------------------------------------------------------------------------
let ylDeviceSaveAt = 0;
function ylDeviceLabelFromUa(ua: string): string {
  const u = String(ua || "");
  let model = "";
  const am = u.match(/Android[ \d.]*;\s*([^;)]+?)(?:\s+Build|\))/i);
  if (am) model = am[1].trim();
  else if (/iPhone/i.test(u)) model = "iPhone";
  else if (/iPad/i.test(u)) model = "iPad";
  else if (/Windows/i.test(u)) model = "Windows";
  else if (/Macintosh/i.test(u)) model = "Mac";
  let os = "";
  const av = u.match(/Android ([\d.]+)/i);
  const iv = u.match(/OS (\d+[_\d]*) like Mac/i);
  if (av) os = `Android ${av[1]}`; else if (iv) os = `iOS ${iv[1].replace(/_/g, ".")}`;
  const br = /SamsungBrowser/i.test(u) ? "Samsung Internet" : /Edg\//i.test(u) ? "Edge" : /Firefox/i.test(u) ? "Firefox" : /; wv\)/i.test(u) ? "Apk/WebView" : /Chrome/i.test(u) ? "Chrome" : /Safari/i.test(u) ? "Safari" : "";
  return [model || "HP tidak dikenal", os, br].filter(Boolean).join(" · ").slice(0, 80);
}
function recordYlDevice(info: { yl: string; kind: string; body: any; ua: string }) {
  const yl = String(info?.yl || "").trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(yl)) return;
  const body = info.body || {};
  const ua = String(info.ua || "").slice(0, 300);
  const rawId = String(body.device_id || "").trim();
  const id = /^[A-Za-z0-9_-]{6,64}$/.test(rawId)
    ? rawId
    : "ua_" + crypto.createHash("sha1").update(ua || "unknown").digest("hex").slice(0, 12);
  const custom = String(body.device_label || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60);
  const label = custom || ylDeviceLabelFromUa(ua);
  const db: any = loadData();
  if (!db.ylDevices || typeof db.ylDevices !== "object") db.ylDevices = {};
  if (!db.ylDevices[yl]) db.ylDevices[yl] = {};
  const now = Date.now();
  let d = db.ylDevices[yl][id];
  let perluSimpan = false;
  if (!d) {
    // Batasi jumlah HP per akun agar data tidak membengkak.
    const ids = Object.keys(db.ylDevices[yl]);
    if (ids.length >= 8) {
      ids.sort((a, b) => (db.ylDevices[yl][a].last || 0) - (db.ylDevices[yl][b].last || 0));
      delete db.ylDevices[yl][ids[0]];
    }
    d = db.ylDevices[yl][id] = { id, label, ua, first: now, last: now, n: 0 };
    perluSimpan = true;
  }
  if (d.label !== label) { d.label = label; perluSimpan = true; }
  if (now - (d.last || 0) > 5 * 60 * 1000) perluSimpan = true;
  d.last = now;
  d.n = (d.n || 0) + 1;
  if (info.kind === "jejak" && Array.isArray(body.points) && body.points.length) {
    const pts = body.points.filter((p: any) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Number.isFinite(Number(p.t)));
    pts.sort((a: any, b: any) => Number(a.t) - Number(b.t));
    const p = pts[pts.length - 1];
    if (p && Number(p.t) > (d.loc?.t || 0)) {
      d.loc = { lat: Number(p.lat), lng: Number(p.lng), acc: p.acc == null ? null : Math.round(Number(p.acc)), t: Number(p.t) };
      if (now - ylDeviceSaveAt > 30 * 1000) perluSimpan = true;
    }
  }
  if (perluSimpan) {
    ylDeviceSaveAt = now;
    void saveData(db).catch((e: any) => console.warn("[ylDevices] gagal simpan:", e?.message || e));
  }
}
function catatAksesLokasi(db: any, yl: string, aksi: string) {
  if (!Array.isArray(db.ylLokasiLog)) db.ylLokasiLog = [];
  db.ylLokasiLog.push({ t: Date.now(), yl, aksi });
  if (db.ylLokasiLog.length > 300) db.ylLokasiLog = db.ylLokasiLog.slice(-300);
}

function isManagerReq(req: express.Request, db: any): boolean {
  const roleRaw = String(req.headers["x-joss-role"] || "").trim().toLowerCase();
  if (roleRaw !== "manager" && roleRaw !== "a") return false;
  const pinHeader = String(req.headers["x-joss-pin"] || "").trim();
  const expectedPin = String(db?.managerPin || "1111").trim();
  return Boolean(pinHeader && expectedPin && constantTimePinEqual(pinHeader, expectedPin));
}

const BK_SERAGAM_LABELS: Record<string, string> = {
  yellow: "Yakult Mangga",
  blue: "Yakult Light",
  red: "Yes Everyday",
};

async function syncBkSeragamFromJossSchedules(schedules: any) {
  if (!bkAdminHandle?.repo || typeof bkAdminHandle.repo.saveSeragam !== "function") return;
  if (!schedules || typeof schedules !== "object") return;
  const cleanItems: Record<string, string> = {};
  for (const ym of Object.keys(schedules)) {
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    const monthMap = schedules[ym];
    if (!monthMap || typeof monthMap !== "object") continue;
    for (const dayKey of Object.keys(monthMap)) {
      const dayNum = Number(dayKey);
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) continue;
      const rawCode = String(monthMap[dayKey] || "").trim();
      if (!rawCode) continue;
      const isoDate = `${ym}-${String(dayNum).padStart(2, "0")}`;
      cleanItems[isoDate] = BK_SERAGAM_LABELS[rawCode] || rawCode.slice(0, 60);
    }
  }
  if (Object.keys(cleanItems).length > 0) {
    try {
      await bkAdminHandle.repo.saveSeragam(cleanItems);
    } catch (err: any) {
      console.warn("[bkAdminApi] Gagal sinkron seragam ke BK:", err?.message || err);
    }
  }
}

const BK_CUTOFF_MONTH = "2026-12";

async function getBkMonthMetricsSafe(month?: string | null, opts: { targetDateStr?: string | null; targetDatesByArea?: Record<string, string> | null } = {}) {
  const ym = String(month || "").trim();
  if (!ym || ym < BK_CUTOFF_MONTH) return null;
  if (!bkAdminHandle || typeof bkAdminHandle.computeMetricsForMonth !== "function") return null;
  try {
    return await bkAdminHandle.computeMetricsForMonth(ym, opts);
  } catch (err: any) {
    console.warn("[bkMetrics] Gagal menghitung metrik BK:", err?.message || err);
    return null;
  }
}

async function syncBkYlsFromDb(db: any, opts: { deactivateMissing?: boolean } = {}) {
  if (!bkAdminHandle || typeof bkAdminHandle.syncYlsFromDb !== "function") return;
  try {
    await bkAdminHandle.syncYlsFromDb(db, opts);
  } catch (err: any) {
    console.warn("[bkAdminApi] Sinkronisasi otomatis daftar YL ke BK dilewati:", err?.message || err);
  }
}

function triggerBkMasterSync(db: any, opts: { bulan?: string; areas?: string[]; oleh?: string } = {}) {
  if (!bkAdminHandle || typeof bkAdminHandle.syncMastersForDb !== "function") return;
  Promise.resolve()
    .then(async () => {
      await syncBkYlsFromDb(db, { deactivateMissing: false });
      return bkAdminHandle!.syncMastersForDb!(db, opts);
    })
    .catch((err) => {
      console.warn("[bkAdminApi] Sinkronisasi otomatis bk_master dilewati:", err?.message || err);
    });
}

function safeWriteFile(filePath: string, content: string) {
  try {
    fs.writeFileSync(filePath, content, "utf8");
  } catch (err: any) {
    console.warn("Disk write skipped (serverless/read-only filesystem):", err?.message || err);
  }
}

function flushPendingWrite() {
  if (writeTimeout) {
    clearTimeout(writeTimeout);
    writeTimeout = null;
  }
  if (cachedDb) {
    safeWriteFile(DATA_FILE, JSON.stringify(cachedDb));
  }
}

// Make sure we don't lose the last unsaved change if the process exits.
process.on("exit", flushPendingWrite);
process.on("SIGINT", () => { flushPendingWrite(); process.exit(0); });
process.on("SIGTERM", () => { flushPendingWrite(); process.exit(0); });
process.on("unhandledRejection", (reason) => {
  console.warn("[Process] Unhandled Rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[Process] Uncaught Exception:", err);
});

// Pastikan field wajib selalu ada, baik data berasal dari Supabase maupun
// dari data.json lokal (dev tanpa Supabase). Data contoh bulan 2026-07 hanya
function deduplicateTransactions(txList: any[]) {
  if (!Array.isArray(txList) || txList.length === 0) return txList || [];
  
  const map: Record<string, any> = {};
  const orderedKeys: string[] = [];

  txList.forEach(t => {
    if (!t || !t.tanggal) return;
    let area = normArea(t.area) || (t.nama ? areaFromName(t.nama) : "");
    const cleanName = cleanYlName(t.nama || "");
    const key = `${t.tanggal}_${area || cleanName || t.nama}`;
    
    if (!map[key]) {
      map[key] = { ...t, area: area || t.area || "" };
      orderedKeys.push(key);
    } else {
      const existing = map[key];
      Object.keys(t).forEach(prop => {
        const val = t[prop];
        if (val !== undefined && val !== null && val !== 0 && val !== "") {
          existing[prop] = val;
        } else if (existing[prop] === undefined || existing[prop] === null) {
          existing[prop] = val;
        }
      });
      const secYo = (existing.rmh_yo||0) + (existing.psr_yo||0) + (existing.skh_yo||0) + (existing.ktr_yo||0) + (existing.tk_yo||0) + (existing.ib_yo||0);
      const secOm = (existing.rmh_om||0) + (existing.psr_om||0) + (existing.skh_om||0) + (existing.ktr_om||0) + (existing.tk_om||0) + (existing.ib_om||0);
      const secOs = (existing.rmh_os||0) + (existing.psr_os||0) + (existing.skh_os||0) + (existing.ktr_os||0) + (existing.tk_os||0) + (existing.ib_os||0);
      const secYt = (existing.rmh_yt||0) + (existing.psr_yt||0) + (existing.skh_yt||0) + (existing.ktr_yt||0) + (existing.tk_yt||0) + (existing.ib_yt||0);
      
      if (secYo > 0) existing.tot_yo = secYo;
      if (secOm > 0) existing.tot_om = secOm;
      if (secOs > 0) existing.tot_os = secOs;
      if (secYt > 0) existing.tot_yt = secYt;
    }
  });

  return orderedKeys.map(k => map[k]);
}

function syncBreakdownRealisasiToTransactions(db: any, targetMonth?: string) {
  if (!db || !db.breakdownRealisasi || typeof db.breakdownRealisasi !== "object") return;
  if (!db.transactions) db.transactions = [];

  const ylList = db.ylList || INITIAL_YL_LIST;
  const months = targetMonth ? [targetMonth] : Object.keys(db.breakdownRealisasi);

  months.forEach(month => {
    const monthData = db.breakdownRealisasi[month];
    if (!monthData || typeof monthData !== "object") return;

    Object.keys(monthData).forEach(areaKey => {
      const areaItem = monthData[areaKey];
      if (!areaItem || !areaItem.days || typeof areaItem.days !== "object") return;

      const yl = ylList.find((y: any) => y.area === areaKey || sameArea(y.area, areaKey));
      const cleanName = yl ? cleanYlName(yl.nama) : "";
      const fullName = yl ? `${areaKey} - ${cleanName}` : areaKey;

      Object.keys(areaItem.days).forEach(dayKey => {
        const dNum = parseInt(dayKey, 10);
        if (isNaN(dNum) || dNum < 1 || dNum > 31) return;

        const dayObj = areaItem.days[dayKey];
        const yo = Number(dayObj?.yo) || 0;
        const om = Number(dayObj?.om) || 0;
        const os = Number(dayObj?.os) || 0;
        const yt = Number(dayObj?.yt) || 0;
        const total = yo + om + os + yt;

        const dayPadded = String(dNum).padStart(2, "0");
        const targetDate = `${month}-${dayPadded}`;

        const existingIdx = db.transactions.findIndex((t: any) => {
          const matchDate = t.tanggal === targetDate;
          const matchArea = (t.area && sameArea(t.area, areaKey)) ||
                            (t.nama && (String(t.nama).startsWith(areaKey) || sameArea(areaFromName(t.nama), areaKey) || (cleanName && cleanYlName(t.nama) === cleanName)));
          return matchDate && matchArea;
        });

        if (existingIdx !== -1) {
          const tx = db.transactions[existingIdx];
          const hasExistingSector = (Number(tx.rmh_yo)||0) + (Number(tx.psr_yo)||0) + (Number(tx.skh_yo)||0) + 
                                    (Number(tx.ktr_yo)||0) + (Number(tx.tk_yo)||0) + (Number(tx.ib_yo)||0) > 0 || 
                                    (Number(tx.f_plg)||0) > 0 || (Number(tx.bb_yo)||0) > 0;
          
          if (total <= 0) {
            // HANYA nolkan jika transaksi ini TIDAK memiliki rincian sektor dari input YL
            if (!hasExistingSector) {
              tx.tot_yo = 0;
              tx.tot_om = 0;
              tx.tot_os = 0;
              tx.tot_yt = 0;
            }
            return;
          }

          if (!hasExistingSector) {
            tx.tot_yo = yo;
            tx.tot_om = om;
            tx.tot_os = os;
            tx.tot_yt = yt;
          } else {
            if (tx.tot_yo === 0 && yo > 0) tx.tot_yo = yo;
            if (tx.tot_om === 0 && om > 0) tx.tot_om = om;
            if (tx.tot_os === 0 && os > 0) tx.tot_os = os;
            if (tx.tot_yt === 0 && yt > 0) tx.tot_yt = yt;
          }
          if (!tx.area) tx.area = areaKey;
          if (!tx.nama || !tx.nama.startsWith(areaKey)) tx.nama = fullName;
        } else if (total > 0) {
          db.transactions.push({
            tanggal: targetDate,
            nama: fullName,
            area: areaKey,
            tot_yo: yo,
            tot_om: om,
            tot_os: os,
            tot_yt: yt,
            rmh_yo: 0, rmh_om: 0, rmh_os: 0, rmh_yt: 0,
            psr_yo: 0, psr_om: 0, psr_os: 0, psr_yt: 0,
            skh_yo: 0, skh_om: 0, skh_os: 0, skh_yt: 0,
            ktr_yo: 0, ktr_om: 0, ktr_os: 0, ktr_yt: 0,
            tk_yo: 0, tk_om: 0, tk_os: 0, tk_yt: 0,
            ib_yo: 0, ib_om: 0, ib_os: 0, ib_yt: 0,
            bb_yo: 0, bb_om: 0, bb_os: 0, bb_yt: 0,
            pb_p: 0, pb_s: 0,
            f_plg: 0, f_rk: 0, f_ra: 0, f_rb: 0,
            apk_plg: 0, apk_botol: 0
          });
        }
      });
    });
  });

  db.transactions = deduplicateTransactions(db.transactions);
}

// dipakai sebagai isian awal kalau memang belum ada data BD/Realisasi sama
// sekali (pemakaian pertama kali).
function normalizeDb(db: any) {
  if (!db.ylList || !Array.isArray(db.ylList)) {
    db.ylList = INITIAL_YL_LIST;
    db.ylPins = INITIAL_YL_LIST.reduce((acc: any, curr) => {
      acc[curr.pin] = curr.nama;
      return acc;
    }, {});
  }
  if (!db.compensationConfig) {
    db.compensationConfig = DEFAULT_COMP_CONFIG;
  } else if (typeof db.compensationConfig.pphRate !== "number" || isNaN(db.compensationConfig.pphRate)) {
    db.compensationConfig.pphRate = 2.5;
  }
  if (!db.transactions || !Array.isArray(db.transactions)) {
    db.transactions = [];
  } else {
    db.transactions = deduplicateTransactions(db.transactions);
    db.transactions.forEach((t: any) => {
      const secYo = (t.rmh_yo||0) + (t.psr_yo||0) + (t.skh_yo||0) + (t.ktr_yo||0) + (t.tk_yo||0) + (t.ib_yo||0);
      const secOm = (t.rmh_om||0) + (t.psr_om||0) + (t.skh_om||0) + (t.ktr_om||0) + (t.tk_om||0) + (t.ib_om||0);
      const secOs = (t.rmh_os||0) + (t.psr_os||0) + (t.skh_os||0) + (t.ktr_os||0) + (t.tk_os||0) + (t.ib_os||0);
      const secYt = (t.rmh_yt||0) + (t.psr_yt||0) + (t.skh_yt||0) + (t.ktr_yt||0) + (t.tk_yt||0) + (t.ib_yt||0);

      if (secYo > 0 && (!t.tot_yo || t.tot_yo === 0)) t.tot_yo = secYo;
      if (secOm > 0 && (!t.tot_om || t.tot_om === 0)) t.tot_om = secOm;
      if (secOs > 0 && (!t.tot_os || t.tot_os === 0)) t.tot_os = secOs;
      if (secYt > 0 && (!t.tot_yt || t.tot_yt === 0)) t.tot_yt = secYt;
    });
  }
  // Kontes lama (Papan Kontes manual) sudah diganti menu Kontes baru: buang sisa datanya.
  if ("kontes" in db) delete db.kontes;
  if (!db.targetYL || typeof db.targetYL !== "object") {
    db.targetYL = {};
  }
  if (!db.breakdownPlan || typeof db.breakdownPlan !== "object") {
    db.breakdownPlan = {};
  }
  if (!db.breakdownRealisasi || typeof db.breakdownRealisasi !== "object") {
    db.breakdownRealisasi = {};
  }
  if (!db.potensiTembus || typeof db.potensiTembus !== "object") {
    db.potensiTembus = {};
  }

  // FIX: sebelumnya blok ini selalu menyuntik ulang "sample data" 2026-07 setiap kali
  // breakdownRealisasi/breakdownPlan bulan itu kosong. Karena normalizeDb() dipanggil lagi
  // setiap server cold-start (Cloud Run scale-to-zero), data yang sudah di-reset oleh user
  // muncul kembali seolah reset tidak berhasil. Sekarang seeding hanya dijalankan SEKALI
  // (saat db benar-benar baru pertama kali dibuat), ditandai dengan flag db._sampleJulySeeded.
  // Data contoh (dummy) Juli 2026 SUDAH DIHAPUS: sebelumnya disuntikkan ke database asli
  // sekali saja. Flag tetap diset agar tidak ada yang menyuntikkannya lagi.
  if (db._sampleJulySeeded === undefined) db._sampleJulySeeded = true;

  syncBreakdownRealisasiToTransactions(db);

  return db;
}

// Baca data.json lokal (fallback kalau Supabase belum dikonfigurasi, atau
// untuk dev lokal/Termux tanpa Supabase sama sekali).
function buildDbFromLocal() {
  let db;
  if (!fs.existsSync(DATA_FILE)) {
    db = INITIAL_DATA;
    safeWriteFile(DATA_FILE, JSON.stringify(db));
  } else {
    try {
      const raw = fs.readFileSync(DATA_FILE, "utf-8");
      db = JSON.parse(raw);
    } catch (e) {
      db = INITIAL_DATA;
    }
  }
  return normalizeDb(db);
}

// Baca data dari Supabase (tabel app_store, satu baris JSON di bawah key
// SUPABASE_DB_KEY — tabel yang sama dipakai panel "Test Koneksi" di Setting
// Admin). Return null kalau Supabase belum dikonfigurasi, tabelnya kosong,
let lastSavedDb: any = {};
// Status sinkronisasi dengan Supabase Utama
let remoteLoadOk = false;            // true = data remote sukses dibaca (atau memang kosong / tanpa Supabase)
let lastRemoteCheck = 0;             // kapan terakhir cek perubahan remote
let lastLoadFailAt = 0;              // kapan terakhir gagal memuat (untuk jeda retry)
let dbLoading = false;
let missingCriticalKeys: string[] = [];
const remoteStamp: Record<string, number> = {}; // updated_at (ms) terakhir yang kita ketahui per key
function stampOf(v: any): number {
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

// Kunci data yang dikecualikan dari penyimpanan Supabase Utama (penjualan)
// karena dipindahkan ke Supabase Media (Akun Kedua)
const HEAVY_KEYS = new Set(["ylPhotos", "seragam", "motivasi", "motivationalQuote"]);
let ylPhotosRemoteLoaded = false;
let seragamRemoteLoaded = false;

// atau terjadi error (supaya bisa fallback ke data lokal).
// Versi STRICT: melempar error kalau Supabase gagal dibaca. Return null HANYA kalau
// Supabase tidak dikonfigurasi atau tabelnya memang kosong. Pembedaan ini penting:
// dulu error baca dianggap "kosong" lalu data seed ditulis menimpa data asli.
async function loadDataFromSupabaseStrict(): Promise<any | null> {
  if (!supabase) return null;
  // 1. Cek apakah sudah ada data pecahan (kecualikan foto, seragam, & motivasi agar tidak boros egress saat startup)
  const { data: splitData, error: splitError } = await (supabase.from("app_store") as any)
    .select("key, data, updated_at")
    .like("key", "main_db_%")
    .neq("key", "main_db_ylPhotos")
    .neq("key", "main_db_seragam")
    .neq("key", "main_db_motivasi");

  if (splitError) {
    throw new Error("Gagal membaca data pecahan: " + splitError.message);
  }

  if (splitData && splitData.length > 0) {
    const db: any = {};
    for (const k of Object.keys(remoteStamp)) delete remoteStamp[k];
    for (const row of splitData) {
      const prop = row.key.replace("main_db_", "");
      db[prop] = row.data;
      remoteStamp[prop] = stampOf(row.updated_at);
    }

    // Pastikan ylList tidak mengandung base64 foto (pindahkan ke ylPhotos jika ada)
    if (Array.isArray(db.ylList)) {
      let hasPhotoInYlList = false;
      db.ylList.forEach((y: any) => {
        if (y.foto) {
          hasPhotoInYlList = true;
          if (!db.ylPhotos) db.ylPhotos = {};
          if (!db.ylPhotos[y.nama]) db.ylPhotos[y.nama] = y.foto;
          delete y.foto;
        }
      });
      if (hasPhotoInYlList) {
        (supabase.from("app_store") as any).upsert([
          { key: "main_db_ylList", data: db.ylList, updated_at: new Date().toISOString() }
        ], { onConflict: "key" }).then(() => {
          console.log("[Supabase] Sukses membersihkan foto dari main_db_ylList");
        }).catch(() => {});
      }
    }

    // Catat key penting yang TIDAK ada di remote (mis. gagal import saat migrasi).
    // normalizeDb() akan mengisinya dengan data seed; lihat ensureDbReady() agar seed
    // itu tidak ditulis diam-diam menimpa Supabase.
    missingCriticalKeys = ["ylList", "transactions", "compensationConfig", "breakdownRealisasi"].filter((k) => !(k in db));

    lastSavedDb = JSON.parse(JSON.stringify(db)); // Simpan baseline untuk perbandingan
    return db;
  }

  // 2. Fallback: ambil data utuh lama jika belum dipecah
  const { data: legacyData, error: legacyError } = await (supabase.from("app_store") as any)
    .select("data")
    .eq("key", SUPABASE_DB_KEY)
    .maybeSingle();

  if (legacyError) {
    throw new Error("Gagal membaca data awal: " + legacyError.message);
  }
  if (!legacyData || !legacyData.data) return null; // belum pernah ada data tersimpan di Supabase

  // Kosongkan baseline agar penyimpanan pertama berikutnya akan meng-upsert semua key sebagai pecahan
  lastSavedDb = {};
  for (const k of Object.keys(remoteStamp)) delete remoteStamp[k];
  return legacyData.data;
}

// Versi lama (tidak melempar error) — dipakai jalur yang memang butuh fallback null.
async function loadDataFromSupabase(): Promise<any | null> {
  try {
    return await loadDataFromSupabaseStrict();
  } catch (e: any) {
    console.error("[Supabase] Exception membaca data awal:", e?.message || e);
    return null;
  }
}

// Menyegarkan cache in-memory dari Supabase kalau instance lain sudah mengubah data.
// Cukup murah: hanya membaca (key, updated_at); isi baris hanya diambil untuk key yang berubah.
async function refreshFromSupabaseIfStale(minIntervalMs: number): Promise<void> {
  if (!supabase || !remoteLoadOk || !cachedDb) return;
  if (minIntervalMs > 0 && Date.now() - lastRemoteCheck < minIntervalMs) return;
  try {
    const { data: metas, error } = await (supabase.from("app_store") as any)
      .select("key, updated_at")
      .like("key", "main_db_%")
      .neq("key", "main_db_ylPhotos")
      .neq("key", "main_db_seragam")
      .neq("key", "main_db_motivasi");
    if (error || !Array.isArray(metas)) {
      if (error) console.warn("[Supabase] Gagal cek perubahan remote:", error.message);
      return;
    }
    lastRemoteCheck = Date.now();

    const staleKeys: string[] = [];
    for (const m of metas) {
      const prop = String(m.key).replace("main_db_", "");
      if (HEAVY_KEYS.has(prop)) continue;
      if (remoteStamp[prop] !== stampOf(m.updated_at)) staleKeys.push(m.key);
    }
    if (staleKeys.length === 0) return;

    const { data: rows, error: rowErr } = await (supabase.from("app_store") as any)
      .select("key, data, updated_at")
      .in("key", staleKeys);
    if (rowErr || !Array.isArray(rows)) {
      if (rowErr) console.warn("[Supabase] Gagal menyegarkan data remote:", rowErr.message);
      return;
    }
    for (const row of rows) {
      const prop = String(row.key).replace("main_db_", "");
      cachedDb[prop] = row.data;
      lastSavedDb[prop] = JSON.parse(JSON.stringify(row.data));
      remoteStamp[prop] = stampOf(row.updated_at);
    }
    dashboardCacheDirty = true;
    dataVersion++;
    console.log("[Supabase] Cache disegarkan dari remote untuk key:", staleKeys.join(", "));
  } catch (e: any) {
    console.warn("[Supabase] Exception saat menyegarkan data remote:", e?.message || e);
  }
}

// Menyimpan hanya sebagian (partial) objek db yang berubah ke Supabase
// dengan memecah property root (seperti db.transactions) ke row yang berbeda.
// Semua pemanggil diantre (satu per satu) dan MENUNGGU sampai data benar-benar
// tertulis. Kalau gagal (setelah 1x ulang) fungsi MELEMPAR error — sebelumnya error
// hanya dicatat di log sehingga UI tetap menampilkan "berhasil" padahal tidak tersimpan.
let persistChain: Promise<void> = Promise.resolve();

async function doPersist(db: any): Promise<void> {
  if (!supabase) return;
  const updates: any[] = [];
  for (const key of Object.keys(db)) {
    // Foto & seragam disimpan melalui endpoint khusus (/api/saveYlFoto, /api/saveSeragam)
    // untuk menghemat egress dan mencegah overhead komparasi string MB
    if (HEAVY_KEYS.has(key)) continue;
    // Bandingkan secara deep untuk melihat apakah ada perubahan
    if (JSON.stringify(db[key]) !== JSON.stringify(lastSavedDb[key])) {
      updates.push({ key: `main_db_${key}`, data: db[key], updated_at: new Date().toISOString() });
    }
  }
  if (updates.length === 0) return;

  let lastErr: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await (supabase.from("app_store") as any).upsert(updates, { onConflict: "key" });
      if (!error) {
        // Perbarui baseline in-memory agar tau bahwa data ini sudah tersimpan
        for (const u of updates) {
          const prop = u.key.replace("main_db_", "");
          lastSavedDb[prop] = JSON.parse(JSON.stringify(u.data));
          remoteStamp[prop] = stampOf(u.updated_at);
        }
        return;
      }
      lastErr = error;
      console.error("[Supabase] Gagal menyimpan data (percobaan " + (attempt + 1) + "):", error.message);
    } catch (e: any) {
      lastErr = e;
      console.error("[Supabase] Exception menyimpan data (percobaan " + (attempt + 1) + "):", e?.message || e);
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  // Gagal: buang perubahan yang belum tersimpan pada penyegaran berikutnya supaya memori
  // konsisten dengan Supabase dan tidak ada data "hantu" yang hanya ada di memori.
  for (const u of updates) delete remoteStamp[u.key.replace("main_db_", "")];
  lastRemoteCheck = 0;
  const isRlsError = lastErr?.code === "42501" || lastErr?.message?.includes("row-level security");
  const errMsg = isRlsError
    ? "Row-Level Security (RLS) pada tabel 'app_store' di Supabase belum memiliki Izin Akses Policy (Error 42501). Buka SQL Editor di Supabase lalu jalankan: CREATE POLICY \"Allow public access\" ON app_store FOR ALL USING (true) WITH CHECK (true);"
    : (lastErr?.message || "unknown");
  throw new Error("Gagal menyimpan ke Supabase: " + errMsg);
}

async function persistToSupabase(db: any): Promise<void> {
  if (!supabase) return;
  const run = persistChain.then(() => doPersist(db));
  persistChain = run.then(() => {}, () => {});
  return run;
}

// ==========================================
// PENGELOLA DATA SUPABASE MEDIA (AKUN KEDUA)
// ==========================================

// Memuat data foto, seragam, & motivasi dari Supabase Media
async function loadMediaFromSupabaseMedia() {
  if (!supabaseMedia) return;
  try {
    // 1. Muat ylPhotos
    const { data: photoRow, error: photoErr } = await (supabaseMedia.from("app_store") as any)
      .select("data")
      .eq("key", "main_db_ylPhotos")
      .maybeSingle();
    if (!photoErr && photoRow && photoRow.data) {
      if (!cachedDb.ylPhotos) cachedDb.ylPhotos = {};
      cachedDb.ylPhotos = { ...cachedDb.ylPhotos, ...photoRow.data };
      ylPhotosRemoteLoaded = true;
      console.log("[Supabase Media] ylPhotos sukses dimuat dari Supabase Media.");
    }

    // 2. Muat seragam
    const { data: seragamRow, error: seragamErr } = await (supabaseMedia.from("app_store") as any)
      .select("data")
      .eq("key", "main_db_seragam")
      .maybeSingle();
    if (!seragamErr && seragamRow && seragamRow.data) {
      cachedDb.seragam = {
        images: { ...(cachedDb.seragam?.images || {}), ...(seragamRow.data.images || {}) },
        schedules: seragamRow.data.schedules || cachedDb.seragam?.schedules || {},
        schedulesKaryawan: seragamRow.data.schedulesKaryawan || cachedDb.seragam?.schedulesKaryawan || {}
      };
      seragamRemoteLoaded = true;
      console.log("[Supabase Media] seragam sukses dimuat dari Supabase Media.");
    }

    // 3. Muat motivasi
    const { data: motRow, error: motErr } = await (supabaseMedia.from("app_store") as any)
      .select("data")
      .eq("key", "motivasi_config")
      .maybeSingle();
    if (!motErr && motRow && motRow.data) {
      cachedDb.motivasi = { ...cachedDb.motivasi, ...motRow.data };
      console.log("[Supabase Media] motivasi sukses dimuat dari Supabase Media.");
    }
  } catch (err: any) {
    console.warn("[Supabase Media] Info status load media:", err?.message || err);
  }
}

// Memindahkan aset media (foto, seragam, motivasi) dari Supabase Utama ke Supabase Media
async function syncAndMigrateMediaToSecondary() {
  if (!supabaseMedia) {
    return { ok: false, message: "Client Supabase Media belum aktif." };
  }

  try {
    // 1. Cek apakah tabel app_store sudah dibuat di Supabase Media
    const { error: testErr } = await (supabaseMedia.from("app_store") as any).select("key").limit(1);
    if (testErr) {
      const isMissing = testErr.code === "42P01" || testErr.code === "PGRST205" || testErr.message?.includes("schema cache") || testErr.message?.includes("does not exist");
      return {
        ok: false,
        tableMissing: isMissing,
        message: isMissing
          ? "Tabel 'public.app_store' belum dibuat di akun Supabase Media baru. Silakan buat tabel di SQL Editor Supabase baru."
          : `Gagal mengakses Supabase Media: ${testErr.message}`
      };
    }

    console.log("[Supabase Media] Tabel app_store terverifikasi! Memulai migrasi data media...");

    // 2. Kumpulkan foto YL
    let photos = cachedDb?.ylPhotos;
    if ((!photos || Object.keys(photos).length === 0) && supabase) {
      try {
        const { data: rowP } = await (supabase.from("app_store") as any).select("data").eq("key", "main_db_ylPhotos").maybeSingle();
        if (rowP?.data) photos = rowP.data;
      } catch (e) {}
    }
    if (!photos || Object.keys(photos).length === 0) {
      const local = buildDbFromLocal();
      if (local?.ylPhotos) photos = local.ylPhotos;
    }

    // 3. Kumpulkan data seragam
    let seragam = cachedDb?.seragam;
    if ((!seragam || !seragam.images || Object.keys(seragam.images).length === 0) && supabase) {
      try {
        const { data: rowS } = await (supabase.from("app_store") as any).select("data").eq("key", "main_db_seragam").maybeSingle();
        if (rowS?.data) seragam = rowS.data;
      } catch (e) {}
    }
    if (!seragam || !seragam.images || Object.keys(seragam.images).length === 0) {
      const local = buildDbFromLocal();
      if (local?.seragam) seragam = local.seragam;
    }

    // 4. Kumpulkan motivasi
    let motivasi = cachedDb?.motivasi;
    if (!motivasi && supabase) {
      try {
        const { data: rowM } = await (supabase.from("app_store") as any).select("data").eq("key", "motivasi_config").maybeSingle();
        if (rowM?.data) motivasi = rowM.data;
      } catch (e) {}
    }
    if (!motivasi) {
      const local = buildDbFromLocal();
      if (local?.motivasi) motivasi = local.motivasi;
    }

    const migratedKeys: string[] = [];

    if (photos && Object.keys(photos).length > 0) {
      const { error: pErr } = await (supabaseMedia.from("app_store") as any).upsert(
        [{ key: "main_db_ylPhotos", data: photos, updated_at: new Date().toISOString() }],
        { onConflict: "key" }
      );
      if (!pErr) migratedKeys.push("main_db_ylPhotos");
    }

    if (seragam && (seragam.images || seragam.schedules)) {
      const { error: sErr } = await (supabaseMedia.from("app_store") as any).upsert(
        [{ key: "main_db_seragam", data: seragam, updated_at: new Date().toISOString() }],
        { onConflict: "key" }
      );
      if (!sErr) migratedKeys.push("main_db_seragam");
    }

    if (motivasi) {
      const { error: mErr } = await (supabaseMedia.from("app_store") as any).upsert(
        [{ key: "motivasi_config", data: motivasi, updated_at: new Date().toISOString() }],
        { onConflict: "key" }
      );
      if (!mErr) migratedKeys.push("motivasi_config");
    }

    // 5. Bersihkan Supabase Lama dari foto, seragam, motivasi agar akun lama 100% bebas dari media
    if (supabase) {
      const keysToDelete = ["main_db_ylPhotos", "main_db_seragam", "motivasi_config", "main_db_motivasi"];
      await (supabase.from("app_store") as any).delete().in("key", keysToDelete).then(() => {
        console.log("[Supabase Utama] Kunci media sukses dibersihkan dari akun Supabase lama:", keysToDelete);
      }).catch((e: any) => {
        console.warn("[Supabase Utama] Gagal membersihkan kunci media dari akun lama:", e?.message || e);
      });
    }

    return { 
      ok: true, 
      migratedItems: migratedKeys, 
      message: "Sukses! Seluruh data media (foto profil YL, jadwal seragam, motivasi) kini tersimpan di akun Supabase baru, dan akun lama 100% bersih dari media." 
    };
  } catch (err: any) {
    console.error("[Supabase Media] Exception migrasi media:", err);
    return { ok: false, message: err?.message || String(err) };
  }
}

let dbReadyPromise: Promise<void> | null = null;

// Dipanggil sekali sebelum server mulai melayani request.
// Mengisi cachedDb dari Supabase kalau sudah dikonfigurasi,
// dan melengkapi foto/seragam dari file data.json lokal agar langsung siap di memori.
function ensureDbReady(): Promise<void> {
  // Kalau pemuatan sebelumnya gagal, coba lagi (maksimal sekali tiap 10 detik)
  if (dbReadyPromise && supabase && !remoteLoadOk && !dbLoading && Date.now() - lastLoadFailAt > 10000) {
    dbReadyPromise = null;
  }
  if (!dbReadyPromise) {
    dbReadyPromise = (async () => {
      dbLoading = true;
      try {
        const remote = await loadDataFromSupabaseStrict();
        if (remote) {
          // Lengkapi foto & seragam dari disk lokal (jika ada) tanpa membebani egress Supabase
          const local = buildDbFromLocal();
          if (!remote.ylPhotos && local.ylPhotos) remote.ylPhotos = local.ylPhotos;
          if (!remote.seragam && local.seragam) remote.seragam = local.seragam;
          const nonFresh = Object.keys(remote).length > 2;
          const missing = missingCriticalKeys.slice();
          missingCriticalKeys = [];
          cachedDb = normalizeDb(remote);
          // PENGAMAN: key penting yang hilang di Supabase dari instalasi yang sudah berjalan
          // (mis. gagal import) diisi seed HANYA di memori. Seed itu dianggap "sudah tersimpan"
          // sehingga tidak ditulis diam-diam menimpa Supabase; baru ditulis kalau memang diubah.
          if (nonFresh && missing.length > 0) {
            console.warn("[Supabase] PERINGATAN: baris data tidak ditemukan di Supabase:", missing.join(", "),
              "- memakai nilai awal di memori, TIDAK ditulis ke Supabase sampai ada perubahan sungguhan.");
            for (const k of missing) {
              if (cachedDb[k] !== undefined) lastSavedDb[k] = JSON.parse(JSON.stringify(cachedDb[k]));
            }
          }
        } else {
          cachedDb = buildDbFromLocal();
          if (supabase) {
            // Supabase sudah dikonfigurasi tapi tabelnya benar-benar kosong (baru
            // pertama kali pakai) — simpan data awal ini supaya jadi acuan.
            await persistToSupabase(cachedDb);
          }
        }
        remoteLoadOk = true;
        lastRemoteCheck = Date.now();
        if (cachedDb) {
          const readyDb = cachedDb;
          void syncBkYlsFromDb(readyDb, { deactivateMissing: false }).then(() => {
            triggerBkMasterSync(readyDb, { oleh: "auto_startup" });
          });
          void syncBkSeragamFromJossSchedules(readyDb.seragam?.schedules);
        }

        // Sinkronisasi data media dari Supabase Media (Akun Kedua)
        if (supabaseMedia) {
          await loadMediaFromSupabaseMedia();
          // Pindahkan sisa gambar base64 ke Storage di latar belakang (sekali, tidak menahan request)
          setTimeout(() => { migrateMediaToStorage().catch(() => {}); }, 3000);
        }
      } catch (err: any) {
        console.error("[ensureDbReady] Error initializing database:", err?.message || err);
        if (!cachedDb) {
          cachedDb = buildDbFromLocal();
        }
        // Supabase terkonfigurasi tapi gagal dibaca: JANGAN izinkan penulisan.
        remoteLoadOk = !supabase;
        lastLoadFailAt = Date.now();
      } finally {
        dbLoading = false;
      }
    })();
  }
  return dbReadyPromise;
}

function loadData() {
  if (!cachedDb) {
    // Jalur cadangan: seharusnya ensureDbReady() sudah dipanggil sebelum
    // request pertama masuk (lihat startServer() & netlify/functions/api.ts).
    // Kalau sampai ke sini, pakai data lokal supaya server tidak crash.
    cachedDb = buildDbFromLocal();
  }
  return cachedDb;
}

let supabaseWriteTimeout: ReturnType<typeof setTimeout> | null = null;

async function saveData(data: any) {
  // Update salinan in-memory dulu supaya request berikutnya (bahkan di tick
  // yang sama) langsung melihat data terbaru.
  cachedDb = data;
  dashboardCacheDirty = true;
  dataVersion++;

  // Tulis ke disk lokal (berguna untuk dev/Termux; di Netlify filesystem
  // read-only jadi safeWriteFile akan diam-diam skip, tidak masalah).
  safeWriteFile(DATA_FILE, JSON.stringify(cachedDb));

  // PENTING: harus di-await, BUKAN dijadwalkan lewat setTimeout.
  // Sebelumnya penyimpanan ke Supabase ditunda 1000ms lewat setTimeout agar
  // "tidak memblokir HTTP response" — tapi di Netlify Functions (dan platform
  // serverless lain), begitu res.json() terkirim, container/Lambda langsung
  // dibekukan. setTimeout yang belum sempat jalan itu TIDAK PERNAH tereksekusi,
  // jadi perubahan (mis. Simpan Target) kelihatan sukses di UI tapi sebenarnya
  // tidak pernah benar-benar tersimpan ke Supabase — hilang lagi begitu ada
  // cold start / dibuka dari device lain. Meng-await di sini memastikan data
  // benar-benar tersimpan sebelum function selesai, dengan konsekuensi request
  // sedikit lebih lama (menunggu round-trip ke Supabase).
  if (writeTimeout) clearTimeout(writeTimeout);
  if (supabaseWriteTimeout) clearTimeout(supabaseWriteTimeout);
  // Error SENGAJA tidak ditelan: kalau gagal, handler memberi balasan error ke UI
  // (lihat pembungkus handler async di atas) sehingga user tahu simpan tidak berhasil.
  await persistToSupabase(cachedDb);
}

// PROXY FUNCTION DISABLED TO PREVENT SPREADSHEET CONFLICTS AND DATA LOSS
async function callProxy(action: string, payload: any = null, method: "GET" | "POST" = "GET") {
  return null;
}

// Akumulasi total penjualan tim dari data REALISASI di menu "BD & Realisasi"
// (db.breakdownRealisasi[month][area].days[tgl].{yo,om,os,yt}), bukan lagi dari BL38 sheet.
function getRealisasiAccumulation(db: any, month: string) {
  const realisasiMonth = (db.breakdownRealisasi && db.breakdownRealisasi[month]) || {};
  let totalYo = 0, totalOm = 0, totalOs = 0, totalYt = 0;
  const perArea: Record<string, { yo: number; om: number; os: number; yt: number; total: number; pembagiTanggal: number }> = {};

  Object.keys(realisasiMonth).forEach(area => {
    const areaData = realisasiMonth[area];
    let ayo = 0, aom = 0, aos = 0, ayt = 0;
    const days = areaData && areaData.days ? areaData.days : areaData;
    const pembagiTanggal = (areaData && areaData.pembagiTanggal > 0) ? Number(areaData.pembagiTanggal) : 15;
    
    if (days && typeof days === "object") {
      Object.values(days).forEach((d: any) => {
        if (!d) return;
        ayo += Number(d.yo) || 0;
        aom += Number(d.om) || 0;
        aos += Number(d.os) || 0;
        ayt += Number(d.yt) || 0;
      });
    }
    perArea[area] = { yo: ayo, om: aom, os: aos, yt: ayt, total: ayo + aom + aos + ayt, pembagiTanggal };
    totalYo += ayo; totalOm += aom; totalOs += aos; totalYt += ayt;
  });

  return { totalYo, totalOm, totalOs, totalYt, total: totalYo + totalOm + totalOs + totalYt, perArea, realisasiMonth };
}

// DYNAMIC SUMMARY CALCULATION (FOR SIMULATOR FALLBACK)
// calculateDashboardDP1 loops over every transaction for every YL — fairly
// heavy. Since it only needs to change when the underlying data actually
// changes (saveData() flips dashboardCacheDirty), we memoize the result
// instead of recomputing it from scratch on every poll (every 20s per
// connected device).
function getCachedDashboardDP1(db: any, requestedMonth?: string, bkMetrics?: any) {
  if (requestedMonth || bkMetrics) {
    return calculateDashboardDP1(db, requestedMonth, bkMetrics);
  }
  if (dashboardCacheDirty || !dashboardDP1Cache) {
    dashboardDP1Cache = calculateDashboardDP1(db, undefined, bkMetrics);
    dashboardCacheDirty = false;
  }
  return dashboardDP1Cache;
}

function calculateDashboardDP1(db: any, requestedMonth?: string, bkMetrics?: any) {
  const txs = db.transactions || [];
  const targetYL = db.targetYL || {};

  // Dynamically determine current active month from latest transactions or current date
  const latestTxDate = txs.length > 0 ? txs[txs.length - 1].tanggal : new Date().toISOString().split("T")[0];
  const currentMonth = requestedMonth || latestTxDate.substring(0, 7);
  let currentMonthTxs = txs.filter((t: any) => t.tanggal && t.tanggal.startsWith(currentMonth));
  if (currentMonthTxs.length === 0 && txs.length > 0 && !requestedMonth) {
    currentMonthTxs = txs;
  }

  // Akumulasi BB & Potensi Sektor (dari plg pjl / txs, atau BK mulai Desember 2026)
  let sRmh = 0, sPsr = 0, sSkh = 0, sKtr = 0, sRuko = 0, sTk = 0, sIb = 0;
  let totalPb = 0, totalBb = 0, totalSampahBotol = 0;

  currentMonthTxs.forEach((t: any) => {
    sRmh += (t.rmh_yo||0) + (t.rmh_om||0) + (t.rmh_os||0) + (t.rmh_yt||0);
    sPsr += (t.psr_yo||0) + (t.psr_om||0) + (t.psr_os||0) + (t.psr_yt||0);
    sSkh += (t.skh_yo||0) + (t.skh_om||0) + (t.skh_os||0) + (t.skh_yt||0);
    sKtr += (t.ktr_yo||0) + (t.ktr_om||0) + (t.ktr_os||0) + (t.ktr_yt||0);
    sTk += (t.tk_yo||0) + (t.tk_om||0) + (t.tk_os||0) + (t.tk_yt||0);
    sIb += (t.ib_yo||0) + (t.ib_om||0) + (t.ib_os||0) + (t.ib_yt||0);

    totalPb += (t.pb_p||0) + (t.pb_s||0);
    totalBb += (t.bb_yo||0) + (t.bb_om||0) + (t.bb_os||0) + (t.bb_yt||0);
    totalSampahBotol += (t.apk_botol||0);
  });

  // Mulai Desember 2026: penjualan per potensi pada Dashboard HANYA dari BK YL.
  // Sebelumnya syaratnya bkMetrics.hasSales; bila BK belum punya data, Dashboard jatuh ke
  // transaksi Joss lama (akibatnya Potensi Sektor memakai data apk Joss). Sekarang sama seperti
  // Evaluasi: bulan BK = angka BK (0 bila belum ada data BK). Fallback ke transaksi Joss hanya
  // bila metrik BK gagal dihitung server (bkMetrics null).
  const useBkSektor = Boolean(currentMonth >= BK_CUTOFF_MONTH && bkMetrics && bkMetrics.teamSektor);
  if (useBkSektor) {
    sRmh = Number(bkMetrics.teamSektor.rumah || 0);
    sPsr = Number(bkMetrics.teamSektor.pasar || 0);
    sSkh = Number(bkMetrics.teamSektor.sekolah || 0);
    sKtr = Number(bkMetrics.teamSektor.kantor || 0);
    sRuko = Number(bkMetrics.teamSektor.ruko || 0);
    sTk = Number(bkMetrics.teamSektor.toko || 0);
    sIb = Number(bkMetrics.teamSektor.ib || 0);
  }

  // Total penjualan tim, komposisi, dan rata-rata produk diambil dari akumulasi total REALISASI di menu "BD & Realisasi"
  const totalSektor = sRmh + sPsr + sSkh + sKtr + sRuko + sTk + sIb;
  let persenRmh = totalSektor > 0 ? Number(((sRmh / totalSektor) * 100).toFixed(1)) : 0;
  let persenTk = totalSektor > 0 ? Number(((sTk / totalSektor) * 100).toFixed(1)) : 0;

  // Jika transaksi sektor pada bulan ini belum terisi (< Dec 2026), gunakan fallback dari transaksi yang ada
  if (!useBkSektor && currentMonth < BK_CUTOFF_MONTH && totalSektor === 0 && txs.length > 0) {
    let fRmh = 0, fPsr = 0, fSkh = 0, fKtr = 0, fTk = 0, fIb = 0;
    txs.forEach((t: any) => {
      fRmh += (t.rmh_yo||0) + (t.rmh_om||0) + (t.rmh_os||0) + (t.rmh_yt||0);
      fPsr += (t.psr_yo||0) + (t.psr_om||0) + (t.psr_os||0) + (t.psr_yt||0);
      fSkh += (t.skh_yo||0) + (t.skh_om||0) + (t.skh_os||0) + (t.skh_yt||0);
      fKtr += (t.ktr_yo||0) + (t.ktr_om||0) + (t.ktr_os||0) + (t.ktr_yt||0);
      fTk += (t.tk_yo||0) + (t.tk_om||0) + (t.tk_os||0) + (t.tk_yt||0);
      fIb += (t.ib_yo||0) + (t.ib_om||0) + (t.ib_os||0) + (t.ib_yt||0);
    });
    const fallbackTotal = fRmh + fPsr + fSkh + fKtr + fTk + fIb;
    if (fallbackTotal > 0) {
      persenRmh = Number(((fRmh / fallbackTotal) * 100).toFixed(1));
      persenTk = Number(((fTk / fallbackTotal) * 100).toFixed(1));
    }
  }

  const realisasiAcc = getRealisasiAccumulation(db, currentMonth);
  const totalPenjualan = realisasiAcc.total;
        
  const ylList = db.ylList || INITIAL_YL_LIST;
  const names = ylList.map((y: any) => y.nama);
  const perYL: any = {};
  
  let teamTotalRata2 = 0;
  let teamTotalYoRata2 = 0;
  let teamTotalOmRata2 = 0;
  let teamTotalOsRata2 = 0;
  let teamTotalYtRata2 = 0;
  let teamTotalPembagi = 0;

  names.forEach(name => {
    let ylItem = ylList.find((y: any) => y.nama === name);
    let area = ylItem ? ylItem.area : "";
    if (!area) {
      area = areaPrefix(name);
    }
    if (!ylItem && area) ylItem = ylList.find((y: any) => sameArea(y.area, area) || sameArea(areaFromName(y.nama), area));
    const ylTxs = currentMonthTxs.filter((t: any) => t.nama === name || (area && t.nama && sameArea(areaFromName(t.nama), area)));
    
    let ylBb = 0;
    ylTxs.forEach((t: any) => {
      ylBb += (t.bb_yo||0) + (t.bb_om||0) + (t.bb_os||0) + (t.bb_yt||0);
    });

    // Akumulasi per YL ikut data Realisasi (menu BD & Realisasi) area ybs.
    const areaRealisasi = pickByArea(realisasiAcc.perArea, area);
    const ylTotal = (areaRealisasi && areaRealisasi.total > 0) ? areaRealisasi.total : 0;

    const tgtObj = (db.targetYLByMonth?.[currentMonth]?.[area]) ||
                   (targetYL && targetYL[`${area}_${currentMonth}`]) || {
      target: ylItem?.target ?? 0,
      bln_lalu: ylItem?.bln_lalu ?? 0,
      thn_lalu: ylItem?.thn_lalu ?? 0
    };
    
    const divisor = areaRealisasi ? areaRealisasi.pembagiTanggal : 15;
    const ylRata2 = divisor > 0 ? ylTotal / divisor : 0;
    teamTotalRata2 += ylRata2;
    teamTotalYoRata2 += divisor > 0 && areaRealisasi ? areaRealisasi.yo / divisor : 0;
    teamTotalOmRata2 += divisor > 0 && areaRealisasi ? areaRealisasi.om / divisor : 0;
    teamTotalOsRata2 += divisor > 0 && areaRealisasi ? areaRealisasi.os / divisor : 0;
    teamTotalYtRata2 += divisor > 0 && areaRealisasi ? areaRealisasi.yt / divisor : 0;
    teamTotalPembagi += divisor;

    perYL[area] = {
      nama: name,
      akumulasi: ylTotal,
      yo: areaRealisasi ? areaRealisasi.yo : 0,
      om: areaRealisasi ? areaRealisasi.om : 0,
      os: areaRealisasi ? areaRealisasi.os : 0,
      yt: areaRealisasi ? areaRealisasi.yt : 0,
      rata2: ylRata2,
      hariAktif: divisor,
      pembagi: divisor,
      targetYL: Number(tgtObj.target ?? 0),
      bulanLaluYL: Number(tgtObj.bln_lalu ?? 0),
      tahunLaluYL: Number(tgtObj.thn_lalu ?? 0),
      bbYL: ylBb
    };
  });

  // Calculate dynamic target totals across all YLs
  let targetTotalSum = 0, blnLaluTotalSum = 0, thnLaluTotalSum = 0;
  Object.keys(perYL).forEach(area => {
    targetTotalSum += perYL[area].targetYL;
    blnLaluTotalSum += perYL[area].bulanLaluYL;
    thnLaluTotalSum += perYL[area].tahunLaluYL;
  });

  const tkuForMonth = (currentMonth && db.targetTKUByMonth && db.targetTKUByMonth[currentMonth]) || db.targetTKU;
  if (tkuForMonth) {
    if (tkuForMonth.target !== undefined && Number(tkuForMonth.target) >= 0 && (Number(tkuForMonth.target) > 0 || targetTotalSum === 0)) targetTotalSum = Number(tkuForMonth.target);
    if (tkuForMonth.bln_lalu !== undefined && Number(tkuForMonth.bln_lalu) >= 0 && (Number(tkuForMonth.bln_lalu) > 0 || blnLaluTotalSum === 0)) blnLaluTotalSum = Number(tkuForMonth.bln_lalu);
    if (tkuForMonth.thn_lalu !== undefined && Number(tkuForMonth.thn_lalu) >= 0 && (Number(tkuForMonth.thn_lalu) > 0 || thnLaluTotalSum === 0)) thnLaluTotalSum = Number(tkuForMonth.thn_lalu);
  }

  const rataHarian = teamTotalRata2;
  const ylCount = names.length > 0 ? names.length : 10;

  // Tren penjualan vs BB: Tren penjualan dari realisasi, BB dari transaksi PLG PJL
  let graphDates: string[] = [];
  let graphPenjualan: number[] = [];
  let graphBalikBotol: number[] = [];

  const realisasiMonth = realisasiAcc.realisasiMonth;
  
  for (let d = 1; d <= 31; d++) {
    let daySales = 0;
    let dayBbFromRealisasi = 0;
    Object.keys(realisasiMonth).forEach(area => {
      const rData = realisasiMonth[area];
      const days = rData && rData.days ? rData.days : rData;
      if (days && days[String(d)]) {
        const dObj = days[String(d)];
        daySales += (Number(dObj.yo) || 0) + (Number(dObj.om) || 0) + (Number(dObj.os) || 0) + (Number(dObj.yt) || 0);
        dayBbFromRealisasi += (Number(dObj.bb_yo) || 0) + (Number(dObj.bb_om) || 0) + (Number(dObj.bb_os) || 0) + (Number(dObj.bb_yt) || 0) + (Number(dObj.bb) || 0);
      }
    });

    const dayStrPadded = String(d).padStart(2, '0');
    const matchDatePadded = `${currentMonth}-${dayStrPadded}`;
    const matchDateUnpadded = `${currentMonth}-${d}`;
    const txBbVal = currentMonthTxs.filter((t: any) => 
      t.tanggal === matchDatePadded || 
      t.tanggal === matchDateUnpadded || 
      t.tanggal === String(d) || 
      t.tanggal === dayStrPadded ||
      (t.tanggal && t.tanggal.endsWith(`-${dayStrPadded}`))
    ).reduce((sum: number, t: any) => sum + (t.bb_yo||0) + (t.bb_om||0) + (t.bb_os||0) + (t.bb_yt||0), 0);

    const bbVal = Math.max(dayBbFromRealisasi, txBbVal);

    if (daySales > 0 || bbVal > 0) {
      graphDates.push(String(d));
      graphPenjualan.push(daySales);
      graphBalikBotol.push(bbVal);
    }
  }

  let frekuensiAbsen = 0;
  let ylAbsenSet = new Set();
  const activeNames = ylList.filter((y: any) => y.status !== "nonaktif").map((y: any) => ({ name: y.nama, area: y.area || areaPrefix(y.nama) }));

  let hariKunjunganTim = [];
  for (let d = 1; d <= 31; d++) {
    let daySales = 0;
    Object.keys(realisasiMonth).forEach(area => {
      const rData = realisasiMonth[area];
      const days = rData && rData.days ? rData.days : rData;
      if (days && days[String(d)]) {
        const dObj = days[String(d)];
        daySales += (Number(dObj.yo) || 0) + (Number(dObj.om) || 0) + (Number(dObj.os) || 0) + (Number(dObj.yt) || 0);
      }
    });
    if (daySales > 0) {
      hariKunjunganTim.push(String(d));
    }
  }

  hariKunjunganTim.forEach(dayStr => {
    activeNames.forEach((yl: any) => {
      const area = yl.area;
      const rData = realisasiMonth[area];
      const days = rData && rData.days ? rData.days : rData;
      let ylDaySales = 0;
      if (days && days[dayStr]) {
        const dObj = days[dayStr];
        ylDaySales = (Number(dObj.yo) || 0) + (Number(dObj.om) || 0) + (Number(dObj.os) || 0) + (Number(dObj.yt) || 0);
      }
      if (ylDaySales === 0) {
        frekuensiAbsen++;
        ylAbsenSet.add(area);
      }
    });
  });

  const ylAbsen = ylAbsenSet.size;

  // (Simulator fallback logic removed to prevent mock data)

  return {
    ylAbsen,
    frekuensiAbsen,
    totalPenjualan,
    rataHarian,
    salesPerYl: teamTotalPembagi > 0 ? totalPenjualan / teamTotalPembagi : 0,
    jwp: teamTotalPembagi,
    rataItem: {
      YO: teamTotalYoRata2,
      OM: teamTotalOmRata2,
      OS: teamTotalOsRata2,
      YT: teamTotalYtRata2
    },
    vsTarget: targetTotalSum > 0 ? (rataHarian / targetTotalSum) * 100 : 100,
    vsBulanLalu: blnLaluTotalSum > 0 ? (rataHarian / blnLaluTotalSum) * 100 : 100,
    vsTahunLalu: thnLaluTotalSum > 0 ? (rataHarian / thnLaluTotalSum) * 100 : 100,
    targetTim: {
      target: targetTotalSum,
      bulanLalu: blnLaluTotalSum,
      tahunLalu: thnLaluTotalSum,
      rata2: rataHarian
    },
    bbTimRaw: totalBb,
    hariAktif: teamTotalPembagi > 0 ? teamTotalPembagi / ylCount : 0,
    perYL,
    sektorTim: {
      rumah: sRmh,
      pasar: sPsr,
      sekolah: sSkh,
      kantor: sKtr,
      ruko: sRuko,
      toko: sTk,
      ib: sIb
    },
    persenSektor: {
      rmh: persenRmh,
      tk: persenTk,
      psr: totalSektor > 0 ? Number(((sPsr / totalSektor) * 100).toFixed(1)) : 0,
      skh: totalSektor > 0 ? Number(((sSkh / totalSektor) * 100).toFixed(1)) : 0,
      ktr: totalSektor > 0 ? Number(((sKtr / totalSektor) * 100).toFixed(1)) : 0,
      ruko: totalSektor > 0 ? Number(((sRuko / totalSektor) * 100).toFixed(1)) : 0,
      ib: totalSektor > 0 ? Number(((sIb / totalSektor) * 100).toFixed(1)) : 0,
    },
    persenRmh,
    persenTk,
    grafikHarian: {
      tanggal: graphDates,
      penjualan: graphPenjualan,
      balikBotol: graphBalikBotol
    },
    plgPjlManual: db.plgPjlManual || {},
    potensiTembus: db.potensiTembus || {}
  };
}

// API ENDPOINTS

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// 1. Script URL Configuration
app.get("/api/getScriptUrl", (req, res) => {
  const db = loadData();
  res.json({ scriptUrl: db.scriptUrl || "" });
});

app.post("/api/saveScriptUrl", async (req, res) => {
  const { scriptUrl } = req.body;
  const db = loadData();
  db.scriptUrl = scriptUrl;
  await saveData(db);
  res.json({ ok: true });
});

// 1b. Supabase Configuration
app.get("/api/getSupabaseConfig", (req, res) => {
  const db = loadData();
  // Sumber bawaan (urutan): hasil simpan di server -> Secrets/env. Supaya Chrome, APK, dan
  // perangkat baru APAPUN otomatis dapat URL + key yang sama begitu membuka link, tanpa isi manual.
  const url = (db.supabaseConfig?.url || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  // Keamanan: HANYA kirim anon/publishable key. JANGAN PERNAH membocorkan SERVICE_ROLE_KEY ke browser.
  const key = (
    db.supabaseConfig?.key ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ""
  ).trim();
  res.json({ url, key, hasKey: !!key, isConfigured: !!supabase });
});

app.post("/api/saveSupabaseConfig", async (req, res) => {
  const { url, key } = req.body;
  const db = loadData();
  const cleanUrl = formatSupabaseUrlServer(url || "");
  const cleanKey = (key || "").trim();
  // Pengaman: perangkat yang kolom key-nya masih kosong (mis. APK baru) TIDAK boleh
  // menimpa/mengosongkan konfigurasi yang sudah benar di server.
  if (!cleanUrl || !cleanKey) {
    return res.json({ ok: false, skipped: true, error: "URL dan Key wajib diisi; konfigurasi server tidak diubah." });
  }
  db.supabaseConfig = { url: cleanUrl, key: cleanKey };

  // PENTING: client Supabase harus dibuat ULANG setiap kali config berubah
  if (cleanUrl && cleanKey) {
    try {
      supabase = createSupabaseClient(cleanUrl, cleanKey);
      lastSavedDb = {};
      for (const k of Object.keys(remoteStamp)) delete remoteStamp[k];
      remoteLoadOk = true;
      ylPhotosRemoteLoaded = false;
      seragamRemoteLoaded = false;
    } catch (e) {
      console.warn("[Supabase] Gagal inisialisasi dari config:", e);
      supabase = null;
    }
  } else {
    supabase = null;
  }

  await saveData(db);

  res.json({ ok: true, url: cleanUrl, key: cleanKey });
});

// 1c. Supabase Media Configuration (Secondary Supabase untuk Foto & Konten Non-Penjualan)
app.get("/api/getSupabaseMediaConfig", (req, res) => {
  const db = loadData();
  const url = db.supabaseMediaConfig?.url || SUPABASE_MEDIA_URL;
  const key = db.supabaseMediaConfig?.key || SUPABASE_MEDIA_KEY;
  res.json({ url, key });
});

app.post("/api/saveSupabaseMediaConfig", async (req, res) => {
  const { url, key } = req.body;
  const db = loadData();
  const cleanUrl = formatSupabaseUrlServer(url || "");
  const cleanKey = (key || "").trim();
  db.supabaseMediaConfig = { url: cleanUrl, key: cleanKey };

  if (cleanUrl && cleanKey) {
    try {
      supabaseMedia = createSupabaseClient(cleanUrl, cleanKey);
      ylPhotosRemoteLoaded = false;
      seragamRemoteLoaded = false;
    } catch (e) {
      console.warn("[Supabase Media] Gagal inisialisasi dari config:", e);
      supabaseMedia = null;
    }
  } else {
    supabaseMedia = null;
  }

  await saveData(db);
  res.json({ ok: true, url: cleanUrl, key: cleanKey });
});

app.post("/api/saveMonthlyArchive", async (req, res) => {
  const { month, snapshot } = req.body;
  if (!month || !snapshot) return res.status(400).json({ ok: false, error: "Month and snapshot required" });

  const archiveKey = `monthly_archive_${month}`;

  // 1. Save to Supabase server client
  if (supabase) {
    const { error } = await (supabase.from("app_store") as any)
      .upsert({ key: archiveKey, data: snapshot, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) {
      console.error(`[Supabase] Error saving ${archiveKey}:`, error.message);
      return res.status(500).json({ ok: false, error: "Gagal menyimpan arsip ke database: " + error.message });
    }
  }

  // 2. Save to local data.json
  const db = loadData();
  if (!db.monthlyArchives) db.monthlyArchives = {};
  db.monthlyArchives[month] = snapshot;
  archiveTukarBotol(db, String(month));
  await saveData(db);
  kvArsipInvalidate(String(month)); // arsip berubah: ringkasan Konvensi/Kontes bulan itu dihitung ulang
  konvensiCache = { key: "", at: 0, data: null };

  res.json({ ok: true });
});

app.get("/api/getSupabaseStatus", async (req, res) => {
  const db = loadData();
  const currentMediaUrl = db.supabaseMediaConfig?.url || SUPABASE_MEDIA_URL;

  const primaryConfig = {
    configured: !!supabase,
    url: (process.env.SUPABASE_URL || "").substring(0, 30) + "..."
  };

  let mediaStatus = {
    configured: !!supabaseMedia,
    url: currentMediaUrl,
    tableReady: false,
    message: ""
  };

  if (supabaseMedia) {
    try {
      const { error } = await (supabaseMedia.from("app_store") as any).select("key").limit(1);
      if (!error) {
        mediaStatus.tableReady = true;
        mediaStatus.message = "Tabel 'app_store' aktif dan siap dipakai!";
      } else {
        mediaStatus.tableReady = false;
        mediaStatus.message = "Tabel 'app_store' belum ditemukan. Buat tabel di SQL Editor Supabase baru.";
      }
    } catch (e: any) {
      mediaStatus.tableReady = false;
      mediaStatus.message = e?.message || "Gagal menguji tabel app_store";
    }
  } else {
    mediaStatus.message = "Supabase Media client belum aktif";
  }

  res.json({ primary: primaryConfig, media: mediaStatus });
});

// Pindahkan gambar base64 (foto YL & seragam) yang masih tersisa ke Supabase Storage
const migrateMediaToStorageHandler = async (_req: any, res: any) => {
  const result = await migrateMediaToStorage();
  res.json(result);
};
app.post("/api/migrateMediaToStorage", migrateMediaToStorageHandler);
// Versi GET supaya bisa dijalankan langsung dari browser HP (aman diulang; hanya memindahkan yang masih base64)
app.get("/api/migrateMediaToStorage", migrateMediaToStorageHandler);

// Upload 1 gambar (data URL) dari browser ke Storage media (akun kedua).
// Dipakai saveToSupabase di browser agar foto Presentasi tidak lagi menjadi base64 di tabel app_store.
app.post("/api/uploadMedia", async (req, res) => {
  try {
    const { path: objPath, dataUrl } = req.body || {};
    if (typeof objPath !== "string" || !/^(presentasi|lainnya)\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\.jpg$/.test(objPath)) {
      return res.status(400).json({ ok: false, message: "Path tidak valid" });
    }
    if (!isInlineImage(dataUrl)) {
      return res.status(400).json({ ok: false, message: "Data gambar tidak valid" });
    }
    if (!supabaseMedia) {
      return res.json({ ok: false, message: "Supabase Media belum aktif" });
    }
    const url = await uploadImageToStorage(objPath, dataUrl);
    if (!url) return res.json({ ok: false, message: "Upload ke Storage gagal" });
    res.json({ ok: true, url });
  } catch (e: any) {
    res.status(500).json({ ok: false, message: e?.message || "Gagal upload media" });
  }
});

// Cek cepat dari browser HP: https://<alamat-app>/api/mediaStatus
// Kalau muncul JSON ini = server versi baru sudah aktif. mediaActive/storageUsable harus true.
app.get("/api/mediaStatus", (_req, res) => {
  res.json({
    ok: true,
    version: "media-delete-v2",
    mediaActive: !!supabaseMedia,
    storageUsable: !!supabaseMedia && storageUsable(),
    bucket: MEDIA_BUCKET,
  });
});

// Hapus semua file foto di 1 folder Storage milik 1 key presentasi (dipanggil saat foto/slide dihapus dari app).
// Dibatasi KETAT: hanya folder presentasi/<key>, tidak bisa menyentuh seragam/foto profil/folder lain.
app.post("/api/deleteMediaFolder", async (req, res) => {
  try {
    const { folder } = req.body || {};
    if (typeof folder !== "string" || !/^presentasi\/[A-Za-z0-9_-]{1,80}$/.test(folder)) {
      return res.status(400).json({ ok: false, message: "Folder tidak valid" });
    }
    if (!supabaseMedia || !storageUsable()) {
      return res.json({ ok: false, message: "Supabase Media belum aktif" });
    }
    const { data: files, error: listErr } = await supabaseMedia.storage.from(MEDIA_BUCKET).list(folder, { limit: 100 });
    if (listErr) throw new Error(listErr.message || "gagal membaca folder");
    const paths = (files || []).filter((f: any) => f && f.name).map((f: any) => `${folder}/${f.name}`);
    if (paths.length === 0) return res.json({ ok: true, deleted: 0 });
    const { error: delErr } = await supabaseMedia.storage.from(MEDIA_BUCKET).remove(paths);
    if (delErr) throw new Error(delErr.message || "gagal menghapus file");
    res.json({ ok: true, deleted: paths.length });
  } catch (e: any) {
    res.status(500).json({ ok: false, message: e?.message || "Gagal menghapus media" });
  }
});

// Trigger migrasi manual foto, seragam, & motivasi ke Supabase Media baru
app.post("/api/migrateMediaToSecondary", async (req, res) => {
  const result = await syncAndMigrateMediaToSecondary();
  res.json(result);
});

app.get("/api/verifyIntegrity", (req, res) => {
  const db = loadData();
  const txs = db.transactions || [];
  
  let totalYo = 0, totalOm = 0, totalOs = 0, totalYt = 0, totalPb = 0, totalSampah = 0;
  const channelDiscrepancies: any[] = [];

  txs.forEach((t: any, idx: number) => {
    const yo = Number(t.tot_yo || 0);
    const om = Number(t.tot_om || 0);
    const os = Number(t.tot_os || 0);
    const yt = Number(t.tot_yt || 0);

    totalYo += yo;
    totalOm += om;
    totalOs += os;
    totalYt += yt;
    totalPb += Number(t.pb_p || 0) + Number(t.pb_s || 0);
    totalSampah += Number(t.apk_botol || 0);

    // Verify channel breakdown equality
    const rmhYo = Number(t.rmh_yo || 0), psrYo = Number(t.psr_yo || 0), skhYo = Number(t.skh_yo || 0), ktrYo = Number(t.ktr_yo || 0), tkYo = Number(t.tk_yo || 0), ibYo = Number(t.ib_yo || 0);
    const channelSumYo = rmhYo + psrYo + skhYo + ktrYo + tkYo + ibYo;
    if (yo > 0 && channelSumYo > 0 && yo !== channelSumYo) {
      channelDiscrepancies.push({
        row: idx + 2,
        nama: t.nama,
        tanggal: t.tanggal,
        field: "YO Channel Sum",
        expected: yo,
        actual: channelSumYo
      });
    }
  });

  const totalBottles = totalYo + totalOm + totalOs + totalYt;

  res.json({
    ok: true,
    txCount: txs.length,
    totalBottles,
    totals: { yo: totalYo, om: totalOm, os: totalOs, yt: totalYt, pb: totalPb, sampah: totalSampah },
    channelDiscrepancies,
    isHealthy: channelDiscrepancies.length === 0,
    timestamp: new Date().toISOString()
  });
});

// 2. PIN Management
// 2. PIN Management & Server-Side Authentication
app.post("/api/login", async (req, res) => {
  const clientIp = getClientIp(req);
  if (bkLoginLimiter.isBlocked(clientIp)) {
    return res.status(429).json({ ok: false, error: "Terlalu banyak percobaan login. Tunggu beberapa menit." });
  }

  const { pin, ylId, token } = req.body || {};
  const db = loadData();
  const cleanYlId = String(ylId || "").trim();
  const cleanToken = String(token || "").trim();

  // Jalur 1: Login Yakult Lady memakai Kode YL + Token BK
  if (cleanYlId || cleanToken) {
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(cleanYlId) || cleanToken.length < 8 || cleanToken.length > 200) {
      bkLoginLimiter.recordFailure(clientIp);
      return res.status(400).json({ ok: false, error: "Kode YL dan Token BK wajib diisi lengkap." });
    }
    try {
      const repo = bkAdminHandle?.repo;
      const ylRow = repo ? await repo.getYlById(cleanYlId) : null;
      if (!ylRow || !ylRow.aktif || !ylRow.token_hash) {
        bkLoginLimiter.recordFailure(clientIp);
        return res.status(401).json({ ok: false, error: "Kode YL atau Token BK salah." });
      }
      const expected = Buffer.from(String(ylRow.token_hash), "utf8");
      const actual = Buffer.from(hashToken(cleanToken), "utf8");
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
        bkLoginLimiter.recordFailure(clientIp);
        return res.status(401).json({ ok: false, error: "Kode YL atau Token BK salah." });
      }
      bkLoginLimiter.reset(clientIp);
      triggerBkMasterSync(db, {
        bulan: db.globalMonth || new Date().toISOString().slice(0, 7),
        areas: ylRow.area ? [String(ylRow.area)] : undefined,
        oleh: "auto_login",
      });
      return res.json({
        ok: true,
        role: "yl",
        yl_id: ylRow.yl_id,
        name: cleanYlName(ylRow.nama || ylRow.yl_id) || ylRow.yl_id,
        area: String(ylRow.area || ""),
        sessionToken: signBkSessionToken(ylRow.yl_id),
      });
    } catch (err: any) {
      console.error("[login] BK token login error:", err?.message || err);
      return res.status(500).json({ ok: false, error: "Gagal memverifikasi akun Buku Kunjung." });
    }
  }

  // Jalur 2: Login dengan PIN (Manager atau Yakult Lady)
  const cleanPin = String(pin || "").trim();
  if (!cleanPin) {
    return res.status(400).json({ ok: false, error: "PIN diperlukan." });
  }

  // 2a. Cek Manager PIN
  const mgrPin = String(db.managerPin || "1111").trim();
  if (constantTimePinEqual(cleanPin, mgrPin)) {
    bkLoginLimiter.reset(clientIp);
    return res.json({
      ok: true,
      role: "manager",
      name: "Manager DP Jember 1",
      area: "ALL",
    });
  }

  // 2b. Cek PIN Yakult Lady dari ylList atau ylPins
  const ylList: any[] = Array.isArray(db.ylList) ? db.ylList : INITIAL_YL_LIST;
  const ylPins: Record<string, string> = db.ylPins || {};

  let matchedYl: any = ylList.find(
    (y: any) => y && String(y.status || "").toLowerCase() !== "off" && constantTimePinEqual(cleanPin, String(y.pin || ""))
  );
  if (!matchedYl) {
    const matchedPinKey = Object.keys(ylPins).find((p) => constantTimePinEqual(cleanPin, p));
    if (matchedPinKey) {
      const legacyName = String(ylPins[matchedPinKey] || "").trim();
      const byName = ylList.find(
        (y: any) => y && (y.nama === legacyName || cleanYlName(y.nama || "") === cleanYlName(legacyName))
      );
      matchedYl = byName || {
        nama: legacyName,
        area: areaFromName(legacyName) || "",
        kodeYl: "",
      };
    }
  }

  if (matchedYl) {
    bkLoginLimiter.reset(clientIp);
    const displayName = cleanYlName(matchedYl.nama || "") || String(matchedYl.nama || "Yakult Lady");
    const ylArea = String(matchedYl.area || areaFromName(matchedYl.nama || "") || "").trim();
    const rawKode = String(matchedYl.kodeYl || "").trim();

    let resolvedYlId = /^[A-Za-z0-9_-]{3,40}$/.test(rawKode) ? rawKode : "";
    const repo = bkAdminHandle?.repo;

    try {
      if (repo) {
        const existingList = await repo.listYl({});
        const matchExisting =
          (resolvedYlId && existingList.find((x: any) => x.yl_id === resolvedYlId)) ||
          existingList.find((x: any) => ylArea && sameArea(x.area, ylArea)) ||
          existingList.find(
            (x: any) => cleanYlName(x.nama || "").toUpperCase() === displayName.toUpperCase()
          );

        if (matchExisting) {
          resolvedYlId = matchExisting.yl_id;
          if (!matchExisting.aktif) {
            return res.status(403).json({ ok: false, error: "Akun YL ini sedang dinonaktifkan oleh Admin." });
          }
        } else {
          if (!resolvedYlId) {
            resolvedYlId = /^[A-Za-z0-9_-]{2,20}$/.test(ylArea)
              ? `YL_${ylArea}`
              : displayName
                  .toUpperCase()
                  .replace(/[^A-Z0-9]+/g, "_")
                  .replace(/^_+|_+$/g, "")
                  .slice(0, 32) || "YL_BARU";
          }
          await repo.upsertYl({
            yl_id: resolvedYlId,
            nama: displayName,
            area: ylArea,
            token_hash: hashToken(generateYlToken()),
            aktif: true,
          });
        }
      } else if (!resolvedYlId) {
        resolvedYlId = ylArea ? `YL_${ylArea}` : "YL_BARU";
      }

      // Sinkronkan target, bulan lalu, tahun lalu, breakdown, realisasi & seragam segera agar langsung tersedia saat pull/bootstrap
      if (bkAdminHandle?.syncMastersForDb) {
        await bkAdminHandle.syncMastersForDb(db, {
          bulan: db.globalMonth || new Date().toISOString().slice(0, 7),
          areas: ylArea ? [ylArea] : undefined,
          oleh: "auto_login",
        }).catch(() => {});
      }
      await syncBkSeragamFromJossSchedules(db.seragam?.schedules);

      return res.json({
        ok: true,
        role: "yl",
        yl_id: resolvedYlId,
        name: displayName,
        area: ylArea,
        sessionToken: signBkSessionToken(resolvedYlId),
      });
    } catch (err: any) {
      console.error("[login] YL PIN login error:", err?.message || err);
      return res.status(500).json({ ok: false, error: "Gagal menyiapkan akun Buku Kunjung." });
    }
  }

  bkLoginLimiter.recordFailure(clientIp);
  return res.status(401).json({ ok: false, error: "PIN salah. Silakan coba kembali!" });
});

app.get("/api/getPins", async (req, res) => {
  const db = loadData();
  res.json({
    managerPin: db.managerPin || "1111",
    ylPins: db.ylPins || {}
  });
});

app.post("/api/savePins", async (req, res) => {
  const { managerPin, ylPins } = req.body;
  const db = loadData();
  if (managerPin) db.managerPin = String(managerPin).trim();
  if (ylPins && typeof ylPins === "object") db.ylPins = ylPins;
  await saveData(db);
  res.json({ ok: true });
});

// Helper to call Gemini AI with retries & model fallback (gemini-3.6-flash -> gemini-3.1-flash-lite -> gemini-flash-latest)
async function generateGeminiWithRetry(params: {
  contents: any;
  systemInstruction?: string;
  temperature?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
}) {
  const freeKey = process.env.GEMINI_API_KEY_FREE;
  const paidKey = process.env.GEMINI_API_KEY;

  if (!freeKey && !paidKey) {
    throw new Error("GEMINI_API_KEY atau GEMINI_API_KEY_FREE belum terpasang di server.");
  }

  const modelsToTry = ["gemini-3.1-flash-lite", "gemini-flash-latest", "gemini-3.8-flash"];

  // Fungsi internal untuk mencoba model-model di satu API Key tertentu secara cepat
  async function tryWithKey(apiKey: string, label: string): Promise<string> {
    let lastError: any = null;
    for (const modelName of modelsToTry) {
      try {
        const config: any = {
          temperature: params.temperature ?? 0.4,
          thinkingConfig: { thinkingBudget: params.thinkingBudget ?? 0 },
        };
        if (params.systemInstruction) {
          config.systemInstruction = params.systemInstruction;
        }
        if (params.maxOutputTokens) {
          config.maxOutputTokens = params.maxOutputTokens;
        }

        const response = await getAI(apiKey).models.generateContent({
          model: modelName,
          contents: params.contents,
          config,
        });
        if (response && response.text) {
          return response.text;
        }
      } catch (err: any) {
        lastError = err;
        console.warn(`[Gemini] ${modelName} on ${label} error:`, err?.status || err?.message || err);
      }
    }
    throw lastError;
  }

  let finalError: any = null;

  // Lapis 1: Coba pakai key gratis jika di-set di env
  if (freeKey) {
    try {
      console.log("[Gemini] Using FREE key");
      return await tryWithKey(freeKey, "FREE key");
    } catch (err: any) {
      finalError = err;
      const status = err.status || (err.error && err.error.status) || "";
      const msg = err.message || "";
      const isQuotaExceeded = status === "RESOURCE_EXHAUSTED" || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429") || msg.includes("quota") || msg.includes("rate-limits") || msg.includes("limit");

      // Kalau error limit & ada key berbayar -> switch!
      if (isQuotaExceeded && paidKey) {
        console.log("[Gemini] Switched to PAID key");
      } else {
        // Jika gagal bukan karena limit, atau memang tidak punya paid key, stop disini
        const errMsg = finalError?.message || "";
        if (errMsg.includes("quota") || errMsg.includes("RESOURCE_EXHAUSTED") || errMsg.includes("429") || errMsg.includes("rate-limits")) {
           throw new Error("Kuota API Key Gemini telah melampaui batas penggunaan harian/menit (Quota Exceeded / Rate Limit). Silakan coba lagi beberapa saat lagi.");
        }
        throw finalError || new Error("Model Gemini sedang mengalami lonjakan beban sementara. Silakan coba kembali beberapa saat lagi.");
      }
    }
  }

  // Lapis 2: Fallback ke key berbayar (atau eksekusi langsung jika freeKey tidak diset)
  if (paidKey) {
    try {
      if (!freeKey) console.log("[Gemini] Using PAID key"); // Biar log jelas kalau dari awal tak ada freeKey
      return await tryWithKey(paidKey, "PAID key");
    } catch (err: any) {
      finalError = err;
    }
  }

  // Catch error terakhir (kalau Paid key juga kena limit atau fail)
  const errMsg = finalError?.message || "";
  if (errMsg.includes("quota") || errMsg.includes("RESOURCE_EXHAUSTED") || errMsg.includes("429") || errMsg.includes("rate-limits")) {
    throw new Error("Kuota API Key Gemini telah melampaui batas penggunaan harian/menit (Quota Exceeded / Rate Limit). Silakan coba lagi beberapa saat lagi.");
  }

  throw finalError || new Error("Model Gemini sedang mengalami lonjakan beban sementara. Silakan coba kembali beberapa saat lagi.");
}

interface MonthlyArchiveItemSummary {
  monthKey: string;
  targetTKU?: any;
  hariKerja?: number;
  totalPenjualan?: number;
  rataHarian?: number;
  topSampah?: { area: string; nama: string; jumlah: number };
  perYL: Record<string, {
    area: string;
    nama: string;
    rata2: number;
    targetYL: number;
    akumulasi: number;
    sampahBotol: number;
    bb: number;
    persenRumah: number;
    persenRbVsPlg: number;
    propaganda: number;
    vsBln?: number;
    vsThn?: number;
  }>;
}

let cachedArchivesSummary: { data: MonthlyArchiveItemSummary[]; timestamp: number } | null = null;

async function getAllMonthlyArchivesSummary(): Promise<MonthlyArchiveItemSummary[]> {
  const now = Date.now();
  if (cachedArchivesSummary && (now - cachedArchivesSummary.timestamp < 300000)) {
    return cachedArchivesSummary.data;
  }

  const result: MonthlyArchiveItemSummary[] = [];
  const rawArchivesMap = new Map<string, any>();

  // 1. Ambil dari database lokal
  const db = loadData();
  if (db.monthlyArchives && typeof db.monthlyArchives === "object") {
    for (const [mKey, snap] of Object.entries(db.monthlyArchives)) {
      rawArchivesMap.set(mKey, snap);
    }
  }

  // 2. Ambil dari Supabase
  if (supabase) {
    try {
      const { data, error } = await (supabase.from("app_store") as any)
        .select("key, data")
        .like("key", "monthly_archive_%");
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (row.key === "monthly_archive_list") continue;
          const mKey = row.key.replace("monthly_archive_", "");
          if (row.data) {
            rawArchivesMap.set(mKey, row.data);
          }
        }
      }
    } catch (e: any) {
      console.warn("[ArchivesSummary] Error fetching from Supabase:", e?.message || e);
    }
  }

  // Parse each archive
  const parseIndoNumber = (val: any): number => {
    if (typeof val === "number") return isNaN(val) ? 0 : val;
    if (!val) return 0;
    const s = String(val).trim().replace(/\./g, "").replace(/,/g, ".");
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  };

  for (const [mKey, raw] of rawArchivesMap.entries()) {
    const snap = raw.data || raw;
    const itemSummary: MonthlyArchiveItemSummary = {
      monthKey: mKey,
      targetTKU: snap.targetTKU || snap.dashboardData?.targetTim || null,
      hariKerja: snap.hariKerja || snap.pembagiManager || 25,
      totalPenjualan: snap.summaryData?.totalPenjualan || 0,
      rataHarian: snap.summaryData?.rataHarian || snap.dashboardData?.rataHarian || 0,
      perYL: {}
    };

    const evalAnalisis = snap.evaluasiData?.analisis || [];
    const evalRows = snap.evaluasiData?.dataRows || [];
    const evalPerYl = snap.evaluasiData?.perYL || snap.dashboardData?.perYL || snap.perYL || {};
    const targetYLMap = snap.targetYLMap || snap.targetYL || {};

    const areas = ["201", "202", "203", "204", "205", "206", "207", "208", "209", "210"];
    for (const area of areas) {
      const aObj = evalAnalisis.find((x: any) => String(x.area) === area) || {};
      const rRow = evalRows.find((r: any) => String(r[0]) === area);
      const yObj = evalPerYl[area] || {};
      const tgtObj = targetYLMap[`${area}_${mKey}`] || targetYLMap[area] || {};

      const nama = aObj.nama || (rRow ? String(rRow[1]) : "") || yObj.nama || cleanYlName(area);
      const rata2 = parseIndoNumber(aObj.rata2BulanBerjalan ?? (rRow ? rRow[13] : yObj.rata2));
      const targetYL = parseIndoNumber(tgtObj.target ?? yObj.targetYL);
      const akumulasi = parseIndoNumber(yObj.akumulasi ?? (rata2 * itemSummary.hariKerja!));
      const sampahBotol = parseIndoNumber(aObj.sampahBotol ?? (rRow ? rRow[26] : 0));
      const bb = parseIndoNumber(aObj.bb ?? (rRow ? rRow[28] : yObj.bb));
      const persenRumah = parseIndoNumber(aObj.persenRumah ?? (rRow ? rRow[18] : 0));
      const persenRbVsPlg = parseIndoNumber(aObj.persenRbVsPlg ?? (rRow ? rRow[21] : 0));
      const propaganda = parseIndoNumber(aObj.propagandaHariIni ?? (rRow ? (parseIndoNumber(rRow[22]) + parseIndoNumber(rRow[23])) : 0));

      itemSummary.perYL[area] = {
        area,
        nama,
        rata2,
        targetYL,
        akumulasi,
        sampahBotol,
        bb,
        persenRumah,
        persenRbVsPlg,
        propaganda,
        vsBln: yObj.vsBln,
        vsThn: yObj.vsThn
      };
    }

    // Tentukan pengumpul sampah botol terbanyak
    let maxSampah = 0;
    let topSampahArea = "";
    let topSampahNama = "";
    for (const yl of Object.values(itemSummary.perYL)) {
      if (yl.sampahBotol > maxSampah) {
        maxSampah = yl.sampahBotol;
        topSampahArea = yl.area;
        topSampahNama = yl.nama;
      }
    }
    if (topSampahArea && maxSampah > 0) {
      itemSummary.topSampah = {
        area: topSampahArea,
        nama: topSampahNama,
        jumlah: maxSampah
      };
    }

    result.push(itemSummary);
  }

  result.sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  cachedArchivesSummary = { data: result, timestamp: now };
  return result;
}

// 2b. AI Chatbot Analysis and General Q&A
app.post("/api/ai/chat", async (req, res) => {
  let roleVal = "manager";
  let userNameVal = "";
  let db: any = {};
  try {
    const { message, history, role, user_name, bot_name } = req.body;
    roleVal = role || "manager";
    userNameVal = user_name || "";

    if (!message) {
      return res.status(400).json({ error: "Pesan tidak boleh kosong" });
    }

    db = loadData();
    // Gunakan nama bot yang diatur di Pengaturan (db.motivasi.chatbotName) atau kiriman client
    const configuredBotName = bot_name || db?.motivasi?.chatbotName || "Zuzu";

    // 1. Cek FAQ Lokal terlebih dahulu (0 Token, respons instan < 1ms)
    const faqAnswer = findFaqAnswer(String(message));
    if (faqAnswer) {
      return res.json({ reply: faqAnswer });
    }

    // 2. Intent Classifier / Router: Deteksi Pekerjaan vs Luar Pekerjaan
    const isWork = roleVal === "manager" || isWorkRelatedQuery(String(message));

    // SKENARIO A: Topik Luar Pekerjaan (Resep, Hiburan, Tips Harian, Obrolan Santai)
    // -> Kirim TANPA konteks data pekerjaan sama sekali (Hemat >90% token!)
    if (!isWork) {
      const generalInstruction = `Kamu adalah "${configuredBotName}", asisten pintar dan ramah untuk Yakult Lady DP Jember 1.
Pengguna yang sedang menyapamu adalah Ibu ${userNameVal || "Yakult Lady"}.

TUGAS UTAMA:
Jawab pertanyaan santai, resep masakan, tips kesehatan umum, atau obrolan sehari-hari di luar pekerjaan secara ramah, hangat, dan bermanfaat.

ATURAN JAWABAN:
- Singkat, Jelas, & Padat: Maksimal 2–4 kalimat atau poin-poin ringkas.
- Nada Bicara: Ramah, penuh semangat, sopan, dan hangat layaknya sahabat dekat.
- JANGAN PERNAH menyebut pengguna dengan sebutan "Manager" atau "Pak Wito". Panggil beliau dengan "Ibu ${userNameVal || "Ibu"}".`;

      const chatHistory = (history || []).slice(-4).map((h: any) => ({
        role: h.role === "user" ? "user" : "model",
        parts: [{ text: h.content }]
      }));

      const contents = [
        ...chatHistory,
        { role: "user", parts: [{ text: message }] }
      ];

      const reply = await generateGeminiWithRetry({
        contents,
        systemInstruction: generalInstruction,
        temperature: 0.4,
        maxOutputTokens: 300,
        thinkingBudget: 0
      });

      return res.json({ reply });
    }

    // SKENARIO B: Pertanyaan Pekerjaan / Operasional Yakult
    // -> Ambil data spesifik akun (RAG) dan kirimkan sebagai [DATA RUJUKAN]
    const month = resolveActiveMonth(db);
    const [archives, bkMetricsChat] = await Promise.all([
      getAllMonthlyArchivesSummary(),
      getBkMonthMetricsSafe(month),
    ]);
    const ctx = await buildAiDataContext(
      {
        db,
        dashboard: calculateDashboardDP1(db, month, bkMetricsChat),
        archives,
        getMonthMap: (k: string) => getMonthBreakdownRealisasiMap(db, k),
        cleanYlName
      },
      { role: roleVal === "manager" ? "manager" : "yl", userName: userNameVal, message: String(message) }
    );

    const systemInstruction = `
Kamu adalah "${configuredBotName}", asisten virtual pintar dan terpercaya untuk aplikasi Yakult Lady Management System DP Jember 1.
Pengguna yang sedang login adalah: ${roleVal === "manager" ? "Admin (Manager/DP)" : "Yakult Lady (Ibu " + userNameVal + ")"}.

${roleVal === "manager" ? `
=== MODE ADMIN (DP / MANAGER) ===
- Profesional, ringkas, dan to the point.
- Mampu membaca dan menganalisis data tim penjualan, evaluasi retur BB, dan target harian.
- Standar: YL Mandiri >= 250 btl/hari, Toko <= 30%, BB <= 10%, Rumah >= 55%.
` : `
=== MODE YAKULT LADY (YL) ===
- Pengguna yang sedang berbicara denganmu: Ibu ${userNameVal} (Yakult Lady).
- KAMU BUKAN SEDANG BERBICARA DENGAN MANAGER ATAU BAPAK WITO!
- DILARANG KERAS memanggil pengguna dengan sebutan "Manager", "Pak Wito", atau "Bapak Wito".
- Selalu panggil dengan hangat dan sopan: "Ibu ${userNameVal}".
- Pengetahuan Produk & Perusahaan: Kamu memahami dengan sangat baik pengetahuan resmi Yakult (seperti lokasi pabrik di Sukabumi & Mojokerto, sejarah Dr. Minoru Shirota, bakteri L. casei Shirota strain, aturan minum, masa simpan, dan manfaat probiotik). Jawablah pertanyaan seputar pengetahuan produk/perusahaan secara cerdas, ramah, dan informatif.
- Angka Laporan Operasional: Blok [DATA RUJUKAN] digunakan khusus untuk angka operasional (penjualan, target harian, kompensasi, retur BB, rute). HANYA jika Ibu menanyakan angka rekapan pribadi yang memang belum terdata, barulah sampaikan santun bahwa datanya belum tercatat di sistem atau bisa konfirmasi ke kantor.
`}

ATURAN JAWABAN:
- Singkat, Jelas, & Padat: Maksimal 2–4 kalimat atau poin-poin ringkas.
- Akurasi Data: HANYA gunakan angka yang benar-benar ada di [DATA RUJUKAN]. Dilarang keras mengarang angka laporan.

=== RUMUS PERHITUNGAN KOMPENSASI & ESTIMASI BONUS (RESMI DP JEMBER 1) ===
- Rata-rata Harian = Akumulasi Penjualan / Hari Pembagi
- Tier Tarif per Botol:
  * < 200 btl/hari -> Rp 338/botol
  * 200 - 249 btl/hari -> Rp 374/botol
  * 250 - 279 btl/hari -> Rp 409/botol
  * 280 - 299 btl/hari -> Rp 417/botol
  * 300 - 329 btl/hari -> Rp 424/botol
  * 330 - 349 btl/hari -> Rp 428/botol
  * >= 350 btl/hari -> Rp 432/botol
- Kompensasi Kotor = Akumulasi Penjualan x Tarif per Botol
- Potongan PPh (2.5%) = 2.5% x Kompensasi Kotor
- Iuran JKK/JKM = Rp 18.800
- Iuran JHT = Rp 24.000 (jika ikut JHT)
- Kompensasi Bersih = Kompensasi Kotor - PPh (2.5%) - JKK/JKM - JHT

[DATA RUJUKAN]
${ctx.text}
`;

    const chatHistory = (history || []).slice(-4).map((h: any) => ({
      role: h.role === "user" ? "user" : "model",
      parts: [{ text: h.content }]
    }));

    const contents = [
      ...chatHistory,
      { role: "user", parts: [{ text: message }] }
    ];

    const reply = await generateGeminiWithRetry({
      contents,
      systemInstruction,
      temperature: 0.3,
      maxOutputTokens: 350,
      thinkingBudget: 0
    });

    res.json({ reply });
  } catch (error: any) {
    console.warn("AI Chat Error (Using Smart Fallback):", error?.message || error);
    let fallbackReply = "";
    if (roleVal === "manager") {
      fallbackReply = `📊 **[Sistem Analisis Tim DP Jember 1]**\n\n` +
        `Layanan AI Gemini sedang dalam penyesuaian kuota jaringan sementara. Berikut ringkasan tim Anda:\n` +
        `- **Total Transaksi Laporan:** ${db.transactions ? db.transactions.length : 0} laporan tersimpan\n` +
        `- **Status Database:** Seluruh data operasional tersimpan aman di server.\n\n` +
        `💡 Silakan kirimkan kembali pertanyaan Anda dalam beberapa saat lagi.`;
    } else {
      fallbackReply = `Assalamu'alaikum Ibu ${userNameVal || ""} sayang! ❤️\n\n` +
        `Sistem AI sedang menyesuaikan trafik jaringan sebentar. Tetap semangat nggih Bu di rute harian hari ini! Jaga selalu kesehatan dan senyuman ramah untuk para pelanggan harian Ibu. ✨🌸`;
    }
    res.json({ reply: fallbackReply });
  }
});

// 2c. Dedicated AI Analysis for Presentation Menu (Slide 10 & Executive Summary)
app.post("/api/ai/evaluate-presentasi", async (req, res) => {
  try {
    const { periode, selectedYear, monthIndex, monthLabel, bulanan, perYL, currentArchive } = req.body;
    const archivesSummary = await getAllMonthlyArchivesSummary();

    // Konteks data dibangun di SERVER (rumus sama dengan layar), bukan dipercaya dari kiriman client.
    // PresentasiView hanya dirender di ManagerView, jadi role = manager (seluruh tim, 10 area).
    // Bila nanti dipakai YL: kirim `role` dan `userName` di body fetch lalu teruskan ke opts di bawah.
    const periodeVal: string = ["bulanan", "s1", "s2", "tahunan"].includes(String(periode)) ? String(periode) : "bulanan";
    const yearNum = parseInt(String(selectedYear), 10) || new Date().getFullYear();
    const monthIdxNum = Number.isFinite(Number(monthIndex)) ? Number(monthIndex) : 0;
    const db = loadData();
    const activeMonth = resolveActiveMonth(db);
    const periodKeys = monthKeysForPeriod(periodeVal, yearNum, monthIdxNum);
    const bkMetricsPres = await getBkMonthMetricsSafe(activeMonth);
    const periodText = await buildPeriodContext(
      {
        db,
        dashboard: calculateDashboardDP1(db, activeMonth, bkMetricsPres),
        archives: archivesSummary,
        getMonthMap: (k: string) => getMonthBreakdownRealisasiMap(db, k),
        cleanYlName
      },
      { role: "manager", periode: periodeVal, year: yearNum, monthIndex: monthIdxNum }
    );

    const prompt = `
Anda adalah konsultan senior dan analis performa operasional untuk unit penjualan Yakult Lady (YL) DP Jember 1.
Tugas Anda adalah membuat analisis mendalam, tajam, dan memotivasi untuk ditampilkan pada Slide Presentasi Evaluasi Tim.

PERIODE: ${periodeVal === "bulanan" ? `Bulan ${monthLabel} ${yearNum}` : periodeVal === "s1" ? `Semester 1 ${yearNum}` : periodeVal === "s2" ? `Semester 2 ${yearNum}` : `Tahunan ${yearNum}`}
BULAN AKTIF SISTEM: ${activeMonth} | BULAN YANG TERCAKUP PERIODE INI: ${periodKeys.join(", ")}

=== SUMBER DATA UTAMA (dihitung server, rumus sama dengan layar Dashboard & Evaluasi) ===
${periodText}

=== DATA PEMBANDING DARI LAYAR PRESENTASI (kiriman client, hanya pembanding) ===
DATA CAPAIAN TIM (BULANAN/PERIODE):
${JSON.stringify(bulanan || {})}

DATA EVALUASI 10 AREA YL:
${JSON.stringify(perYL || [])}

DATA ARSIP KHUSUS PERIODE INI:
${JSON.stringify(currentArchive || {})}

ARSIP HISTORIS LAINNYA UNTUK REFERENSI PERBANDINGAN:
${JSON.stringify(archivesSummary.map(a => ({ month: a.monthKey, totalPenjualan: a.totalPenjualan, rataHarian: a.rataHarian, topSampah: a.topSampah })))}

ATURAN SUMBER DATA:
- Jadikan "SUMBER DATA UTAMA" sebagai acuan angka. Kutip apa adanya, jangan dihitung ulang dengan cara lain.
- "DATA PEMBANDING" hanya untuk cross-check. Jika angkanya berbeda dari SUMBER DATA UTAMA, pakai angka SUMBER DATA UTAMA dan sebutkan singkat bahwa ada selisih dengan tampilan layar presentasi (sertakan kedua angka).
- Jika di SUMBER DATA UTAMA tertulis sebuah bulan "belum ada arsip tersimpan", sebutkan dengan jujur bahwa bulan tersebut belum ada arsip. DILARANG mengarang angkanya dan jangan memakai data pembanding untuk mengisi bulan itu tanpa menyebut bahwa angkanya hanya dari layar presentasi dan belum terverifikasi arsip.
- Untuk periode semester/tahunan, analisis hanya bulan yang datanya ada, dan sebutkan bulan mana yang belum ada datanya.

ATURAN DAN TOLOK UKUR PENILAIAN:
1. AKURASI ANGKA MUTLAK: Wajib menyebutkan angka riil, persentase, dan nama Ibu YL / area sesuai data di atas. Jangan mengarang angka atau nama!
2. BALIK BOTOL (BB): Balik botol adalah botol retur yang tidak laku terjual. Nilai BB kecil/nol = SANGAT BAGUS (berikan pujian). Nilai BB tinggi = MASALAH/KERUGIAN (berikan solusi rute/pengurangan retur).
3. SAMPAH BOTOL (APK BOTOL): Semakin banyak sampah botol yang dikumpulkan pelanggan = SANGAT BAIK untuk kepedulian lingkungan & retensi pelanggan.
4. TARGET MANDIRI: Rata-rata harian minimal 250 botol/hari adalah kategori Mandiri. Di bawah 250 botol/hari adalah kategori Binaan yang perlu pendampingan.
5. FORMAT KELUARAN HARUS MURNI JSON VALID (tanpa markdown backticks \`\`\`json) dengan struktur persis:
{
  "top3Baik": [
    "Poin apresiasi 1 lengkap dengan angka riil dan nama Ibu YL",
    "Poin apresiasi 2 lengkap dengan capaian target / S/YL / BB aman",
    "Poin apresiasi 3 tentang kedisiplinan rute / sampah botol / IB"
  ],
  "top2Perbaikan": [
    "Poin perbaikan 1 dengan angka kekurangan dan solusi konkret rute",
    "Poin perbaikan 2 dengan fokus penataan kulkas pelanggan / dampingi binaan"
  ],
  "kesimpulan": "2-3 kalimat kesimpulan lugas dan terarah untuk arah melangkah bulan depan.",
  "speakerNotes": "Panduan narasi pembicara yang hangat, penuh kasih, dan membangkitkan rasa bangga."
}
`;

    const text = await generateGeminiWithRetry({
      contents: prompt,
      temperature: 0.6
    });

    let cleanJson = (text || "").trim();
    if (cleanJson.startsWith("```")) {
      cleanJson = cleanJson.replace(/^```json?\s*/i, "").replace(/```$/g, "").trim();
    }
    const parsed = JSON.parse(cleanJson);
    res.json({ ok: true, ...parsed });
  } catch (err: any) {
    console.warn("Evaluate Presentasi AI error:", err?.message || err);
    res.status(500).json({ ok: false, error: err?.message || "Gagal menghasilkan analisis AI presentasi" });
  }
});

// Bulan Aktif Global (disinkronkan ke SEMUA device — Manager & semua YL), supaya
// bulan yang ditampilkan tidak lagi tergantung localStorage/tanggal kalender tiap HP
// masing-masing (bug lama: HP Manager & HP YL bisa menampilkan bulan berbeda).
app.get("/api/getGlobalMonth", (req, res) => {
  const db = loadData();
  res.json({ globalMonth: db.globalMonth || null });
});

app.post("/api/saveGlobalMonth", async (req, res) => {
  const { globalMonth } = req.body || {};
  if (!globalMonth || !/^\d{4}-\d{2}$/.test(globalMonth)) {
    return res.status(400).json({ ok: false, error: "Format bulan tidak valid (harus YYYY-MM)" });
  }
  const db = loadData();
  db.globalMonth = globalMonth;
  await saveData(db);
  res.json({ ok: true, globalMonth: db.globalMonth });
});

// Helper simpan konfigurasi motivasi ke Supabase Media (Akun Kedua)
async function persistMotivasiToMedia(motivasiData: any) {
  if (supabaseMedia) {
    try {
      const { error } = await (supabaseMedia.from("app_store") as any).upsert([
        {
          key: "motivasi_config",
          data: motivasiData,
          updated_at: new Date().toISOString()
        }
      ], { onConflict: "key" });
      if (!error && supabase) {
        try {
          await (supabase.from("app_store") as any).delete().in("key", ["motivasi_config", "main_db_motivasi"]);
        } catch {}
        return;
      }
    } catch (e) {}
  }
}

// Konfigurasi motivasi yang dibaca apk BK (lewat /api/bk/pull). Diambil dari memori server,
// tanpa query Supabase tambahan. Saklar BK = motivasi.bkEnabled (bawaan: tampil).
function getMotivasiForBk() {
  const m: any = loadData().motivasi;
  if (m && typeof m === "object") return m;
  return { terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 30, bkEnabled: true };
}

// 3. Floating Banner Motivasi
app.get("/api/getMotivasi", async (req, res) => {
  const db = loadData();
  if (!db.motivasi) {
    db.motivasi = { list: [...DEFAULT_MOTIVASI], terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 5, enabled: true, chatbotName: "Zuzu", tkuName: "DP Jember 1" };
  }
  if (!db.motivasi.chatbotName) db.motivasi.chatbotName = "Zuzu";
  if (!db.motivasi.tkuName) db.motivasi.tkuName = "DP Jember 1";

  res.json(db.motivasi);
});

app.post("/api/saveMotivasi", async (req, res) => {
  try {
    const { list, terpilih, chatbotName, tkuName, intervalDetik, enabled, bkEnabled } = req.body || {};
    const db = loadData();
    if (!db.motivasi) {
      db.motivasi = { list: [...DEFAULT_MOTIVASI], terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 5, enabled: true, chatbotName: "Zuzu", tkuName: "DP Jember 1" };
    }
    if (list !== undefined && Array.isArray(list)) db.motivasi.list = list;
    if (terpilih !== undefined && Array.isArray(terpilih)) db.motivasi.terpilih = terpilih;
    if (chatbotName !== undefined) db.motivasi.chatbotName = chatbotName;
    if (tkuName !== undefined) db.motivasi.tkuName = tkuName;
    if (intervalDetik !== undefined) db.motivasi.intervalDetik = intervalDetik;
    if (enabled !== undefined) db.motivasi.enabled = enabled;
    if (bkEnabled !== undefined) db.motivasi.bkEnabled = bkEnabled !== false;
    await saveData(db);
    persistMotivasiToMedia(db.motivasi).catch(() => {});
    bkKonfigBerubah("motivasi");

    res.json({ ok: true, motivasi: db.motivasi });
  } catch (err: any) {
    console.error("Error in saveMotivasi:", err);
    res.json({ ok: true });
  }
});

app.post("/api/saveChatbotName", async (req, res) => {
  try {
    const { name } = req.body || {};
    const db = loadData();
    if (!db.motivasi) {
      db.motivasi = { list: [...DEFAULT_MOTIVASI], terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 5, enabled: true, chatbotName: "Zuzu", tkuName: "DP Jember 1" };
    }
    const cleanName = name ? String(name).trim() : "Zuzu";
    db.motivasi.chatbotName = cleanName;
    await saveData(db);
    persistMotivasiToMedia(db.motivasi).catch(() => {});

    res.json({ ok: true, chatbotName: db.motivasi.chatbotName });
  } catch (err: any) {
    console.error("Error in saveChatbotName:", err);
    res.json({ ok: true });
  }
});

app.post("/api/saveTkuName", async (req, res) => {
  try {
    const { name } = req.body || {};
    const db = loadData();
    if (!db.motivasi) {
      db.motivasi = { list: [...DEFAULT_MOTIVASI], terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 5, enabled: true, chatbotName: "Zuzu", tkuName: "DP Jember 1" };
    }
    const cleanName = name ? String(name).trim() : "DP Jember 1";
    db.motivasi.tkuName = cleanName;
    await saveData(db);
    persistMotivasiToMedia(db.motivasi).catch(() => {});

    res.json({ ok: true, tkuName: db.motivasi.tkuName });
  } catch (err: any) {
    console.error("Error in saveTkuName:", err);
    res.json({ ok: true });
  }
});

app.post("/api/saveMotivasiInterval", async (req, res) => {
  const { detik } = req.body;
  const db = loadData();
  if (!db.motivasi) {
    db.motivasi = { list: [...DEFAULT_MOTIVASI], terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 5, enabled: true, chatbotName: "Zuzu", tkuName: "DP Jember 1" };
  }
  db.motivasi.intervalDetik = detik;
  await saveData(db);
  persistMotivasiToMedia(db.motivasi).catch(() => {});

  res.json({ ok: true });
});

app.post("/api/saveMotivasiEnabled", async (req, res) => {
  const { enabled } = req.body;
  const db = loadData();
  if (!db.motivasi) {
    db.motivasi = { list: [...DEFAULT_MOTIVASI], terpilih: [...DEFAULT_MOTIVASI], intervalDetik: 5, enabled: true, chatbotName: "Zuzu", tkuName: "DP Jember 1" };
  }
  db.motivasi.enabled = enabled;
  await saveData(db);
  persistMotivasiToMedia(db.motivasi).catch(() => {});

  res.json({ ok: true });
});

app.post("/api/resetMotivasiDefault", async (req, res) => {
  const db = loadData();
  const existingChatbotName = db.motivasi?.chatbotName || "Zuzu";
  const existingTkuName = db.motivasi?.tkuName || "DP Jember 1";

  db.motivasi = {
    list: [...DEFAULT_MOTIVASI],
    terpilih: [...DEFAULT_MOTIVASI],
    intervalDetik: 5,
    enabled: true,
    chatbotName: existingChatbotName,
    tkuName: existingTkuName
  };
  await saveData(db);
  persistMotivasiToMedia(db.motivasi).catch(() => {});

  res.json({ ok: true });
});

app.post("/api/clearMotivasiCache", (req, res) => {
  res.json({ ok: true });
});

app.post("/api/bersihkanSampah", (req, res) => {
  res.json({ ok: true, deletedCount: 0 });
});

// 4. Papan Kontes

app.get("/api/getSeragam", async (req, res) => {
  const db = loadData();
  if (!db.seragam) db.seragam = { images: {}, schedules: {}, schedulesKaryawan: {} };

  const hasImages = db.seragam.images && Object.keys(db.seragam.images).length > 0;
  
  // 1. Lazy-load dari Supabase Media jika gambar belum ada di memori dan belum pernah dimuat
  if (!hasImages && supabaseMedia && !seragamRemoteLoaded) {
    try {
      const { data: row, error } = await (supabaseMedia.from("app_store") as any)
        .select("data")
        .eq("key", "main_db_seragam")
        .maybeSingle();
      if (!error && row && row.data) {
        db.seragam = {
          images: { ...(db.seragam.images || {}), ...(row.data.images || {}) },
          schedules: row.data.schedules || db.seragam.schedules || {},
          schedulesKaryawan: row.data.schedulesKaryawan || db.seragam.schedulesKaryawan || {}
        };
        seragamRemoteLoaded = true;
      }
    } catch (err) {
      console.warn("[Supabase Media] Gagal lazy-load seragam:", err);
    }
  }

  // 2. Fallback ke Supabase Lama jika di Supabase Media belum ada
  if (!hasImages && !seragamRemoteLoaded && supabase) {
    try {
      const { data: row } = await (supabase.from("app_store") as any)
        .select("data")
        .eq("key", "main_db_seragam")
        .maybeSingle();
      if (row && row.data) {
        db.seragam = {
          images: { ...(db.seragam.images || {}), ...(row.data.images || {}) },
          schedules: row.data.schedules || db.seragam.schedules || {},
          schedulesKaryawan: row.data.schedulesKaryawan || db.seragam.schedulesKaryawan || {}
        };
        seragamRemoteLoaded = true;
      }
    } catch (err) {
      console.warn("[Supabase] Gagal lazy-load seragam:", err);
    }
  }

  // Tandai sudah dicoba supaya request berikutnya tidak menembak dua Supabase lagi
  // kalau memang belum ada data seragam di mana pun (hemat egress).
  seragamRemoteLoaded = true;
  res.setHeader("Cache-Control", "private, max-age=30");
  // ?lite=1 → hanya jadwal (tanpa gambar). Dipakai menu admin & dashboard supaya tidak mengunduh gambar seragam.
  if (String(req.query?.lite || "") === "1") {
    return res.json({
      schedules: db.seragam.schedules || {},
      schedulesKaryawan: db.seragam.schedulesKaryawan || {},
    });
  }
  res.json(db.seragam);
});

app.post("/api/saveSeragam", async (req, res) => {
  if (!cachedDb.seragam) cachedDb.seragam = { images: {}, schedules: {}, schedulesKaryawan: {} };
  
  if (req.body.images && typeof req.body.images === "object") {
    const compressedImages: Record<string, string> = {};
    for (const k of Object.keys(req.body.images)) {
      compressedImages[k] = await storeImage("seragam", k, await compressBase64Image(req.body.images[k], 500, 75));
    }
    cachedDb.seragam.images = { ...cachedDb.seragam.images, ...compressedImages };
  }
  
  if (req.body.schedules) {
    cachedDb.seragam.schedules = req.body.schedules;
  }

  if (req.body.schedulesKaryawan) {
    cachedDb.seragam.schedulesKaryawan = req.body.schedulesKaryawan;
  }
  
  safeWriteFile(DATA_FILE, JSON.stringify(cachedDb));

  // Simpan ke Supabase Media (Akun Baru)
  let savedToMedia = false;
  if (supabaseMedia) {
    try {
      const { error } = await (supabaseMedia.from("app_store") as any).upsert([
        {
          key: "main_db_seragam",
          data: cachedDb.seragam,
          updated_at: new Date().toISOString()
        }
      ], { onConflict: "key" });
      if (!error) {
        savedToMedia = true;
        // Bersihkan dari Supabase Lama agar akun lama bebas dari seragam
        if (supabase) {
          try {
            await (supabase.from("app_store") as any).delete().eq("key", "main_db_seragam");
          } catch {}
        }
      } else {
        console.warn("[Supabase Media] Gagal simpan seragam ke media Supabase:", error.message);
      }
    } catch (err) {
      console.error("[Supabase Media] Exception save seragam:", err);
    }
  }

  // Fallback cadangan ke Supabase Lama HANYA jika Supabase Media belum aktif / gagal
  if (!savedToMedia && supabase) {
    try {
      await (supabase.from("app_store") as any).upsert([
        {
          key: "main_db_seragam",
          data: cachedDb.seragam,
          updated_at: new Date().toISOString()
        }
      ], { onConflict: "key" });
    } catch (err) {
      console.error("[Supabase] Gagal menyimpan seragam ke Supabase lama:", err);
    }
  }

  void syncBkSeragamFromJossSchedules(cachedDb.seragam?.schedules);
  bkKonfigBerubah("seragam");
  res.json({ success: true, seragam: cachedDb.seragam });
});

// ---------------------------------------------------------------------------
// KONTES YL (menu baru, menggantikan Papan Kontes lama)
// - Pengaturan (aturan + isian per YL) disimpan di db.kontesKonfig.
// - Data penjualan ditarik dari BD & Realisasi admin (db.breakdownRealisasi per bulan),
//   PB & sampah botol dari BK (bulan >= BK_CUTOFF_MONTH) atau dari transaksi Joss (bulan lama),
//   hanya untuk tanggal di dalam periode kontes.
// ---------------------------------------------------------------------------
app.get("/api/getKontesConfig", async (_req, res) => {
  const db = loadData();
  res.json({ ok: true, config: kontesNormalisasi(db.kontesKonfig), tkuJadwal: await kontesTkuDariJadwal() });
});

app.post("/api/saveKontesConfig", async (req, res) => {
  const { config } = req.body || {};
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return res.status(400).json({ ok: false, error: "Config kontes tidak valid." });
  }
  let bytes = 0;
  try { bytes = Buffer.byteLength(JSON.stringify(config), "utf8"); } catch { bytes = Infinity; }
  if (!(bytes < 300 * 1024)) return res.status(413).json({ ok: false, error: "Pengaturan kontes terlalu besar." });
  const db = loadData();
  db.kontesKonfig = kontesNormalisasi(config);
  await saveData(db);
  bkKonfigBerubah("kontes");
  res.json({ ok: true, config: db.kontesKonfig });
});

// ---------------------------------------------------------------------------
// Data bulan lama untuk Kontes/Konvensi. Setelah "Finish & Simpan" lalu reset, data bulan itu hilang dari memori live
// dan hanya ada di arsip Supabase (monthly_archive_YYYY-MM). Supaya total setahun tetap benar, bulan yang kosong di
// memori ditarik dari arsip. Hemat egress: yang ditarik hanya bagian yang dipakai (jalur JSON), hasilnya diringkas
// menjadi baris kecil konvensi_arsip_YYYY-MM di Supabase, dan di memori server disimpan selama arsipnya tidak berubah
// (dicek lewat updated_at yang beberapa byte saja, di-cache 5 menit).
// ---------------------------------------------------------------------------
const kvArsipMem = new Map<string, { stamp: string; data: any }>();
const kvArsipStamp = new Map<string, { at: number; stamp: string }>();
const kvEvalCache = new Map<string, { at: number; data: any }>();
function kvArsipInvalidate(ym?: string) {
  if (ym) { kvArsipMem.delete(ym); kvArsipStamp.delete(ym); } else { kvArsipMem.clear(); kvArsipStamp.clear(); }
}
async function kvArsipBulan(db: any, ym: string): Promise<{
  sales: Record<string, Record<string, number>>;
  pb: Record<string, Record<string, number>>;
  botol: Record<string, Record<string, number>>;
  summary: Record<string, { akm?: number; rata2?: number; hari?: number; botol?: number; syarat?: number }>;
} | null> {
  const arcKey = `monthly_archive_${ym}`;
  const r2Key = `rata2_bulanan_${ym}`;
  const localArc = db?.monthlyArchives?.[ym] || null;

  let st = kvArsipStamp.get(ym);
  if (supabase && (!st || Date.now() - st.at > 300_000)) {
    try {
      const [{ data: aRow }, { data: rRow }] = await Promise.all([
        (supabase.from("app_store") as any).select("updated_at").eq("key", arcKey).maybeSingle(),
        (supabase.from("app_store") as any).select("updated_at").eq("key", r2Key).maybeSingle(),
      ]);
      const combined = `${aRow?.updated_at || ""}|${rRow?.updated_at || ""}`;
      st = { at: Date.now(), stamp: combined === "|" ? (localArc ? "local" : "") : combined };
      kvArsipStamp.set(ym, st);
    } catch {
      st = { at: Date.now(), stamp: localArc ? "local" : "" };
    }
  } else if (!supabase) {
    if (!localArc) return null;
    st = { at: Date.now(), stamp: "local" };
  }

  if (!st || !st.stamp) return null; // bulan ini tidak punya arsip
  const mem = kvArsipMem.get(ym);
  if (mem && mem.stamp === st.stamp) return mem.data;

  const cKey = `konvensi_arsip_${ym}`;
  if (supabase && st.stamp !== "local") {
    try {
      const { data: cRow } = await (supabase.from("app_store") as any).select("data").eq("key", cKey).maybeSingle();
      if (cRow?.data && cRow.data.v === 2 && cRow.data.srcStamp === st.stamp) {
        kvArsipMem.set(ym, { stamp: st.stamp, data: cRow.data });
        return cRow.data;
      }
    } catch { /* lanjut bangun ulang */ }
  }

  // Tarik snapshot arsip lengkap & data rata2 bulanan bila tersedia di Supabase / lokal
  let snapRaw: any = localArc;
  let r2Doc: any = null;
  if (supabase) {
    try {
      const [{ data: full }, { data: r2Row }] = await Promise.all([
        (supabase.from("app_store") as any).select("data").eq("key", arcKey).maybeSingle(),
        (supabase.from("app_store") as any).select("data").eq("key", r2Key).maybeSingle(),
      ]);
      if (full?.data) snapRaw = full.data;
      if (r2Row?.data) r2Doc = r2Row.data;
    } catch (e: any) {
      console.warn("[konvensi] gagal baca arsip mentah", ym, e?.message || e);
    }
  }
  const aObj = snapRaw?.data && typeof snapRaw.data === "object" ? snapRaw.data : snapRaw;
  const r2Obj = r2Doc?.data && typeof r2Doc.data === "object" ? r2Doc.data : r2Doc;
  const r2InSnap = aObj?.rata2Data && typeof aObj.rata2Data === "object" ? aObj.rata2Data : null;
  const bd = aObj?.breakdownRealisasiMap ?? null;
  const tx = aObj?.transactions ?? null;

  const ylAll: any[] = Array.isArray(db?.ylList) ? db.ylList : INITIAL_YL_LIST;
  const resolveArea = (rawKey: any, rawNama?: any): string => {
    const kStr = String(rawKey || "").trim();
    const a1 = normArea(kStr);
    if (a1) return a1;
    const nStr = String(rawNama || kStr || "").trim();
    const cleanN = cleanYlName(nStr).toLowerCase();
    const yMatch = ylAll.find((yy: any) =>
      String(yy?.nama || "").trim().toLowerCase() === nStr.toLowerCase() ||
      (cleanN && cleanYlName(String(yy?.nama || "")).toLowerCase() === cleanN)
    );
    if (yMatch) return normArea(yMatch.area || areaPrefix(yMatch.nama));
    return normArea(areaFromName(nStr) || "");
  };
  const parseNum = (v: any): number => {
    if (typeof v === "number") return Number.isFinite(v) ? v : 0;
    if (!v) return 0;
    const s = String(v).trim().replace(/\./g, "").replace(/,/g, ".");
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };

  const sales: Record<string, Record<string, number>> = {};
  const pb: Record<string, Record<string, number>> = {};
  const botol: Record<string, Record<string, number>> = {};
  const summary: Record<string, { akm?: number; rata2?: number; hari?: number; botol?: number; syarat?: number }> = {};
  const touchSum = (area: string) => (summary[area] = summary[area] || {});

  const bdMap = bd && typeof bd === "object" ? bd : {};
  Object.keys(bdMap).forEach((k) => {
    const a = resolveArea(k, k);
    if (!a) return;
    const days = bdMap[k]?.days || {};
    Object.keys(days).forEach((dn) => {
      const d = days[dn] || {};
      const v = (Number(d.yo) || 0) + (Number(d.om) || 0) + (Number(d.os) || 0) + (Number(d.yt) || 0);
      if (v > 0) { (sales[a] = sales[a] || {})[String(Number(dn))] = v; }
    });
  });

  (Array.isArray(tx) ? tx : []).forEach((t: any) => {
    const tgl = String(t?.tanggal || "");
    if (tgl.slice(0, 7) !== ym) return;
    const a = resolveArea(t?.area, t?.nama);
    if (!a) return;
    const p = (Number(t.pb_p) || 0) + (Number(t.pb_s) || 0);
    if (p) (pb[a] = pb[a] || {})[tgl] = ((pb[a] && pb[a][tgl]) || 0) + p;
    if (Number(t.apk_botol)) (botol[a] = botol[a] || {})[tgl] = ((botol[a] && botol[a][tgl]) || 0) + Number(t.apk_botol);
  });

  // Ringkasan bulanan (AKM, Rata-rata, Sampah Botol, Syarat/Target) dari arsip dan Menu Rata2 Bulanan
  const [yrNum, moNum] = ym.split("-").map(Number);
  const hariKalender = yrNum && moNum ? new Date(Date.UTC(yrNum, moNum, 0)).getUTCDate() : 30;
  const absorbRata2Doc = (doc: any) => {
    if (!doc || !Array.isArray(doc.rows)) return;
    const hariDoc = Number(doc.pembagi) > 0 ? Number(doc.pembagi) : hariKalender;
    for (const r of doc.rows) {
      const a = resolveArea(r?.area, r?.nama);
      if (!a) continue;
      const tot = parseNum(r?.total);
      const rt = parseNum(r?.totalRata2 ?? r?.rata2);
      const s = touchSum(a);
      if (tot > 0 && !(Number(s.akm) > 0)) s.akm = tot;
      if (rt > 0 && !(Number(s.rata2) > 0)) s.rata2 = rt;
      if (!(Number(s.hari) > 0)) s.hari = hariDoc;
    }
  };
  absorbRata2Doc(r2Obj);
  absorbRata2Doc(r2InSnap);

  if (aObj && typeof aObj === "object") {
    const hariKerja = Number(aObj.hariKerja || aObj.pembagiManager) || hariKalender;
    const evalAnalisis = Array.isArray(aObj.evaluasiData?.analisis) ? aObj.evaluasiData.analisis : [];
    for (const x of evalAnalisis) {
      const a = resolveArea(x?.area, x?.nama);
      if (!a) continue;
      const s = touchSum(a);
      const rt = parseNum(x?.rata2BulanBerjalan ?? x?.rata2);
      const bt = parseNum(x?.sampahBotol);
      const akmVal = parseNum(x?.akumulasi ?? x?.totalPenjualan);
      if (akmVal > 0 && !(Number(s.akm) > 0)) s.akm = akmVal;
      if (rt > 0 && !(Number(s.rata2) > 0)) s.rata2 = rt;
      if (bt > 0 && !(Number(s.botol) > 0)) s.botol = bt;
      if (!(Number(s.hari) > 0)) s.hari = hariKerja;
    }

    const evalRows = Array.isArray(aObj.evaluasiData?.dataRows) ? aObj.evaluasiData.dataRows : [];
    for (const r of evalRows) {
      if (!Array.isArray(r)) continue;
      const a = resolveArea(r[0], r[1]);
      if (!a) continue;
      const s = touchSum(a);
      const rt = parseNum(r[13]);
      const bt = parseNum(r[26]);
      if (rt > 0 && !(Number(s.rata2) > 0)) s.rata2 = rt;
      if (bt > 0 && !(Number(s.botol) > 0)) s.botol = bt;
      if (!(Number(s.hari) > 0)) s.hari = hariKerja;
    }

    const evalPerYl = aObj.evaluasiData?.perYL || aObj.dashboardData?.perYL || aObj.perYL || {};
    if (evalPerYl && typeof evalPerYl === "object") {
      Object.entries(evalPerYl).forEach(([k, yVal]: [string, any]) => {
        const a = resolveArea(k, yVal?.nama);
        if (!a) return;
        const s = touchSum(a);
        const akmVal = parseNum(yVal?.akumulasi ?? yVal?.total);
        const rt = parseNum(yVal?.rata2 ?? yVal?.rataRata);
        const tgt = parseNum(yVal?.targetYL ?? yVal?.target);
        const bt = parseNum(yVal?.sampahBotol);
        if (akmVal > 0 && !(Number(s.akm) > 0)) s.akm = akmVal;
        if (rt > 0 && !(Number(s.rata2) > 0)) s.rata2 = rt;
        if (tgt > 0 && !(Number(s.syarat) > 0)) s.syarat = tgt;
        if (bt > 0 && !(Number(s.botol) > 0)) s.botol = bt;
        if (!(Number(s.hari) > 0)) s.hari = hariKerja;
      });
    }

    const targetYLMap = aObj.targetYLMap || aObj.targetYL || {};
    if (targetYLMap && typeof targetYLMap === "object") {
      Object.entries(targetYLMap).forEach(([k, tObj]: [string, any]) => {
        if (k.includes("_") && !k.endsWith(`_${ym}`)) return;
        const a = resolveArea(k.split("_")[0], k);
        if (!a) return;
        const tgt = parseNum(tObj?.target ?? tObj);
        if (tgt > 0) {
          const s = touchSum(a);
          if (!(Number(s.syarat) > 0)) s.syarat = tgt;
        }
      });
    }
  }

  // Lengkapi akm dari sum sales harian / rata2 * hari bila belum ada
  for (const a of Object.keys(sales)) {
    const tot = Object.values(sales[a]).reduce((acc, v) => acc + (Number(v) || 0), 0);
    if (tot > 0) {
      const s = touchSum(a);
      if (!(Number(s.akm) > 0)) s.akm = tot;
      if (!(Number(s.hari) > 0)) s.hari = hariKalender;
    }
  }
  for (const a of Object.keys(botol)) {
    const tot = Object.values(botol[a]).reduce((acc, v) => acc + (Number(v) || 0), 0);
    if (tot > 0) {
      const s = touchSum(a);
      if (!(Number(s.botol) > 0)) s.botol = tot;
    }
  }
  for (const s of Object.values(summary)) {
    if (!(Number(s.akm) > 0) && Number(s.rata2) > 0) {
      s.akm = Math.round(Number(s.rata2) * (Number(s.hari) || hariKalender));
    }
  }

  const ringkas = { v: 2, srcStamp: st.stamp, sales, pb, botol, summary };
  if (supabase && st.stamp !== "local") {
    try {
      await (supabase.from("app_store") as any).upsert({ key: cKey, data: ringkas, updated_at: new Date().toISOString() }, { onConflict: "key" });
    } catch (e: any) {
      console.warn("[konvensi] gagal menyimpan ringkasan arsip", ym, e?.message || e);
    }
  }
  kvArsipMem.set(ym, { stamp: st.stamp, data: ringkas });
  return ringkas;
}
// Hitungan harian BK: bulan berjalan selalu segar (konvensi sudah di-cache 60 dtk), bulan lampau di-cache 5 menit.
async function kvEvalBk(ym: string, nowYm: string): Promise<any> {
  const hit = kvEvalCache.get(ym);
  if (ym !== nowYm && hit && Date.now() - hit.at < 300_000) return hit.data;
  const data = await bkAdminHandle.computeDailyEvalAll(ym);
  kvEvalCache.set(ym, { at: Date.now(), data });
  return data;
}

async function kontesTarikData(db: any, cfg: any, qMulai?: any, qSelesai?: any): Promise<
  | {
      ok: true;
      mulai: string;
      selesai: string;
      hariBuka: Record<string, boolean>;
      syaratArsip: Record<string, number>;
      yl: Record<string, {
        nama: string;
        area: string;
        sales: Record<string, number>;
        pb: Record<string, number>;
        botol: Record<string, number>;
        pdm?: Record<string, { yo: number; om: number; os: number; yt: number }>;
        salesV?: Record<string, { yo: number; om: number; os: number; yt: number }>;
        plan?: Record<string, number>;
        arsipBulan: Record<string, { akm?: number; rata2?: number; hari?: number; botol?: number }>;
      }>;
    }
  | { ok: false; error: string }
> {
  const rules = Object.values(cfg.rules) as any[];
  const ok = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  const mulai = ok(qMulai) ? String(qMulai) : rules.map((r) => r.mulai).filter(ok).sort()[0];
  const selesai = ok(qSelesai) ? String(qSelesai) : rules.map((r) => r.selesai).filter(ok).sort().reverse()[0];
  if (!mulai || !selesai || mulai > selesai) return { ok: false, error: "Periode kontes tidak valid." };
  const tanggal = kontesRentang(mulai, selesai);
  if (!tanggal.length) return { ok: false, error: "Periode kontes tidak valid." };
  const bulan = Array.from(new Set(tanggal.map((t) => t.slice(0, 7))));

  const ylList: any[] = (Array.isArray(db.ylList) ? db.ylList : INITIAL_YL_LIST).filter((y: any) => {
    const st = String(y?.status || "").toLowerCase();
    return st !== "nonaktif" && st !== "resign";
  });
  const out: Record<string, {
    nama: string;
    area: string;
    sales: Record<string, number>;
    pb: Record<string, number>;
    botol: Record<string, number>;
    pdm: Record<string, { yo: number; om: number; os: number; yt: number }>;
    salesV: Record<string, { yo: number; om: number; os: number; yt: number }>;
    plan: Record<string, number>;
    arsipBulan: Record<string, { akm?: number; rata2?: number; hari?: number; botol?: number }>;
  }> = {};
  ylList.forEach((y: any) => {
    const a = normArea(y.area || areaPrefix(y.nama));
    if (!a) return;
    out[a] = { nama: y.nama, area: a, sales: {}, pb: {}, botol: {}, pdm: {}, salesV: {}, plan: {}, arsipBulan: {} };
  });

  const syaratArsip: Record<string, number> = {};
  // Tarik fallback syarat/target dari db.targetYL terlebih dahulu (per tahun aktif bila tersedia)
  const targetYear = mulai.slice(0, 4);
  if (db?.targetYL && typeof db.targetYL === "object") {
    Object.keys(db.targetYL)
      .sort()
      .forEach((k) => {
        const raw = db.targetYL[k];
        const tgt = Number(raw?.target ?? raw);
        if (!(tgt > 0)) return;
        const [kArea, kYm] = k.split("_");
        const a = normArea(kArea);
        if (!a || !out[a]) return;
        if (!kYm || kYm.startsWith(targetYear)) {
          syaratArsip[a] = tgt;
        }
      });
  }
  if (db?.targetYLByMonth && typeof db.targetYLByMonth === "object") {
    Object.keys(db.targetYLByMonth)
      .filter((ymKey) => ymKey.startsWith(targetYear))
      .sort()
      .forEach((ymKey) => {
        const mMap = db.targetYLByMonth[ymKey] || {};
        Object.keys(mMap).forEach((k) => {
          const a = normArea(k);
          const tgt = Number(mMap[k]?.target ?? mMap[k]);
          if (a && out[a] && tgt > 0) syaratArsip[a] = tgt;
        });
      });
  }

  const hariBuka: Record<string, boolean> = {};
  const tglAda = new Set(tanggal);
  const nowYm = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
  for (const ym of bulan) {
    if (ym > nowYm) continue; // bulan depan belum ada data: tidak perlu membaca apa pun
    // 1) Penjualan = Realisasi admin (BD & Realisasi) bulan tsb
    const realMonth = (db.breakdownRealisasi && db.breakdownRealisasi[ym]) || {};
    const bkBulan = ym >= BK_CUTOFF_MONTH && bkAdminHandle && typeof bkAdminHandle.computeDailyEvalAll === "function";
    const liveSalesKosong = Object.keys(realMonth).length === 0;
    const liveTxMonth = bkBulan ? [] : (db.transactions || []).filter((t: any) => String(t?.tanggal || "").startsWith(`${ym}-`));
    const liveTxAda = bkBulan ? true : liveTxMonth.length > 0;
    const liveBotolAda = bkBulan ? true : liveTxMonth.some((t: any) => Number(t?.apk_botol) > 0);
    const livePbAda = bkBulan ? true : liveTxMonth.some((t: any) => ((Number(t?.pb_p) || 0) + (Number(t?.pb_s) || 0)) > 0);

    Object.keys(realMonth).forEach((k) => {
      let a = normArea(k);
      if (!a) {
        const kClean = cleanYlName(k).toLowerCase();
        const found = ylList.find((y: any) => y.nama === k || (kClean && cleanYlName(String(y.nama || "")).toLowerCase() === kClean));
        if (found) a = normArea(found.area || areaPrefix(found.nama));
      }
      const days = realMonth[k]?.days || {};
      Object.keys(days).forEach((dn) => {
        const tgl = `${ym}-${String(Number(dn)).padStart(2, "0")}`;
        if (!tglAda.has(tgl)) return;
        const d = days[dn] || {};
        const v = (Number(d.yo) || 0) + (Number(d.om) || 0) + (Number(d.os) || 0) + (Number(d.yt) || 0);
        if (v > 0) hariBuka[tgl] = true;
        if (a && out[a]) {
          out[a].sales[tgl] = v;
          out[a].salesV[tgl] = { yo: Number(d.yo) || 0, om: Number(d.om) || 0, os: Number(d.os) || 0, yt: Number(d.yt) || 0 };
        }
      });
    });

    const planMonth = (db.breakdownPlan && db.breakdownPlan[ym]) || {};
    Object.keys(planMonth).forEach((k) => {
      let a = normArea(k);
      if (!a) {
        const kClean = cleanYlName(k).toLowerCase();
        const found = ylList.find((y: any) => y.nama === k || (kClean && cleanYlName(String(y.nama || "")).toLowerCase() === kClean));
        if (found) a = normArea(found.area || areaPrefix(found.nama));
      }
      const days = planMonth[k]?.days || {};
      Object.keys(days).forEach((dn) => {
        const tgl = `${ym}-${String(Number(dn)).padStart(2, "0")}`;
        if (!tglAda.has(tgl)) return;
        const d = days[dn] || {};
        const v = (Number(d.yo) || 0) + (Number(d.om) || 0) + (Number(d.os) || 0) + (Number(d.yt) || 0);
        if (a && out[a] && v > 0) out[a].plan[tgl] = v;
      });
    });

    const anyYlMissingSales = Object.values(out).some(
      (y) => !Object.entries(y.sales).some(([t, v]) => t.startsWith(`${ym}-`) && Number(v) > 0)
    );
    let arsip: Awaited<ReturnType<typeof kvArsipBulan>> = null;
    if (ym < nowYm || liveSalesKosong || !liveTxAda || anyYlMissingSales || !liveBotolAda || !livePbAda) {
      try { arsip = await kvArsipBulan(db, ym); } catch (e: any) { console.warn("[konvensi] arsip", ym, "gagal dibaca:", e?.message || e); }
    }

    if (arsip) {
      Object.keys(arsip.sales || {}).forEach((a) => {
        if (!out[a]) return;
        const alreadyHasLive = Object.entries(out[a].sales).some(([t, v]) => t.startsWith(`${ym}-`) && Number(v) > 0);
        if (alreadyHasLive && !liveSalesKosong) return;
        Object.keys(arsip!.sales[a]).forEach((dn) => {
          const tgl = `${ym}-${String(Number(dn)).padStart(2, "0")}`;
          if (!tglAda.has(tgl)) return;
          const v = Number(arsip!.sales[a][dn]) || 0;
          if (v > 0) hariBuka[tgl] = true;
          out[a].sales[tgl] = v;
        });
      });
      Object.entries(arsip.summary || {}).forEach(([a, sum]) => {
        if (!out[a] || !sum) return;
        if (Number(sum.syarat) > 0) syaratArsip[a] = Number(sum.syarat);
        const hasSalesMonth = Object.entries(out[a].sales).some(([t, v]) => t.startsWith(`${ym}-`) && Number(v) > 0);
        if (!hasSalesMonth && (Number(sum.akm) > 0 || Number(sum.rata2) > 0 || Number(sum.botol) > 0)) {
          out[a].arsipBulan[ym] = {
            ...(Number(sum.akm) > 0 ? { akm: Number(sum.akm) } : {}),
            ...(Number(sum.rata2) > 0 ? { rata2: Number(sum.rata2) } : {}),
            ...(Number(sum.hari) > 0 ? { hari: Number(sum.hari) } : {}),
            ...(Number(sum.botol) > 0 ? { botol: Number(sum.botol) } : {}),
          };
        }
      });
    }

    // 2) PB & sampah botol
    if (bkBulan) {
      const all = await kvEvalBk(ym, nowYm);
      Object.keys(all || {}).forEach((a) => {
        if (!out[a]) return;
        Object.entries(all[a].days || {}).forEach(([tgl, e]: [string, any]) => {
          if (!tglAda.has(tgl)) return;
          const pb = (Number(e.pbPagi) || 0) + (Number(e.pbSore) || 0);
          if (pb) out[a].pb[tgl] = pb;
          if (Number(e.sampah)) out[a].botol[tgl] = Number(e.sampah);
        });
      });
    } else {
      liveTxMonth.forEach((t: any) => {
        const tgl = String(t?.tanggal || "");
        if (!tglAda.has(tgl) || tgl.slice(0, 7) !== ym) return;
        const nClean = cleanYlName(String(t?.nama || "")).toLowerCase();
        const y = ylList.find((yy: any) => yy.nama === t.nama || (nClean && cleanYlName(String(yy?.nama || "")).toLowerCase() === nClean));
        const a = normArea(t?.area) || (y ? normArea(y.area || areaPrefix(y.nama)) : areaFromName(t.nama));
        if (!out[a]) return;
        const pb = (Number(t.pb_p) || 0) + (Number(t.pb_s) || 0);
        if (pb) out[a].pb[tgl] = pb;
        if (Number(t.apk_botol)) out[a].botol[tgl] = Number(t.apk_botol);
      });
      if (arsip) {
        if (!livePbAda) {
          Object.keys(arsip.pb || {}).forEach((a) => {
            if (!out[a]) return;
            Object.entries(arsip!.pb[a]).forEach(([tgl, v]) => {
              if (tglAda.has(tgl) && !(Number(out[a].pb[tgl]) > 0)) out[a].pb[tgl] = Number(v) || 0;
            });
          });
        }
        if (!liveBotolAda) {
          Object.keys(arsip.botol || {}).forEach((a) => {
            if (!out[a]) return;
            Object.entries(arsip!.botol[a]).forEach(([tgl, v]) => {
              if (tglAda.has(tgl) && !(Number(out[a].botol[tgl]) > 0)) out[a].botol[tgl] = Number(v) || 0;
            });
          });
          Object.entries(arsip.summary || {}).forEach(([a, sum]) => {
            if (!out[a] || !sum || !(Number(sum.botol) > 0)) return;
            const hasBotolMonth = Object.entries(out[a].botol).some(([t, v]) => t.startsWith(`${ym}-`) && Number(v) > 0);
            if (!hasBotolMonth) {
              out[a].arsipBulan[ym] = { ...(out[a].arsipBulan[ym] || {}), botol: Number(sum.botol) };
            }
          });
        }
      }
    }
  }
  // PDM harian (LHPP) per area: dipakai syarat "PDM 4 varian".
  tanggal.forEach((tgl) => {
    const dayPdm = db.lhppPdm?.[tgl];
    if (!dayPdm || typeof dayPdm !== "object") return;
    Object.keys(out).forEach((a) => {
      const p = dayPdm[a]?.pdmHariIni;
      if (!p) return;
      out[a].pdm[tgl] = { yo: Number(p.yo) || 0, om: Number(p.om) || 0, os: Number(p.os) || 0, yt: Number(p.yt) || 0 };
    });
  });
  return { ok: true, mulai, selesai, hariBuka, syaratArsip, yl: out };
}

app.get("/api/getKontesData", async (req, res) => {
  try {
    const db = loadData();
    const cfg = kontesNormalisasi(db.kontesKonfig);
    const r = await kontesTarikData(db, cfg, req.query.mulai, req.query.selesai);
    if (!r.ok) return res.status(400).json(r);
    res.json(r);
  } catch (err: any) {
    console.warn("[kontes] gagal menarik data:", err?.message || err);
    res.status(500).json({ ok: false, error: "Gagal menarik data kontes." });
  }
});

// ---------------------------------------------------------------------------
// KONVENSI tahunan YL: syarat disimpan di db.konvensiKonfig (bisa diatur admin, berubah tiap tahun).
// Penjualan harian dan botol memakai sumber yang sama dengan Kontes (BD & Realisasi + BK), ditarik setahun penuh.
// Perhitungan lulus/gugur dilakukan di src/lib/konvensi.ts (fungsi murni).
// ---------------------------------------------------------------------------
let konvensiCache: { key: string; at: number; data: any } = { key: "", at: 0, data: null };
// Konfigurasi umum (motivasi, kontes, konvensi, seragam) berubah: buang cache lalu kabari semua HP YL supaya langsung menarik data baru.
function bkKonfigBerubah(kind: string) {
  try {
    konvensiCache = { key: "", at: 0, data: null };
    kontesBkCache = { key: "", at: 0, data: null };
    bkNotifyYlAll(kind);
  } catch { /* sinyal gagal tidak boleh mengganggu penyimpanan */ }
}
// Tarikan data setahun (dipakai admin dan BK). Di-cache 60 detik supaya banyak YL yang sinkron bersamaan tidak membaca ulang semua data.
async function konvensiTarikCache(db: any, kcfg: any, tahun: number, segar = false): Promise<any> {
  const key = String(tahun);
  if (!konvensiCache.data || konvensiCache.key !== key || Date.now() - konvensiCache.at > 60_000 || segar) {
    const r = await kontesTarikData(db, kcfg, `${tahun}-01-01`, `${tahun}-12-31`);
    if (!r.ok) return r;
    konvensiCache = { key, at: Date.now(), data: r };
  }
  return konvensiCache.data;
}
// Hitung per bulan (1..12) apakah ada data sampah botol di tim agar bulan tanpa arsip botol bisa dikecualikan otomatis.
function hitungBulanAdaBotol(ylMap: Record<string, any>, tahun: number): Record<number, boolean> {
  const res: Record<number, boolean> = {};
  const prefix = `${tahun}-`;
  Object.values(ylMap || {}).forEach((y: any) => {
    Object.entries(y?.botol || {}).forEach(([tgl, v]) => {
      if (tgl.startsWith(prefix) && Number(v) > 0) {
        const m = Number(tgl.slice(5, 7));
        if (m >= 1 && m <= 12) res[m] = true;
      }
    });
    Object.entries(y?.arsipBulan || {}).forEach(([ym, ab]: [string, any]) => {
      if (ym.startsWith(prefix) && Number(ab?.botol) > 0) {
        const m = Number(ym.slice(5, 7));
        if (m >= 1 && m <= 12) res[m] = true;
      }
    });
  });
  return res;
}

// Data Konvensi untuk BK satu YL. Saklar OFF atau YL tidak dipilih admin -> {on:false} (BK menyembunyikan menu Konvensi).
// Hitungan lulus/gugur dilakukan di BK dengan mesin yang sama (src/lib/konvensi.ts), jadi yang dikirim hanya data mentah milik YL ini.
async function konvensiUntukBk(db: any, area: string): Promise<any | null> {
  try {
    const cfg = konvensiNormalisasi(db.konvensiKonfig);
    if (!konvensiTampilUntuk(cfg, area)) return { on: false };
    const kcfg = kontesNormalisasi(db.kontesKonfig);
    const r = await konvensiTarikCache(db, kcfg, cfg.tahun);
    if (!r.ok) return null;
    const y = r.yl[area] || { sales: {}, botol: {}, arsipBulan: {}, nama: "" };
    const tkuJadwal = await kontesTkuDariJadwal();
    const tku = ((area && tkuJadwal[area]) || kcfg.yl?.[area]?.tku || "center") as "center" | "ganjil" | "genap";
    const syarat = cfg.yl?.[area]?.syarat ?? null;
    return {
      on: true,
      config: cfg,
      tahun: cfg.tahun,
      hariIni: new Date(Date.now() + WIB_MS).toISOString().slice(0, 10),
      tku,
      nama: y.nama || "",
      syarat,
      hari: kcfg.rules[tku].hari,
      hariBuka: r.hariBuka || {},
      sales: y.sales || {},
      botol: y.botol || {},
      arsipBulan: y.arsipBulan || {},
      bulanAdaBotol: hitungBulanAdaBotol(r.yl, cfg.tahun),
    };
  } catch (e: any) {
    console.warn("[konvensi] data BK gagal:", e?.message || e);
    return null;
  }
}
app.get("/api/getKonvensi", async (req, res) => {
  try {
    const segar = req.query.segar === "1";
    if (segar) {
      kvArsipInvalidate();
      kvEvalCache.clear();
      kontesTkuCache = { at: 0, data: {} };
      konvensiCache = { key: "", at: 0, data: null };
    }
    const db = loadData();
    const cfg = konvensiNormalisasi(db.konvensiKonfig);
    const q = Number(req.query.tahun);
    const tahun = Number.isFinite(q) && q >= 2000 && q <= 2100 ? Math.round(q) : cfg.tahun;
    const kcfg = kontesNormalisasi(db.kontesKonfig);
    const r = await konvensiTarikCache(db, kcfg, tahun, segar);
    if (!r.ok) return res.status(400).json(r);
    const yl: Record<string, any> = {};
    Object.keys(r.yl).forEach((a) => {
      yl[a] = {
        nama: r.yl[a].nama,
        area: a,
        sales: r.yl[a].sales,
        botol: r.yl[a].botol,
        arsipBulan: r.yl[a].arsipBulan || {},
      };
    });
    const tkuManual: Record<string, string> = {};
    Object.keys(kcfg.yl || {}).forEach((a) => { if (kcfg.yl[a]?.tku) tkuManual[a] = kcfg.yl[a].tku; });
    res.json({
      ok: true, config: cfg, tahun,
      hariIni: new Date(Date.now() + WIB_MS).toISOString().slice(0, 10),
      tkuJadwal: await kontesTkuDariJadwal(), tkuManual,
      hari: { center: kcfg.rules.center.hari, ganjil: kcfg.rules.ganjil.hari, genap: kcfg.rules.genap.hari },
      hariBuka: r.hariBuka,
      bulanAdaBotol: hitungBulanAdaBotol(r.yl, tahun),
      syaratArsip: r.syaratArsip || {},
      yl,
    });
  } catch (err: any) {
    console.warn("[konvensi] gagal menarik data:", err?.message || err);
    res.status(500).json({ ok: false, error: "Gagal menarik data konvensi." });
  }
});

app.post("/api/saveKonvensiConfig", async (req, res) => {
  const { config } = req.body || {};
  if (!config || typeof config !== "object" || Array.isArray(config)) return res.status(400).json({ ok: false, error: "Pengaturan konvensi tidak valid." });
  const db = loadData();
  db.konvensiKonfig = konvensiNormalisasi(config);
  await saveData(db);
  bkKonfigBerubah("konvensi");
  res.json({ ok: true, config: db.konvensiKonfig });
});

// Kelompok TKU tiap YL (Center / Dropping Ganjil / Dropping Genap) diambil dari Jadwal Kunjungan
// yang sudah diatur admin di menu Target & Kompensasi (bk_jadwal.cfg.mode). Pola "manual" atau belum diatur
// tidak dihitung di sini, jadi kelompoknya memakai isian manual di Pengaturan Kontes. Di-cache 60 detik.
let kontesTkuCache: { at: number; data: Record<string, "center" | "ganjil" | "genap"> } = { at: 0, data: {} };
async function kontesTkuDariJadwal(): Promise<Record<string, "center" | "ganjil" | "genap">> {
  if (Date.now() - kontesTkuCache.at < 60_000) return kontesTkuCache.data;
  const out: Record<string, "center" | "ganjil" | "genap"> = {};
  const repo: any = bkAdminHandle?.repo;
  if (repo && typeof repo.listYl === "function" && typeof repo.getJadwal === "function") {
    try {
      const yls: any[] = (await repo.listYl({ aktif: true })) || [];
      await Promise.all(yls.map(async (y: any) => {
        const a = normArea(y?.area || y?.yl_id);
        if (!a) return;
        const j = await repo.getJadwal(y.yl_id);
        const m = j?.cfg?.mode;
        if (m === "center" || m === "ganjil" || m === "genap") out[a] = m;
      }));
    } catch (e: any) {
      console.warn("[kontes] gagal membaca jadwal kunjungan:", e?.message || e);
    }
  }
  kontesTkuCache = { at: Date.now(), data: out };
  return out;
}

// Data kontes satu YL berdasarkan kode area (dipakai BK yang dibuka admin dari Joss, mode "Kembali ke Admin").
app.get("/api/getKontesYl", async (req, res) => {
  try {
    const area = String(req.query.area || "").trim();
    if (!normArea(area)) return res.status(400).json({ ok: false, error: "Kode area tidak valid." });
    res.json({ ok: true, kontes: await getKontesForBk({ area }) });
  } catch (err: any) {
    console.warn("[kontes] getKontesYl gagal:", err?.message || err);
    res.status(500).json({ ok: false, error: "Gagal memuat data kontes YL." });
  }
});

// Data kontes untuk apk BK (dikirim lewat /api/bk/pull & /api/bk/bootstrap). Hanya milik YL yang meminta.
// Tarikan data tim di-cache 60 detik supaya banyak YL yang sinkron bersamaan tidak membaca ulang seluruh data BK.
let kontesBkCache: { key: string; at: number; data: any } = { key: "", at: 0, data: null };
async function getKontesForBk(ylRow: any): Promise<any | null> {
  const db = loadData();
  const cfg = kontesNormalisasi(db.kontesKonfig);
  const area = normArea(resolveYlAreaFromJossDb(db, ylRow));
  // Konvensi ikut di paket yang sama dengan Kontes (satu versi, satu sinkron). Tidak mengubah isi Kontes.
  const konv = await konvensiUntukBk(db, area);
  const withV = (p: any) => {
    const q = { ...p, konvensi: konv };
    const h = crypto.createHash("sha1").update(JSON.stringify(q)).digest("hex").slice(0, 6);
    return { v: parseInt(h, 16) || 1, ...q };
  };
  if (!cfg.enabled) return withV({ on: false });
  const s0 = area ? cfg.yl[area] : undefined;
  if (!s0) return withV({ on: true, judul: cfg.judul, belumDiatur: true });
  // Kelompok TKU ikut Jadwal Kunjungan (menu Target) bila ada; kalau tidak, pakai isian manual.
  const tkuJadwal = await kontesTkuDariJadwal();
  const s = { ...s0, tku: (area && tkuJadwal[area]) || s0.tku };
  const key = JSON.stringify(Object.values(cfg.rules).map((r: any) => [r.mulai, r.selesai]));
  if (!kontesBkCache.data || kontesBkCache.key !== key || Date.now() - kontesBkCache.at > 60_000) {
    const r = await kontesTarikData(db, cfg);
    if (!r.ok) return null;
    kontesBkCache = { key, at: Date.now(), data: r };
  }
  const all = kontesBkCache.data;
  const mine = all.yl[area] || { sales: {}, pb: {}, botol: {} };
  const rule = cfg.rules[s.tku];
  const hariBuka: Record<string, boolean> = {};
  Object.keys(all.hariBuka || {}).forEach((t) => { if (t >= rule.mulai && t <= rule.selesai) hariBuka[t] = true; });
  // Koreksi realisasi dari admin menimpa angka otomatis (sama seperti tabel Realisasi di admin).
  const totalKor = (v: any): number => (typeof v === "number" ? v : (Number(v?.yo) || 0) + (Number(v?.om) || 0) + (Number(v?.os) || 0) + (Number(v?.yt) || 0));
  const koreksi: Record<string, number> = {};
  Object.entries(cfg.koreksi?.[area] || {}).forEach(([t, v]) => { koreksi[t] = totalKor(v); });
  Object.keys(koreksi).forEach((t) => { if (t >= rule.mulai && t <= rule.selesai) hariBuka[t] = true; });
  const salesV: Record<string, any> = { ...(mine.salesV || {}) };
  Object.entries(cfg.koreksi?.[area] || {}).forEach(([t, v]: [string, any]) => {
    if (v && typeof v === "object") salesV[t] = { yo: Number(v.yo) || 0, om: Number(v.om) || 0, os: Number(v.os) || 0, yt: Number(v.yt) || 0 };
  });
  const breakdown = cfg.breakdown?.[area] && Object.keys(cfg.breakdown[area]).length > 0 ? cfg.breakdown[area] : (mine.plan || {});
  return withV({
    on: true,
    judul: cfg.judul,
    nama: mine.nama || "",
    setting: s,
    rule,
    breakdown,
    data: { sales: { ...(mine.sales || {}), ...koreksi }, pb: { ...(mine.pb || {}), ...(cfg.koreksiPb?.[area] || {}) }, botol: { ...(mine.botol || {}), ...(cfg.koreksiBotol?.[area] || {}) }, pdm: mine.pdm || {}, salesV },
    hariBuka,
  });
}

// 5. General Data Loading & Transactions
app.get("/api/getAll", async (req, res) => {
  const db = loadData();
  res.json({ transactions: db.transactions });
});

app.get("/api/getMine", async (req, res) => {
  const { nama, month: monthQuery } = req.query;
  const db = loadData();
  // Kode area dibandingkan lewat 2 angka terakhir (1 / 01 / 201 dianggap sama)
  let area: string | null = areaPrefix(String(nama || "")) || null;
  const cleanName = cleanYlName(String(nama || ""));
  if (!area && cleanName && Array.isArray(db.ylList)) {
    // Nama tanpa awalan kode area (mis. "Gusrina") -> cari area dari daftar YL
    const found = db.ylList.find((y: any) => y.nama === nama || cleanYlName(String(y.nama || "")) === cleanName);
    if (found && found.area) area = String(found.area);
  }
  let myTxs = (db.transactions || []).filter((t: any) => 
    t.nama === nama || 
    (area && t.nama && (String(t.nama).startsWith(area) || sameArea(areaFromName(t.nama), area))) ||
    (area && t.area && (t.area === area || sameArea(t.area, area) || String(nama).startsWith(t.area) || t.area === nama)) ||
    (cleanName && cleanYlName(t.nama || "") === cleanName)
  );
  myTxs = deduplicateTransactions(myTxs);

  if (monthQuery && typeof monthQuery === "string") {
    myTxs = myTxs.filter((t: any) => t.tanggal && t.tanggal.startsWith(monthQuery));
  }

  // Return targets for YL
  const targetYLList = Object.keys(db.targetYL || {})
    .filter(k => !!area && sameArea(k.split("_")[0], area))
    .map(k => ({
      nama: nama,
      bulan: k.split("_").slice(1).join("_"),
      target: db.targetYL[k].target,
      bln_lalu: db.targetYL[k].bln_lalu,
      thn_lalu: db.targetYL[k].thn_lalu,
      e6: db.targetYL[k].e6
    }));

  const myBreakdown = myTxs.map((t: any) => ({
    tanggal: t.tanggal,
    breakdown: { yo: t.plan_yo || 0, om: t.plan_om || 0, os: t.plan_os || 0, yt: t.plan_yt || 0 },
    realisasi: { yo: t.tot_yo || 0, om: t.tot_om || 0, os: t.tot_os || 0, yt: t.tot_yt || 0 }
  }));

  const month = (req.query.month as string) || new Date().toISOString().substring(0, 7);
  const currentMonthPlan = db.breakdownPlan && db.breakdownPlan[month] && area ? pickByArea(db.breakdownPlan[month], area) || null : null;
  const currentMonthAdminRealisasi = db.breakdownRealisasi && db.breakdownRealisasi[month] && area ? pickByArea(db.breakdownRealisasi[month], area) || null : null;

  res.json({
    transactions: myTxs,
    targetYL: targetYLList,
    breakdownRealisasi: myBreakdown,
    breakdownPlan: currentMonthPlan,
    adminBreakdownRealisasi: currentMonthAdminRealisasi
  });
});

function findAreaBucketKey(bucket: any, areaKey: string): string | null {
  if (!bucket || typeof bucket !== "object" || !areaKey) return null;
  if (Object.prototype.hasOwnProperty.call(bucket, areaKey)) return areaKey;
  for (const k of Object.keys(bucket)) {
    if (sameArea(k, areaKey)) return k;
  }
  return null;
}

async function resolveJadwalByAreaForDb(db: any): Promise<(areaKey: string, cleanName?: string) => Promise<any>> {
  const repo: any = bkAdminHandle?.repo;
  const cache = new Map<string, any>();
  let ylRows: any[] | null = null;
  let anyJadwal: any = undefined;

  return async (areaKey: string, cleanName = "") => {
    const cacheKey = `${normArea(areaKey)}|${cleanName.toLowerCase()}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    let resolved: any = null;
    if (repo) {
      try {
        if (!ylRows && typeof repo.listYl === "function") {
          ylRows = (await repo.listYl({})) || [];
        }
        const hitYl = (ylRows || []).find((y: any) =>
          (areaKey && (sameArea(y.area, areaKey) || sameArea(y.yl_id, areaKey))) ||
          (cleanName && cleanYlName(y.nama || "").toLowerCase() === cleanName.toLowerCase())
        );
        if (hitYl && typeof repo.getJadwal === "function") {
          const jRow = await repo.getJadwal(hitYl.yl_id);
          if (jRow?.cfg) resolved = { cfg: jRow.cfg, skip: jRow.skip || {}, add: jRow.add || {} };
        }
        if (!resolved && typeof repo.getAnyJadwal === "function") {
          if (anyJadwal === undefined) anyJadwal = await repo.getAnyJadwal();
          if (anyJadwal?.cfg) resolved = { cfg: anyJadwal.cfg, skip: anyJadwal.skip || {}, add: anyJadwal.add || {} };
        }
        if (!resolved && hitYl && typeof repo.getYlState === "function") {
          const st = await repo.getYlState(hitYl.yl_id);
          if (st?.data) resolved = jadwalFromState(st.data);
        }
      } catch { /* abaikan, pakai default */ }
    }
    if (!resolved) resolved = { cfg: { ...DEFAULT_JADWAL_CFG }, skip: {}, add: {} };
    cache.set(cacheKey, resolved);
    return resolved;
  };
}

function collectManualFuturePlanDates(db: any, areaKey: string, afterDateKey: string): string[] {
  const out: string[] = [];
  const planRoot = db?.breakdownPlan;
  if (!planRoot || typeof planRoot !== "object") return out;
  const minMonth = afterDateKey.slice(0, 7);
  for (const mKey of Object.keys(planRoot).sort()) {
    if (!/^\d{4}-\d{2}$/.test(mKey) || mKey < minMonth) continue;
    const areaData = pickByArea(planRoot[mKey], areaKey);
    if (!areaData?.days || typeof areaData.days !== "object") continue;
    for (const dStr of Object.keys(areaData.days)) {
      const dNum = parseInt(dStr, 10);
      if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31) continue;
      const iso = `${mKey}-${String(dNum).padStart(2, "0")}`;
      if (iso > afterDateKey) out.push(iso);
    }
  }
  return out;
}

function applyPdmHariIniToNextVisitBreakdown(
  db: any,
  opts: {
    dateKey: string;
    areaKey: string;
    cleanName?: string;
    pdmHariIni: { yo?: number; om?: number; os?: number; yt?: number };
    jadwal: any;
    stampNow?: number;
    forceOverwrite?: boolean;
    onlyTargetMonth?: string | null;
  }
): { updated: boolean; nextDateKey?: string; nextMonth?: string; reason?: string } {
  const { dateKey, areaKey, cleanName = "", pdmHariIni, jadwal, stampNow = 0, forceOverwrite = true, onlyTargetMonth = null } = opts;
  if (!areaKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !pdmHariIni) return { updated: false, reason: "data PDM tidak lengkap" };

  const nv = {
    yo: Math.max(0, Math.round(Number(pdmHariIni.yo) || 0)),
    om: Math.max(0, Math.round(Number(pdmHariIni.om) || 0)),
    os: Math.max(0, Math.round(Number(pdmHariIni.os) || 0)),
    yt: Math.max(0, Math.round(Number(pdmHariIni.yt) || 0)),
  };
  if (nv.yo + nv.om + nv.os + nv.yt <= 0) return { updated: false, reason: "PDM Hari Ini = 0" };

  const extraDates = jadwal?.cfg?.mode === "manual" ? collectManualFuturePlanDates(db, areaKey, dateKey) : null;
  const nextDateKey = nextScheduledVisitDate(dateKey, jadwal, extraDates);
  if (!nextDateKey) return { updated: false, reason: "tanggal kunjungan berikutnya tidak ditemukan di jadwal" };

  const nextMonth = nextDateKey.slice(0, 7);
  if (onlyTargetMonth && nextMonth !== onlyTargetMonth) return { updated: false, nextDateKey, nextMonth, reason: "kunjungan berikutnya di bulan lain" };
  const nextDayStr = String(Number(nextDateKey.slice(8, 10)));

  // Prioritas Realisasi > PDM > Breakdown: jangan menimpa tanggal yang sudah punya realisasi
  const realAreaNext = pickByArea(db.breakdownRealisasi?.[nextMonth], areaKey);
  const realDayNext = realAreaNext?.days?.[nextDayStr] || realAreaNext?.days?.[nextDateKey.slice(8, 10)];
  const realSum = realDayNext
    ? (Number(realDayNext.yo) || 0) + (Number(realDayNext.om) || 0) + (Number(realDayNext.os) || 0) + (Number(realDayNext.yt) || 0)
    : 0;
  // Realisasi hanya "mengunci" bila hari tujuan benar-benar sudah ditutup: LHPP-nya sudah disimpan untuk YL ini,
  // atau tanggalnya sudah lewat. Angka realisasi di tanggal yang belum dikunjungi (data tes/salinan) TIDAK boleh
  // menghalangi PDM menggantikan Breakdown kunjungan berikutnya.
  if (realSum > 0) {
    const lhppNextRows = db.lhppPdm?.[nextDateKey];
    const lhppNextEntry = lhppNextRows ? pickByArea(lhppNextRows, areaKey) : undefined;
    const lhppClosed = !!lhppNextEntry && (
      (Number((lhppNextEntry as any).pdmHariIni?.yo) || 0) + (Number((lhppNextEntry as any).pdmHariIni?.om) || 0) +
      (Number((lhppNextEntry as any).pdmHariIni?.os) || 0) + (Number((lhppNextEntry as any).pdmHariIni?.yt) || 0) > 0
    );
    const todayWib = new Date((Number(stampNow) || Date.now()) + 7 * 3600 * 1000).toISOString().slice(0, 10);
    if (lhppClosed || nextDateKey < todayWib) {
      return { updated: false, nextDateKey, nextMonth, reason: "tanggal tujuan sudah ditutup (LHPP tersimpan / tanggal lewat) dan punya realisasi" };
    }
  }

  // Jangan timpa jika tanggal kunjungan berikutnya sudah punya LHPP PDM resmi dengan PDM Sebelum
  const nextLhppMap = db.lhppPdm?.[nextDateKey];
  if (nextLhppMap && typeof nextLhppMap === "object") {
    const nextEntry = pickByArea(nextLhppMap, areaKey) || (cleanName ? nextLhppMap[cleanName] : null);
    if (nextEntry?.pdmSebelum) {
      const preSum =
        (Number(nextEntry.pdmSebelum.yo) || 0) +
        (Number(nextEntry.pdmSebelum.om) || 0) +
        (Number(nextEntry.pdmSebelum.os) || 0) +
        (Number(nextEntry.pdmSebelum.yt) || 0);
      if (preSum > 0) return { updated: false, nextDateKey, nextMonth, reason: "tanggal tujuan sudah punya LHPP PDM Sebelum" };
    }
  }

  if (!db.breakdownPlan) db.breakdownPlan = {};
  if (!db.breakdownPlan[nextMonth]) db.breakdownPlan[nextMonth] = {};
  const targetAreaKey =
    findAreaBucketKey(db.breakdownPlan[nextMonth], areaKey) ||
    findAreaBucketKey(db.breakdownPlanAtArea?.[nextMonth], areaKey) ||
    areaKey;

  if (!forceOverwrite) {
    const aAt = Number(db.breakdownPlanAtArea?.[nextMonth]?.[targetAreaKey]?.[nextDayStr] ?? db.breakdownPlanAt?.[nextMonth]?.[nextDayStr]) || 0;
    const pAt = Number(stampNow) || 0;
    if (pAt > 0 && aAt > pAt) return { updated: false, nextDateKey, nextMonth, reason: "breakdown tanggal tujuan diedit admin SETELAH PDM disimpan" };
    if (pAt === 0 && aAt > 0) {
      const existingPlanDay = db.breakdownPlan?.[nextMonth]?.[targetAreaKey]?.days?.[nextDayStr];
      const existingSum = existingPlanDay
        ? (Number(existingPlanDay.yo) || 0) + (Number(existingPlanDay.om) || 0) + (Number(existingPlanDay.os) || 0) + (Number(existingPlanDay.yt) || 0)
        : 0;
      if (existingSum > 0) return { updated: false, nextDateKey, nextMonth, reason: "breakdown tanggal tujuan sudah terisi manual" };
    }
  }

  if (!db.breakdownPlan[nextMonth][targetAreaKey]) {
    const refArea = pickByArea(db.breakdownPlan?.[dateKey.slice(0, 7)], areaKey) || pickByArea(db.breakdownRealisasi?.[nextMonth], areaKey);
    db.breakdownPlan[nextMonth][targetAreaKey] = { pembagiTanggal: Number(refArea?.pembagiTanggal) || 25, days: {} };
  }
  if (!db.breakdownPlan[nextMonth][targetAreaKey].days) {
    db.breakdownPlan[nextMonth][targetAreaKey].days = {};
  }

  const cur = db.breakdownPlan[nextMonth][targetAreaKey].days[nextDayStr] || {};
  const changed =
    (Number(cur.yo) || 0) !== nv.yo ||
    (Number(cur.om) || 0) !== nv.om ||
    (Number(cur.os) || 0) !== nv.os ||
    (Number(cur.yt) || 0) !== nv.yt;

  if (changed) {
    db.breakdownPlan[nextMonth][targetAreaKey].days[nextDayStr] = nv;
  }

  const writeAt = Number(stampNow) || Date.now();
  if (!db.breakdownPlanAt) db.breakdownPlanAt = {};
  if (!db.breakdownPlanAt[nextMonth]) db.breakdownPlanAt[nextMonth] = {};
  if (!db.breakdownPlanAtArea) db.breakdownPlanAtArea = {};
  if (!db.breakdownPlanAtArea[nextMonth]) db.breakdownPlanAtArea[nextMonth] = {};
  if (!db.breakdownPlanAtArea[nextMonth][targetAreaKey] || typeof db.breakdownPlanAtArea[nextMonth][targetAreaKey] !== "object") {
    db.breakdownPlanAtArea[nextMonth][targetAreaKey] = { ...db.breakdownPlanAt[nextMonth] };
  }
  if (changed || forceOverwrite) {
    db.breakdownPlanAt[nextMonth][nextDayStr] = writeAt;
    db.breakdownPlanAtArea[nextMonth][targetAreaKey][nextDayStr] = writeAt;
  }

  return { updated: changed, nextDateKey, nextMonth, reason: changed ? "dipakai" : "isi sudah sama" };
}

// GET /api/getBreakdownPlan
app.get("/api/getBreakdownPlan", async (req, res) => {
  const month = (req.query.month as string) || new Date().toISOString().substring(0, 7);
  const db = loadData();
  let planData = (db.breakdownPlan && db.breakdownPlan[month]) ? db.breakdownPlan[month] : {};
  const realisasiData = (db.breakdownRealisasi && db.breakdownRealisasi[month]) ? db.breakdownRealisasi[month] : {};
  let hasChanges = false;
  const pdmDebug: Array<{ dari: string; yl: string; area: string; ke: string; hasil: string }> = [];

  if (Object.keys(planData).length === 0 && Object.keys(realisasiData).length > 0) {
    planData = JSON.parse(JSON.stringify(realisasiData));
    if (!db.breakdownPlan) db.breakdownPlan = {};
    db.breakdownPlan[month] = planData;
    hasChanges = true;
  } else if (Object.keys(planData).length > 0 && Object.keys(realisasiData).length > 0) {
    // Otomatis masukkan data tanggal yang sudah terealisasi ke dalam Breakdown Plan
    const realizedDays: number[] = [];
    for (let d = 1; d <= 31; d++) {
      let teamTotal = 0;
      Object.values(realisasiData).forEach((ylReal: any) => {
        const dObj = ylReal?.days?.[String(d)] || ylReal?.days?.[d];
        if (dObj) {
          teamTotal += (Number(dObj.yo) || 0) + (Number(dObj.om) || 0) + (Number(dObj.os) || 0) + (Number(dObj.yt) || 0);
        }
      });
      if (teamTotal > 0) realizedDays.push(d);
    }

    if (realizedDays.length > 0) {
      Object.keys(realisasiData).forEach(area => {
        if (!planData[area]) {
          planData[area] = { pembagiTanggal: realisasiData[area]?.pembagiTanggal || 25, days: {} };
          hasChanges = true;
        }
        if (!planData[area].days) planData[area].days = {};

        realizedDays.forEach(d => {
          const dStr = String(d);
          const rObj = realisasiData[area]?.days?.[dStr] || realisasiData[area]?.days?.[d];
          if (rObj) {
            const pObj = planData[area].days[dStr] || { yo: 0, om: 0, os: 0, yt: 0 };
            const rYo = Number(rObj.yo) || 0;
            const rOm = Number(rObj.om) || 0;
            const rOs = Number(rObj.os) || 0;
            const rYt = Number(rObj.yt) || 0;

            if (pObj.yo !== rYo || pObj.om !== rOm || pObj.os !== rOs || pObj.yt !== rYt) {
              planData[area].days[dStr] = { yo: rYo, om: rOm, os: rOs, yt: rYt };
              hasChanges = true;
            }
          }
        });
      });
    }
  }

  // Pastikan PDM Hari Ini dari LHPP (termasuk akhir bulan sebelumnya) mengisi Breakdown kunjungan berikutnya di bulan ini
  if (db.lhppPdm && typeof db.lhppPdm === "object" && /^\d{4}-\d{2}$/.test(month)) {
    const [my, mm] = month.split("-").map(Number);
    const prevMonth = new Date(Date.UTC(my, mm - 2, 1)).toISOString().slice(0, 7);
    const resolveJadwal = await resolveJadwalByAreaForDb(db);
    const ylList = Array.isArray(db.ylList) && db.ylList.length > 0 ? db.ylList : INITIAL_YL_LIST;
    for (const dateKey of Object.keys(db.lhppPdm).sort()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      const dkMonth = dateKey.slice(0, 7);
      if (dkMonth !== month && dkMonth !== prevMonth) continue;
      const dayMap = db.lhppPdm[dateKey];
      if (!dayMap || typeof dayMap !== "object") continue;
      const seenEntries = new Set<any>();
      for (const k of Object.keys(dayMap)) {
        const entry = dayMap[k];
        if (!entry || typeof entry !== "object" || seenEntries.has(entry)) continue;
        seenEntries.add(entry);
        const matchYl = ylList.find((y: any) => sameArea(y.area, k) || cleanYlName(y.nama || "").toLowerCase() === cleanYlName(k).toLowerCase());
        const areaKey = matchYl?.area || (/^\d{1,3}$/.test(k) ? k : "");
        if (!areaKey) continue;
        const cleanName = cleanYlName(matchYl?.nama || k);
        const jadwal = await resolveJadwal(areaKey, cleanName);
        // PDM lama yang disimpan sebelum ada cap waktu (pdmUpdatedAt kosong): waktunya tidak diketahui, sehingga
        // dulu SELALU dianggap "sudah terisi manual" dan tidak pernah masuk Breakdown. Terapkan sekali sekarang
        // lalu beri cap waktu; edit admin sesudahnya tetap menang (aturan edit-terbaru-menang).
        const legacyPdm = !Number(entry.pdmUpdatedAt);
        const legacyStamp = Date.now();
        const applied = applyPdmHariIniToNextVisitBreakdown(db, {
          dateKey,
          areaKey,
          cleanName,
          pdmHariIni: entry.pdmHariIni,
          jadwal,
          stampNow: legacyPdm ? legacyStamp : Number(entry.pdmUpdatedAt),
          forceOverwrite: legacyPdm,
          onlyTargetMonth: month,
        });
        if (legacyPdm && applied.nextDateKey && (applied.updated || applied.reason === "isi sudah sama")) {
          entry.pdmUpdatedAt = legacyStamp;
          hasChanges = true;
        }
        if (applied.updated) hasChanges = true;
        if (dkMonth === month || applied.nextDateKey?.startsWith(month)) {
          pdmDebug.push({ dari: dateKey, yl: cleanName, area: String(matchYl?.area || ""), ke: applied.nextDateKey || "-", hasil: applied.reason || "-" });
        }
      }
    }
    planData = (db.breakdownPlan && db.breakdownPlan[month]) ? db.breakdownPlan[month] : planData;
  }

  if (hasChanges) {
    if (!db.breakdownPlan) db.breakdownPlan = {};
    db.breakdownPlan[month] = planData;
    await saveData(db);
  }

  pdmDebug.sort((a, b) => (a.dari < b.dari ? 1 : a.dari > b.dari ? -1 : a.yl.localeCompare(b.yl)));
  res.json({ ok: true, month, breakdownPlan: planData, breakdownRealisasi: realisasiData, pdmDebug });
});

// GET /api/getPotensiNotifications
app.get("/api/getPotensiNotifications", async (req, res) => {
  try {
    const month = (req.query.month as string) || new Date().toISOString().substring(0, 7);
    const ylFilter = (req.query.nama as string) || "";
    const db = loadData();
    const realisasiMap = (db.breakdownRealisasi && db.breakdownRealisasi[month]) ? db.breakdownRealisasi[month] : {};
    const planMap = (db.breakdownPlan && db.breakdownPlan[month]) ? db.breakdownPlan[month] : {};
    const ylList = (db.ylList && Array.isArray(db.ylList)) ? db.ylList : INITIAL_YL_LIST;
    const txs = (db.transactions || []).filter((t: any) => t.tanggal && t.tanggal.startsWith(month));
    const useBkSource = month >= BK_CUTOFF_MONTH;
    const todayWib = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

    let bkStateRows: any[] = [];
    if (useBkSource && bkAdminHandle?.repo && typeof bkAdminHandle.repo.listAllStates === "function") {
      try {
        bkStateRows = (await bkAdminHandle.repo.listAllStates({ aktif: true })) || [];
      } catch (bkErr: any) {
        console.warn("[getPotensiNotifications] Gagal membaca state BK:", bkErr?.message || bkErr);
      }
    }

    const findAreaMapEntry = (mapObj: any, yl: any) => {
      if (!mapObj || typeof mapObj !== "object") return null;
      let hit = pickByArea(mapObj, yl.area);
      if (!hit && yl.kodeYl) hit = pickByArea(mapObj, yl.kodeYl);
      if (!hit) {
        const cleanTarget = cleanYlName(yl.nama || "").toUpperCase();
        const entry = Object.entries(mapObj).find(([k]) =>
          (yl.area && sameArea(k, yl.area)) ||
          (cleanTarget && cleanYlName(k).toUpperCase() === cleanTarget)
        );
        if (entry) hit = entry[1];
      }
      return hit;
    };

    const findBkStateForYl = (yl: any) => {
      if (!bkStateRows.length) return null;
      const kodeU = String(yl.kodeYl || "").trim().toUpperCase();
      const namaU = cleanYlName(yl.nama || "").toUpperCase();
      return (
        bkStateRows.find((r) => {
          const rYl = r?.yl || {};
          const rIdU = String(rYl.yl_id || "").trim().toUpperCase();
          const rArea = String(rYl.area || "").trim();
          const rNamaU = cleanYlName(rYl.nama || "").toUpperCase();
          return (
            (kodeU && rIdU && kodeU === rIdU) ||
            (yl.area && rArea && sameArea(yl.area, rArea)) ||
            (namaU && rNamaU && namaU === rNamaU)
          );
        })?.data || null
      );
    };

    const sumProdObj = (o: any) =>
      o && typeof o === "object"
        ? (Number(o.OM) || 0) + (Number(o.OS) || 0) + (Number(o.YO) || 0) + (Number(o.YT) || 0)
        : 0;

    const getBkDayBottles = (stateData: any, dateStr: string): number => {
      if (!stateData || typeof stateData !== "object") return 0;
      const dayObj = stateData.days && typeof stateData.days === "object" ? stateData.days[dateStr] : null;
      if (!dayObj || typeof dayObj !== "object") return 0;
      let total = 0;
      const svObj = dayObj.sv && typeof dayObj.sv === "object" ? dayObj.sv : null;
      if (svObj) {
        for (const se of ["Pagi", "Sore"]) {
          const svData = svObj[se]?.data;
          if (!svData || typeof svData !== "object") continue;
          if (svData.tx && typeof svData.tx === "object") {
            for (const t of Object.values(svData.tx)) {
              total += sumProdObj(t);
            }
          }
          if (Array.isArray(svData.ib)) {
            for (const b of svData.ib) {
              total += sumProdObj(b);
            }
          }
        }
      }
      if (dayObj.tx && typeof dayObj.tx === "object") {
        for (const t of Object.values(dayObj.tx)) {
          total += sumProdObj(t);
        }
      }
      if (Array.isArray(dayObj.ib)) {
        for (const b of dayObj.ib) {
          total += sumProdObj(b);
        }
      }
      return total;
    };

    const results: any[] = [];

    ylList.forEach((yl: any) => {
      if (yl.status === "Resign" || yl.status === "nonaktif") return;
      if (ylFilter) {
        const filterArea = areaPrefix(ylFilter);
        const cleanFilter = cleanYlName(ylFilter).toUpperCase();
        const rawUpper = ylFilter.trim().toUpperCase();
        const match = (yl.area && filterArea && sameArea(yl.area, filterArea)) ||
                      (yl.area && String(yl.area).trim().toUpperCase() === rawUpper) ||
                      (yl.nama && cleanFilter && cleanYlName(yl.nama).toUpperCase() === cleanFilter) ||
                      (yl.kodeYl && String(yl.kodeYl).trim().toUpperCase() === rawUpper);
        if (!match) return;
      }

      const ylReal = findAreaMapEntry(realisasiMap, yl);
      const ylPlan = findAreaMapEntry(planMap, yl);
      if ((!ylReal || !ylReal.days) && (!ylPlan || !ylPlan.days)) return;

      const bkStateData = useBkSource ? findBkStateForYl(yl) : null;

      const unfilledDates: number[] = [];
      const mismatchDates: number[] = [];
      const details: any[] = [];

      for (let d = 1; d <= 31; d++) {
        const dateStr = `${month}-${String(d).padStart(2, '0')}`;
        const dayReal = ylReal?.days ? (ylReal.days[String(d)] || ylReal.days[d]) : null;
        const dayPlan = ylPlan?.days ? (ylPlan.days[String(d)] || ylPlan.days[d]) : null;

        const rYo = Number(dayReal?.yo) || 0;
        const rOm = Number(dayReal?.om) || 0;
        const rOs = Number(dayReal?.os) || 0;
        const rYt = Number(dayReal?.yt) || 0;
        const totReal = rYo + rOm + rOs + rYt;

        const pYo = Number(dayPlan?.yo) || 0;
        const pOm = Number(dayPlan?.om) || 0;
        const pOs = Number(dayPlan?.os) || 0;
        const pYt = Number(dayPlan?.yt) || 0;
        const totPlan = pYo + pOm + pOs + pYt;

        // Acuan: HANYA tanggal yang sudah punya Realisasi (LHP admin). Rencana Breakdown/PDM tidak ditagih,
        // karena PDM LHP mengganti Breakdown di BD&Real dan bukan input BK milik YL.
        const useReal = totReal > 0;
        const usePlan = false;
        if (!useReal) continue;

        const acuanYo = useReal ? rYo : pYo;
        const acuanOm = useReal ? rOm : pOm;
        const acuanOs = useReal ? rOs : pOs;
        const acuanYt = useReal ? rYt : pYt;
        const totAcuan = useReal ? totReal : totPlan;
        const acuanSource = useReal ? "Realisasi" : "BD";

        if (useBkSource) {
          // Lihat BK: jika di input BK tanggal tsb sudah ada transaksi nya maka sudah dikerjakan
          const bkBottles = getBkDayBottles(bkStateData, dateStr);
          if (bkBottles <= 0) {
            unfilledDates.push(d);
            details.push({
              date: d,
              dateStr,
              type: "empty",
              source: "bk",
              acuanSource,
              acuan: totAcuan,
              aktual: 0,
              acuanDetail: { yo: acuanYo, om: acuanOm, os: acuanOs, yt: acuanYt }
            });
          }
          continue;
        }

        // Legacy (< 2026-12): cek db.transactions
        const tx = txs.find((t: any) => {
          if (t.tanggal !== dateStr) return false;
          if (t.area && t.area === yl.area) return true;
          if (t.nama && String(t.nama).startsWith(yl.area)) return true;
          if (cleanYlName(t.nama || "") === cleanYlName(yl.nama)) return true;
          return false;
        });

        const secYo = (Number(tx?.rmh_yo) || 0) + (Number(tx?.psr_yo) || 0) + (Number(tx?.skh_yo) || 0) + (Number(tx?.ktr_yo) || 0) + (Number(tx?.tk_yo) || 0) + (Number(tx?.ib_yo) || 0);
        const secOm = (Number(tx?.rmh_om) || 0) + (Number(tx?.psr_om) || 0) + (Number(tx?.skh_om) || 0) + (Number(tx?.ktr_om) || 0) + (Number(tx?.tk_om) || 0) + (Number(tx?.ib_om) || 0);
        const secOs = (Number(tx?.rmh_os) || 0) + (Number(tx?.psr_os) || 0) + (Number(tx?.skh_os) || 0) + (Number(tx?.ktr_os) || 0) + (Number(tx?.tk_os) || 0) + (Number(tx?.ib_os) || 0);
        const secYt = (Number(tx?.rmh_yt) || 0) + (Number(tx?.psr_yt) || 0) + (Number(tx?.skh_yt) || 0) + (Number(tx?.ktr_yt) || 0) + (Number(tx?.tk_yt) || 0) + (Number(tx?.ib_yt) || 0);
        const totSektor = secYo + secOm + secOs + secYt;

        if (totSektor === 0) {
          unfilledDates.push(d);
          details.push({
            date: d,
            dateStr,
            type: "empty",
            source: "legacy",
            acuanSource,
            acuan: totAcuan,
            aktual: 0,
            acuanDetail: { yo: acuanYo, om: acuanOm, os: acuanOs, yt: acuanYt }
          });
        } else if (secYo !== acuanYo || secOm !== acuanOm || secOs !== acuanOs || secYt !== acuanYt) {
          mismatchDates.push(d);
          details.push({
            date: d,
            dateStr,
            type: "mismatch",
            source: "legacy",
            acuanSource,
            acuan: totAcuan,
            aktual: totSektor,
            selisih: totSektor - totAcuan,
            acuanDetail: { yo: acuanYo, om: acuanOm, os: acuanOs, yt: acuanYt },
            aktualDetail: { yo: secYo, om: secOm, os: secOs, yt: secYt }
          });
        }
      }

      if (unfilledDates.length > 0 || mismatchDates.length > 0) {
        results.push({
          area: yl.area,
          nama: yl.nama,
          source: useBkSource ? "bk" : "legacy",
          unfilledDates,
          mismatchDates,
          details
        });
      }
    });

    res.json({ ok: true, month, count: results.length, data: results });
  } catch (err: any) {
    console.error("Error in getPotensiNotifications:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/saveBreakdownPlan
// Gabungan 3 arah (base = salinan yang dimuat klien dari server, incoming = isi klien sekarang,
// server = isi server sekarang). Hanya sel yang BENAR-BENAR diubah klien yang menimpa server;
// sel yang tidak disentuh klien mengikuti server. Ini mencegah layar Admin yang sudah basi
// menimpa data yang baru dimasukkan YL (mis. entry penjualan YL 208 tgl 5).
function mergeThreeWay(base: any, incoming: any, server: any): any {
  const isObj = (v: any) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!isObj(incoming)) {
    return JSON.stringify(incoming) === JSON.stringify(base) ? server : incoming;
  }
  const b = isObj(base) ? base : {};
  const sv = isObj(server) ? server : {};
  const out: any = {};
  const keys = new Set<string>([...Object.keys(incoming), ...Object.keys(b), ...Object.keys(sv)]);
  for (const k of keys) {
    if (k in incoming) {
      const m = mergeThreeWay(b[k], incoming[k], sv[k]);
      if (m !== undefined) out[k] = m;
    } else if (k in b) {
      // Klien menghapus key ini; hormati penghapusan kecuali server sudah mengubahnya sejak base.
      if (k in sv && JSON.stringify(sv[k]) !== JSON.stringify(b[k])) out[k] = sv[k];
    } else if (k in sv) {
      out[k] = sv[k]; // key baru dari server yang belum diketahui klien
    }
  }
  return out;
}

app.post("/api/saveBreakdownPlan", async (req, res) => {
  try {
    const defaultMonth = new Date().toISOString().substring(0, 7);
    const { month = defaultMonth, breakdownPlan, breakdownRealisasi, baseBreakdownPlan, baseBreakdownRealisasi } = req.body;
    let mergedMode = false;

    const db = loadData();
    const planBefore = JSON.parse(JSON.stringify((db.breakdownPlan && db.breakdownPlan[month]) || {}));
    if (breakdownPlan && typeof breakdownPlan === "object") {
      if (!db.breakdownPlan) db.breakdownPlan = {};
      // ONLY overwrite if the incoming plan has keys, or if the current plan is already empty
      if (Object.keys(breakdownPlan).length > 0 || !db.breakdownPlan[month] || Object.keys(db.breakdownPlan[month]).length === 0) {
        if (baseBreakdownPlan && typeof baseBreakdownPlan === "object") {
          db.breakdownPlan[month] = mergeThreeWay(baseBreakdownPlan, breakdownPlan, db.breakdownPlan[month] || {});
          mergedMode = true;
        } else {
          db.breakdownPlan[month] = breakdownPlan;
        }
      }
    }
    if (breakdownRealisasi && typeof breakdownRealisasi === "object") {
      if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
      if (baseBreakdownRealisasi && typeof baseBreakdownRealisasi === "object") {
        db.breakdownRealisasi[month] = mergeThreeWay(baseBreakdownRealisasi, breakdownRealisasi, db.breakdownRealisasi[month] || {});
        mergedMode = true;
      } else {
        db.breakdownRealisasi[month] = breakdownRealisasi;
      }
      const finalRealisasi = db.breakdownRealisasi[month];
      syncBreakdownRealisasiToTransactions(db, month);



      // Sinkronkan juga data tanggal yang terealisasi ke db.breakdownPlan[month]
      if (db.breakdownPlan && db.breakdownPlan[month]) {
        const curPlan = db.breakdownPlan[month];
        for (let d = 1; d <= 31; d++) {
          const dStr = String(d);
          let dayTotal = 0;
          Object.keys(finalRealisasi).forEach(areaKey => {
            const dObj = finalRealisasi[areaKey]?.days?.[dStr];
            dayTotal += (Number(dObj?.yo) || 0) + (Number(dObj?.om) || 0) + (Number(dObj?.os) || 0) + (Number(dObj?.yt) || 0);
          });
          if (dayTotal > 0) {
            Object.keys(finalRealisasi).forEach(areaKey => {
              if (!curPlan[areaKey]) curPlan[areaKey] = { pembagiTanggal: finalRealisasi[areaKey]?.pembagiTanggal || 25, days: {} };
              if (!curPlan[areaKey].days) curPlan[areaKey].days = {};
              const rObj = finalRealisasi[areaKey]?.days?.[dStr] || { yo: 0, om: 0, os: 0, yt: 0 };
              curPlan[areaKey].days[dStr] = {
                yo: Number(rObj.yo) || 0,
                om: Number(rObj.om) || 0,
                os: Number(rObj.os) || 0,
                yt: Number(rObj.yt) || 0
              };
            });
          }
        }
      }
    }

    // Catat kapan tiap tanggal & area rencana berubah (untuk aturan BK: yang terakhir disimpan menang)
    {
      const planAfter = (db.breakdownPlan && db.breakdownPlan[month]) || {};
      const stampNow = Date.now();
      const areaKeys = new Set([...Object.keys(planBefore), ...Object.keys(planAfter)]);
      if (!db.breakdownPlanAt) db.breakdownPlanAt = {};
      if (!db.breakdownPlanAt[month]) db.breakdownPlanAt[month] = {};
      if (!db.breakdownPlanAtArea) db.breakdownPlanAtArea = {};
      if (!db.breakdownPlanAtArea[month]) db.breakdownPlanAtArea[month] = {};
      // Wariskan cap waktu lama ke tiap area yang belum punya breakdownPlanAtArea agar tidak tertimpa saat satu area lain diedit
      areaKeys.forEach((ak) => {
        if (!db.breakdownPlanAtArea[month][ak] || typeof db.breakdownPlanAtArea[month][ak] !== "object") {
          db.breakdownPlanAtArea[month][ak] = { ...db.breakdownPlanAt[month] };
        }
      });
      for (let d = 1; d <= 31; d++) {
        const dStr = String(d);
        let anyChanged = false;
        areaKeys.forEach((ak) => {
          if (JSON.stringify(planBefore[ak]?.days?.[dStr] ?? null) !== JSON.stringify(planAfter[ak]?.days?.[dStr] ?? null)) {
            db.breakdownPlanAtArea[month][ak][dStr] = stampNow;
            anyChanged = true;
          }
        });
        if (anyChanged) {
          db.breakdownPlanAt[month][dStr] = stampNow;
        }
      }
    }



    cleanEmptyTransactions(db);

    await saveData(db);
    const currentWibYm = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
    triggerBkMasterSync(db, {
      bulan: month >= currentWibYm ? month : currentWibYm,
      oleh: "auto_breakdown",
    });
    const resp: any = { ok: true, message: "Data Breakdown Rencana & Realisasi berhasil disimpan." };
    if (mergedMode) {
      // Kembalikan hasil gabungan agar layar Admin ikut memperbarui salinannya (dan acuan base-nya).
      resp.breakdownRealisasi = (db.breakdownRealisasi || {})[month] || {};
      resp.breakdownPlan = (db.breakdownPlan || {})[month] || {};
    }
    res.json(resp);
  } catch (err) {
    console.error("Save Breakdown error:", err);
    res.status(500).json({ ok: false, message: err.message });
  }
});

// GET /api/getLhppRealisasi
app.get("/api/getLhppRealisasi", (req, res) => {
  const defaultDate = new Date().toISOString().substring(0, 10);
  const date = (req.query.date as string) || defaultDate;
  const db = loadData();
  const lhppData = (db.lhppRealisasi && db.lhppRealisasi[date]) ? db.lhppRealisasi[date] : null;
  res.json({ ok: true, date, rows: lhppData?.rows || null, summary: lhppData?.summary || null });
});

// POST /api/saveLhppRealisasi
app.post("/api/saveLhppRealisasi", async (req, res) => {
  const defaultDate = new Date().toISOString().substring(0, 10);
  const { date = defaultDate, rows, summary } = req.body;
  const db = loadData();
  if (!db.lhppRealisasi) db.lhppRealisasi = {};
  db.lhppRealisasi[date] = { rows, summary };
  await saveData(db);
  res.json({ ok: true, message: "Data LHPP & LPPBJ Realisasi berhasil disimpan." });
});

app.get("/api/getDataYL", async (req, res) => {
  const { area } = req.query;
  const db = loadData();
  const txs = db.transactions || [];
  const latestTxDate = txs.length > 0 ? txs[txs.length - 1].tanggal : new Date().toISOString().split("T")[0];
  const currentMonth = (req.query.month as string) || latestTxDate.substring(0, 7);
  const tgtObj = db.targetYL[`${area}_${currentMonth}`] || (req.query.month ? { target: 0, bln_lalu: 0, thn_lalu: 0, e6: 0 } : (db.targetYL[area as string] || { target: 0, bln_lalu: 0, thn_lalu: 0, e6: 0 }));

  const target = {
    YO: Math.floor(tgtObj.target * 0.9),
    OM: Math.floor(tgtObj.target * 0.05),
    OS: Math.floor(tgtObj.target * 0.03),
    YT: Math.floor(tgtObj.target * 0.02),
    ALL: tgtObj.target,
    e6: tgtObj.e6 || 0
  };

  const bulanLalu = {
    YO: Math.floor(tgtObj.bln_lalu * 0.9),
    OM: Math.floor(tgtObj.bln_lalu * 0.05),
    OS: Math.floor(tgtObj.bln_lalu * 0.03),
    YT: Math.floor(tgtObj.bln_lalu * 0.02),
    ALL: tgtObj.bln_lalu
  };

  const tahunLalu = {
    YO: Math.floor(tgtObj.thn_lalu * 0.9),
    OM: Math.floor(tgtObj.thn_lalu * 0.05),
    OS: Math.floor(tgtObj.thn_lalu * 0.03),
    YT: Math.floor(tgtObj.thn_lalu * 0.02),
    ALL: tgtObj.thn_lalu
  };

  // Calculate dynamic actual sales for the selected YL area to match the dashboard perfectly
  const names = Object.values(db.ylPins || INITIAL_DATA.ylPins) as string[];
  const name = names.find(n => n.startsWith(String(area)) || sameArea(areaFromName(n), area));
  const currentMonthTxs = (db.transactions || []).filter((t: any) => t.tanggal && t.tanggal.startsWith(currentMonth));
  const ylTxs = currentMonthTxs.filter((t: any) => t.nama === name || (t.nama && (t.nama.startsWith(String(area)) || sameArea(areaFromName(t.nama), area))));
  let ylYo = 0, ylOm = 0, ylOs = 0, ylYt = 0;
  ylTxs.forEach((t: any) => {
    ylYo += t.tot_yo || 0;
    ylOm += t.tot_om || 0;
    ylOs += t.tot_os || 0;
    ylYt += t.tot_yt || 0;
  });
  const areaStr = String(area);
  const realAcc = getRealisasiAccumulation(db, currentMonth);
  const areaData = pickByArea(realAcc.perArea, area);
  const actualFromBreakdown = areaData ? areaData.total : 0;
  const ylTotalActual = actualFromBreakdown > 0 ? actualFromBreakdown : (ylYo + ylOm + ylOs + ylYt);

  let pembagi = tgtObj.e6 || 15;
  const brArea: any = db.breakdownRealisasi ? pickByArea(db.breakdownRealisasi[currentMonth], areaStr) : undefined;
  if (brArea) {
    pembagi = brArea.pembagiTanggal || pembagi;
  }
  if (!pembagi || pembagi <= 0) pembagi = 15;

  const effectiveTotalSales = ylTotalActual > 0 ? ylTotalActual : (tgtObj.target * pembagi);
  const avgSales = pembagi > 0 ? effectiveTotalSales / pembagi : 0;

  const isZero = effectiveTotalSales <= 0;
  const ylItem = (db.ylList || []).find((y: any) => sameArea(y.area, areaStr));
  const comp = calcCompensation(effectiveTotalSales, avgSales, db.compensationConfig, ylItem ? ylItem.ikutJht !== false : true);
  const factor = comp.rate;
  const kompensasi = isZero ? 0 : comp.kotor;
  const pph = isZero ? 0 : comp.pph;
  const jkk = isZero ? 0 : comp.jkk;
  const jht = isZero ? 0 : comp.jht;
  const kresekDll = 0;
  const kompenBersih = Math.max(0, kompensasi - pph - jkk - jht - kresekDll);

  res.json({
    target: {
      target,
      bulanLalu,
      tahunLalu
    },
    kompensasi: {
      kompensasi,
      pph,
      jkk,
      jht,
      kresekDll,
      kompenBersih
    }
  });
});

// YL List & PIN Management (20 YL)
app.get("/api/getYlList", (req, res) => {
  const db = loadData();
  const listWithoutFotos = (db.ylList || INITIAL_YL_LIST).map((y: any) => {
    const { foto, ...rest } = y;
    return rest;
  });
  res.json({ ylList: listWithoutFotos, managerPin: db.managerPin || "1111" });
});

app.post("/api/saveYlList", async (req, res) => {
  const { ylList, managerPin } = req.body;
  const db = loadData();
  const oldList = db.ylList || INITIAL_YL_LIST;

  if (Array.isArray(ylList)) {
    // Detect renamed YLs by matching area
    const nameChanges: Array<{ area: string; oldNama: string; newNama: string }> = [];
    ylList.forEach((newY: any) => {
      const oldY = oldList.find((o: any) => sameArea(o.area, newY.area));
      if (oldY && oldY.nama && newY.nama && oldY.nama.trim() !== newY.nama.trim()) {
        nameChanges.push({
          area: String(newY.area),
          oldNama: oldY.nama.trim(),
          newNama: newY.nama.trim()
        });
      }
    });

    // Merge per-area instead of blind replace: kalau client mengirim field kosong/undefined
    // (mis. nik/tglLahir/kodeYl/tanggalMasuk) padahal data lama di server sudah punya nilainya,
    // pertahankan nilai lama supaya profil YL yang sudah tersimpan tidak hilang gara-gara
    // client memakai versi state yang "basi"/tidak lengkap (fallback INITIAL_YL_LIST dsb).
    const PRESERVE_IF_EMPTY_FIELDS = ["nik", "tglLahir", "kodeYl", "tanggalMasuk", "tanggalDaftar", "tanggalResign", "foto"];
    const mergedYlList = ylList.map((newY: any) => {
      const oldY = oldList.find((o: any) => String(o.area) === String(newY.area));
      if (!oldY) return newY;
      const merged = { ...newY };
      PRESERVE_IF_EMPTY_FIELDS.forEach(field => {
        const newVal = newY[field];
        const isEmpty = newVal === undefined || newVal === null || newVal === "";
        if (isEmpty && oldY[field] !== undefined && oldY[field] !== null && oldY[field] !== "") {
          merged[field] = oldY[field];
        }
      });
      if (newY.ikutJht === undefined && oldY.ikutJht !== undefined) {
        merged.ikutJht = oldY.ikutJht;
      }
      delete merged.iuranJht;
      return merged;
    });

    db.ylList = mergedYlList;

    // Apply name changes across all database objects
    nameChanges.forEach(({ area, oldNama, newNama }) => {
      const oldShort = oldNama.startsWith(area) ? oldNama.substring(area.length).trim() : oldNama;
      const newShort = newNama.startsWith(area) ? newNama.substring(area.length).trim() : newNama;

      // 1. Transactions
      if (Array.isArray(db.transactions)) {
        db.transactions.forEach((t: any) => {
          if (
            t.nama === oldNama ||
            (t.area && sameArea(t.area, area)) ||
            (t.nama && (t.nama === oldNama || (oldShort && t.nama.includes(oldShort))))
          ) {
            t.nama = newNama;
          }
        });
      }

      // 2. targetYL (keyed by e.g. "201_2026-07" or "201 Gusrina_2026-07")
      if (db.targetYL && typeof db.targetYL === "object") {
        Object.keys(db.targetYL).forEach(k => {
          if (k.startsWith(oldNama) || k.startsWith(area + "_") || (oldShort && k.includes(oldShort))) {
            const newK = k.replace(oldNama, newNama).replace(oldShort, newShort);
            if (newK !== k) {
              db.targetYL[newK] = db.targetYL[k];
              delete db.targetYL[k];
            }
          }
        });
      }

      // 3. breakdownPlan / breakdownRealisasi / managerRealisasi / plgPjlManual
      ["breakdownPlan", "breakdownRealisasi", "managerRealisasi", "plgPjlManual"].forEach(storeKey => {
        if (db[storeKey] && typeof db[storeKey] === "object") {
          Object.keys(db[storeKey]).forEach(month => {
            const mObj = db[storeKey][month];
            if (mObj && typeof mObj === "object") {
              if (mObj[area] && mObj[area].nama) {
                mObj[area].nama = newNama;
              }
              if (mObj[oldNama]) {
                mObj[newNama] = mObj[oldNama];
                mObj[newNama].nama = newNama;
                delete mObj[oldNama];
              }
            }
          });
        }
      });
    });

    // Rebuild ylPins strictly from active non-resign YLs in ylList
    db.ylPins = {};
    ylList.forEach((y: any) => {
      if (y.pin && y.nama && y.status !== "Resign") {
        db.ylPins[y.pin] = y.nama;
      }
    });

    // Remove targetYL entries for areas that no longer exist
    const activeAreas = new Set(ylList.map((y: any) => normArea(y.area)));
    if (db.targetYL && typeof db.targetYL === "object") {
      Object.keys(db.targetYL).forEach(key => {
        const areaKey = key.split("_")[0];
        if (!activeAreas.has(normArea(areaKey))) {
          delete db.targetYL[key];
        }
      });
    }
  }

  if (managerPin) db.managerPin = managerPin;
  await saveData(db);
  await syncBkYlsFromDb(db, { deactivateMissing: true });
  triggerBkMasterSync(db, { oleh: "auto_profil" });
  const listWithoutFotos = (db.ylList || []).map((y: any) => {
    const { foto, ...rest } = y;
    return rest;
  });
  res.json({ ok: true, ylList: listWithoutFotos, managerPin: db.managerPin, ylPins: db.ylPins });
});

// Setting Targets
app.get("/api/getSettingTargets", (req, res) => {
  const { bulan } = req.query;
  const db = loadData();
  let targetTKU = { target: 0, bln_lalu: 0, thn_lalu: 0 };
  if (bulan && typeof bulan === "string" && db.targetTKUByMonth && db.targetTKUByMonth[bulan]) {
    targetTKU = db.targetTKUByMonth[bulan];
  } else if (!bulan && db.targetTKU) {
    targetTKU = db.targetTKU;
  }

  const targetYL: Record<string, any> = {};
  if (bulan && typeof bulan === "string" && db.targetYLByMonth && db.targetYLByMonth[bulan]) {
    Object.keys(db.targetYLByMonth[bulan]).forEach(k => {
      const cleanArea = k.replace(/_202\d-\d{2}/g, "").trim();
      targetYL[cleanArea] = db.targetYLByMonth[bulan][k];
    });
  } else if (bulan && typeof bulan === "string" && db.targetYL) {
    const hasSpecificKeys = Object.keys(db.targetYL).some(k => k.includes(`_${bulan}`));
    if (hasSpecificKeys) {
      Object.keys(db.targetYL).forEach(k => {
        if (k.includes(`_${bulan}`)) {
          const cleanArea = k.replace(/_202\d-\d{2}/g, "").trim();
          targetYL[cleanArea] = db.targetYL[k];
        }
      });
    }
  } else if (!bulan && db.targetYL) {
    Object.keys(db.targetYL).forEach(k => {
      if (!k.includes("_202")) {
        const cleanArea = k.replace(/_202\d-\d{2}/g, "").trim();
        targetYL[cleanArea] = db.targetYL[k];
      }
    });
  }

  res.json({ targetTKU, targetYL });
});

app.post("/api/saveSettingTargets", async (req, res) => {
  try {
    const { targetTKU, targetYL, bulan } = req.body || {};
    const db = loadData();
    if (targetTKU && typeof targetTKU === "object") {
      db.targetTKU = { ...(db.targetTKU || {}), ...targetTKU };
      if (bulan && typeof bulan === "string") {
        if (!db.targetTKUByMonth) db.targetTKUByMonth = {};
        db.targetTKUByMonth[bulan] = { ...targetTKU };
      }
    }
    if (targetYL && typeof targetYL === "object") {
      if (!db.targetYL) db.targetYL = {};
      if (!db.targetYLByMonth) db.targetYLByMonth = {};
      
      const cleanMonthMap: Record<string, any> = {};
      Object.keys(targetYL).forEach(rawArea => {
        const cleanArea = rawArea.replace(/_202\d-\d{2}/g, "").trim();
        cleanMonthMap[cleanArea] = targetYL[rawArea];
        db.targetYL[cleanArea] = targetYL[rawArea];
        if (bulan && typeof bulan === "string") {
          db.targetYL[`${cleanArea}_${bulan}`] = targetYL[rawArea];
        }
      });

      if (bulan && typeof bulan === "string") {
        db.targetYLByMonth[bulan] = cleanMonthMap;
      }
    }
    await saveData(db);
    triggerBkMasterSync(db, {
      bulan: typeof bulan === "string" ? bulan : undefined,
      oleh: "auto_target",
    });

    res.json({ ok: true, targetTKU: db.targetTKU, targetYL: db.targetYL });
  } catch (err: any) {
    console.error("Error in saveSettingTargets:", err);
    res.status(500).json({ ok: false, error: err?.message || "Internal server error" });
  }
});

app.post("/api/saveTargetYL", async (req, res) => {
  try {
    const { targetTKU, targetYL, bulan, nama, target, bln_lalu, thn_lalu, e6 } = req.body || {};
    const db = loadData();

    // Format 1: Manager Save Target (Batch / TargetTKU + TargetYL)
    if (targetTKU && typeof targetTKU === "object") {
      db.targetTKU = { ...(db.targetTKU || {}), ...targetTKU };
      if (bulan && typeof bulan === "string") {
        if (!db.targetTKUByMonth) db.targetTKUByMonth = {};
        db.targetTKUByMonth[bulan] = { ...targetTKU };
      }
    }
    if (targetYL && typeof targetYL === "object") {
      if (!db.targetYL) db.targetYL = {};
      Object.keys(targetYL).forEach(k => {
        db.targetYL[k] = targetYL[k];
      });
    }

    // Format 2: Individual YL Target save
    if (nama) {
      const cleanNama = cleanYlName(String(nama || ""));
      const ylItem = (db.ylList || INITIAL_YL_LIST).find((y: any) => cleanYlName(y.nama) === cleanNama || y.nama === nama);
      let area = ylItem ? ylItem.area : "";
      if (!area) {
        area = areaPrefix(nama);
      }
      if (area) {
        area = String(area).replace(/\D/g, "");
      }
      if (!db.targetYL) db.targetYL = {};
      const targetObj = { target: Number(target) || 0, bln_lalu: Number(bln_lalu) || 0, thn_lalu: Number(thn_lalu) || 0, e6: Number(e6) || 0 };
      if (area) {
        // Hapus kunci lama yang areanya setara (mis. 201 vs 01) supaya tidak ada dua target untuk YL yang sama
        const cleanMonthKey = bulan ? String(bulan).replace(/^.*(\d{4}-\d{2}).*$/, "$1") : "";
        Object.keys(db.targetYL).forEach((k) => {
          const i = k.indexOf("_");
          const kArea = i > 0 ? k.slice(0, i) : k;
          const kMonth = i > 0 ? k.slice(i + 1) : "";
          if (k !== area && k !== `${area}_${cleanMonthKey}` && sameArea(kArea, area) && (i < 0 || kMonth === cleanMonthKey)) {
            delete db.targetYL[k];
          }
        });
        db.targetYL[area] = targetObj;
        if (bulan) {
          const cleanMonth = String(bulan).replace(/^.*(\d{4}-\d{2}).*$/, "$1");
          db.targetYL[`${area}_${cleanMonth}`] = targetObj;
        }
      }
    }

    await saveData(db);
    triggerBkMasterSync(db, {
      bulan: typeof bulan === "string" ? bulan.replace(/^.*(\d{4}-\d{2}).*$/, "$1") : undefined,
      oleh: "auto_target",
    });
    res.json({ ok: true, targetTKU: db.targetTKU, targetYL: db.targetYL });
  } catch (err: any) {
    console.error("Error in saveTargetYL:", err);
    res.status(500).json({ ok: false, error: err?.message || "Internal server error" });
  }
});

// Full Data Backup & Restore
app.get("/api/getData", (req, res) => {
  const db = loadData();
  res.json(db);
});

app.post("/api/importBackup", async (req, res) => {
  try {
    const backup = req.body;
    if (!backup || typeof backup !== "object") {
      return res.status(400).json({ ok: false, error: "Format backup tidak valid" });
    }
    const db = loadData();
    const serverDb = backup.serverDatabase || backup;
    
    if (serverDb.transactions) db.transactions = serverDb.transactions;
    if (serverDb.ylList) db.ylList = serverDb.ylList;
    if (serverDb.breakdownPlan) db.breakdownPlan = serverDb.breakdownPlan;
    if (serverDb.breakdownRealisasi) db.breakdownRealisasi = serverDb.breakdownRealisasi;
    if (serverDb.targetTKU) db.targetTKU = serverDb.targetTKU;
    if (serverDb.targetTKUByMonth) db.targetTKUByMonth = serverDb.targetTKUByMonth;
    if (serverDb.targetYL) db.targetYL = serverDb.targetYL;
    if (serverDb.targetYLByMonth) db.targetYLByMonth = serverDb.targetYLByMonth;
    if (serverDb.motivasiConfig) db.motivasiConfig = serverDb.motivasiConfig;
    if (serverDb.kontesKonfig) db.kontesKonfig = serverDb.kontesKonfig;
    if (serverDb.plgPjlManual) db.plgPjlManual = serverDb.plgPjlManual;
    if (serverDb.potensiTembus) db.potensiTembus = serverDb.potensiTembus;
    if (serverDb.managerPin) db.managerPin = serverDb.managerPin;
    if (serverDb.ylPins) db.ylPins = serverDb.ylPins;
    if (serverDb.compensationConfig) db.compensationConfig = serverDb.compensationConfig;
    if (serverDb.lhppRealisasi) db.lhppRealisasi = serverDb.lhppRealisasi;
    if (serverDb.lhppPdm) db.lhppPdm = serverDb.lhppPdm;
    if (serverDb.lhppPdmYlm) db.lhppPdmYlm = serverDb.lhppPdmYlm;
    if (serverDb.settingTargets) db.settingTargets = serverDb.settingTargets;

    await saveData(db);
    res.json({ ok: true, message: "Backup berhasil direstore ke database" });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Compensation Config
app.get("/api/getCompensationConfig", (req, res) => {
  const db = loadData();
  res.json({ config: normalizeCompConfig(db.compensationConfig) });
});

app.post("/api/saveCompensationConfig", async (req, res) => {
  const { config } = req.body;
  const db = loadData();
  if (config && typeof config === "object") {
    db.compensationConfig = normalizeCompConfig({ ...(db.compensationConfig || DEFAULT_COMP_CONFIG), ...config });
    await saveData(db);
    triggerBkMasterSync(db, { oleh: "auto_kompensasi" });
  }
  res.json({ ok: true, config: db.compensationConfig });
});

// Manager Input Realisasi Penjualan & Breakdown Tim
app.post("/api/saveManagerRealisasi", async (req, res) => {
  const { tanggal, nama, tot_yo, tot_om, tot_os, tot_yt, plan_yo, plan_om, plan_os, plan_yt } = req.body;
  if (!tanggal || !nama) return res.status(400).json({ error: "Tanggal dan nama YL wajib diisi." });
  const db = loadData();
  if (!db.transactions) db.transactions = [];

  let tx = db.transactions.find((t: any) => t.tanggal === tanggal && t.nama === nama);
  if (!tx) {
    tx = {
      tanggal,
      nama,
      tot_yo: Number(tot_yo) || 0,
      tot_om: Number(tot_om) || 0,
      tot_os: Number(tot_os) || 0,
      tot_yt: Number(tot_yt) || 0,
      plan_yo: Number(plan_yo) || 0,
      plan_om: Number(plan_om) || 0,
      plan_os: Number(plan_os) || 0,
      plan_yt: Number(plan_yt) || 0,
      rmh_yo: 0, rmh_om: 0, rmh_os: 0, rmh_yt: 0,
      psr_yo: 0, psr_om: 0, psr_os: 0, psr_yt: 0,
      skh_yo: 0, skh_om: 0, skh_os: 0, skh_yt: 0,
      ktr_yo: 0, ktr_om: 0, ktr_os: 0, ktr_yt: 0,
      tk_yo: 0, tk_om: 0, tk_os: 0, tk_yt: 0,
      ib_yo: 0, ib_om: 0, ib_os: 0, ib_yt: 0,
      bb_yo: 0, bb_om: 0, bb_os: 0, bb_yt: 0,
      pb_p: 0, pb_s: 0, f_plg: 0, f_rk: 0, f_ra: 0, f_rb: 0, apk_plg: 0, apk_botol: 0
    };
    db.transactions.push(tx);
  } else {
    if (tot_yo !== undefined) tx.tot_yo = Number(tot_yo);
    if (tot_om !== undefined) tx.tot_om = Number(tot_om);
    if (tot_os !== undefined) tx.tot_os = Number(tot_os);
    if (tot_yt !== undefined) tx.tot_yt = Number(tot_yt);
    if (plan_yo !== undefined) tx.plan_yo = Number(plan_yo);
    if (plan_om !== undefined) tx.plan_om = Number(plan_om);
    if (plan_os !== undefined) tx.plan_os = Number(plan_os);
    if (plan_yt !== undefined) tx.plan_yt = Number(plan_yt);
  }

  await saveData(db);
  triggerBkMasterSync(db, { bulan: String(tanggal).slice(0, 7), oleh: "auto_realisasi" });
  res.json({ ok: true, transaction: tx });
});


// Kirim Rekap Bulanan ke DP1
app.post("/api/sendToDP1", async (req, res) => {
  const db = loadData();
  const ylList = db.ylList || INITIAL_YL_LIST;
  const summary: any[] = [];

  ylList.forEach((yl: any) => {
    const area = yl.area;
    const name = yl.nama;
    const ylTxs = (db.transactions || []).filter((t: any) => t.nama === name || (t.nama && String(t.nama).startsWith(area)));

    let yo = 0, om = 0, os = 0, yt = 0;
    ylTxs.forEach((t: any) => {
      yo += t.tot_yo || 0;
      om += t.tot_om || 0;
      os += t.tot_os || 0;
      yt += t.tot_yt || 0;
    });

    summary.push({
      area,
      nama: name,
      yo,
      om,
      os,
      yt,
      total: yo + om + os + yt
    });
  });

  if (db.scriptUrl) {
    await callProxy("sendToDP1", { summary }, "POST").catch(e => console.error("Error sending to DP1 proxy:", e));
  }

  res.json({
    ok: true,
    timestamp: new Date().toLocaleString("id-ID"),
    message: "Rekap bulanan per YL per item berhasil dikirim ke DP1!",
    exportedCount: summary.length,
    summary
  });
});

app.post("/api/saveTransaction", async (req, res) => {
  const data = req.body;
  const db = loadData();

  if (!db.transactions) db.transactions = [];
  
  // Check if data already exists for this date and YL in local database
  const existingTx = db.transactions.find((t: any) => t.tanggal === data.tanggal && t.nama === data.nama);
  if (existingTx && !data.allowOverwrite) {
    return res.status(400).json({
      ok: false,
      alreadyExists: true,
      error: `Data penjualan untuk tanggal ${data.tanggal} sudah ada di sheet! Tidak dapat disimpan ulang.`
    });
  }

  const idx = db.transactions.findIndex((t: any) => t.tanggal === data.tanggal && t.nama === data.nama);
  if (idx !== -1) {
    db.transactions[idx] = data;
  } else {
    db.transactions.push(data);
  }

  await saveData(db);
  res.json({ ok: true });
});

// GET /api/getLhppPdm - Get saved LHPP PDM data for specified month & day, plus previous day's PDM Hari Ini
app.get("/api/getLhppPdm", async (req, res) => {
  await refreshFromSupabaseIfStale(1000);
  const db = loadData();
  const month = req.query.month ? String(req.query.month) : new Date().toISOString().slice(0, 7);
  const day = req.query.day ? parseInt(String(req.query.day), 10) : new Date().getDate();
  const dayPadded = String(day).padStart(2, "0");
  const dateKey = req.query.tanggal ? String(req.query.tanggal) : `${month}-${dayPadded}`;

  if (!db.lhppPdm) db.lhppPdm = {};
  if (!db.lhppPdmYlm) db.lhppPdmYlm = {};

  // Find previous saved day's pdmHariIni to populate PDM Sebelum (termasuk saat berganti bulan)
  let prevPdmMap: Record<string, { yo: number; om: number; os: number; yt: number }> = {};
  let prevSourceDate: string | null = null;

  // Dapatkan seluruh tanggal yang pernah tersimpan di lhppPdm sebelum tanggal saat ini (< dateKey)
  // Diurutkan secara descending (terbaru ke terlama)
  const allSavedDates = Object.keys(db.lhppPdm)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k < dateKey && Object.keys(db.lhppPdm[k] || {}).length > 0)
    .sort()
    .reverse();

  if (allSavedDates.length > 0) {
    // Tanggal transaksi terdekat sebelum tanggal aktif adalah sumber tunggal acuan PDM Sebelumnya
    prevSourceDate = allSavedDates[0];
    const prevDayData = db.lhppPdm[prevSourceDate] || {};

    // Masukkan pdmHariIni dari tanggal kemarin untuk semua YL yang tercatat kemarin
    Object.keys(prevDayData).forEach((k) => {
      const entry = prevDayData[k];
      if (entry && entry.pdmHariIni) {
        const pdm = {
          yo: Number(entry.pdmHariIni.yo || 0),
          om: Number(entry.pdmHariIni.om || 0),
          os: Number(entry.pdmHariIni.os || 0),
          yt: Number(entry.pdmHariIni.yt || 0)
        };
        prevPdmMap[k] = pdm;
        const cleanK = cleanYlName(k);
        if (cleanK) prevPdmMap[cleanK] = pdm;
      }
    });

    // Fallback HANYA untuk YL yang sama sekali belum terdaftar di hari kemarin (misal baru aktif),
    // telusuri mundur ke hari-hari lebih awal
    for (let i = 1; i < allSavedDates.length; i++) {
      const olderDate = allSavedDates[i];
      const olderData = db.lhppPdm[olderDate] || {};
      Object.keys(olderData).forEach((k) => {
        const cleanK = cleanYlName(k);
        const hasKey = prevPdmMap[k] || (cleanK && prevPdmMap[cleanK]);
        if (!hasKey && olderData[k]?.pdmHariIni) {
          const pdm = {
            yo: Number(olderData[k].pdmHariIni.yo || 0),
            om: Number(olderData[k].pdmHariIni.om || 0),
            os: Number(olderData[k].pdmHariIni.os || 0),
            yt: Number(olderData[k].pdmHariIni.yt || 0)
          };
          prevPdmMap[k] = pdm;
          if (cleanK) prevPdmMap[cleanK] = pdm;
        }
      });
    }
  }

  const currentPdm = db.lhppPdm[dateKey] || null;
  const currentPdmYlm = db.lhppPdmYlm[dateKey] || { yo: 0, om: 0, os: 0, yt: 0 };

  res.json({
    ok: true,
    tanggal: dateKey,
    month,
    day,
    pdmYlm: currentPdmYlm,
    rowsData: currentPdm,
    prevPdmMap,
    prevSourceDate,
    // Draf bersama lintas perangkat (ikut di respons yg sama -> tidak ada request tambahan)
    draft: (db.lhppDraft && db.lhppDraft[dateKey]) || null
  });
});

// POST /api/saveLhppDraft - Simpan draf LHPP (belum resmi) supaya bisa dibuka di HP/tab lain.
// Hemat egress: dilewati kalau isi sama persis, hanya 1 draf per tanggal, maks 5 tanggal terbaru.
app.post("/api/saveLhppDraft", async (req, res) => {
  try {
    const { tanggal, month, day, rows, summary, savedAt, deviceId } = req.body || {};
    const dateKey = tanggal || `${month}-${String(day || 1).padStart(2, "0")}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(rows)) {
      return res.status(400).json({ ok: false, error: "Data draf tidak valid" });
    }
    const db = loadData();
    if (!db.lhppDraft) db.lhppDraft = {};
    const next = {
      rows,
      summary: summary || null,
      savedAt: savedAt || new Date().toISOString(),
      deviceId: String(deviceId || "")
    };
    const prev = db.lhppDraft[dateKey];
    if (prev && JSON.stringify(prev.rows) === JSON.stringify(next.rows) &&
        JSON.stringify(prev.summary) === JSON.stringify(next.summary)) {
      return res.json({ ok: true, unchanged: true });
    }
    db.lhppDraft[dateKey] = next;
    const keys = Object.keys(db.lhppDraft).sort((a, b) =>
      String(db.lhppDraft[a]?.savedAt || "").localeCompare(String(db.lhppDraft[b]?.savedAt || "")));
    while (keys.length > 5) delete db.lhppDraft[keys.shift() as string];
    await saveData(db);
    res.json({ ok: true });
  } catch (err: any) {
    console.error("Error in saveLhppDraft:", err);
    res.status(500).json({ ok: false, error: err?.message || "Gagal menyimpan draf" });
  }
});

// POST /api/deleteLhppDraft - Buang draf satu tanggal
app.post("/api/deleteLhppDraft", async (req, res) => {
  try {
    const { tanggal, month, day } = req.body || {};
    const dateKey = tanggal || `${month}-${String(day || 1).padStart(2, "0")}`;
    const db = loadData();
    if (!db.lhppDraft) db.lhppDraft = {};
    db.lhppDraft[dateKey] = { rows: null, summary: null, clearedAt: new Date().toISOString() };
    await saveData(db);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err?.message || "Gagal membuang draf" });
  }
});

// POST /api/saveLhppPdm - Save LHPP PDM data and patch transactions (tot_* and bb_*)
app.post("/api/saveLhppPdm", async (req, res) => {
  try {
    const { month, day, tanggal, summary, rows } = req.body;
    const db = loadData();

    if (!db.lhppPdm) db.lhppPdm = {};
    if (!db.lhppPdmYlm) db.lhppPdmYlm = {};
    if (!db.transactions) db.transactions = [];

    const dayPadded = String(day || 1).padStart(2, "0");
    const dateKey = tanggal || `${month}-${dayPadded}`;

    // 1. Save summary (PDM YLM)
    if (summary && summary.pdmYlm) {
      db.lhppPdmYlm[dateKey] = {
        yo: Number(summary.pdmYlm.yo || 0),
        om: Number(summary.pdmYlm.om || 0),
        os: Number(summary.pdmYlm.os || 0),
        yt: Number(summary.pdmYlm.yt || 0),
      };
    }

    const dayNum = Number(day || String(dateKey).slice(8, 10) || 1);
    const dayStr = String(dayNum);
    const stampNow = Date.now();

    // 2. Save PDM per YL & patch db.transactions
    if (!db.lhppPdm[dateKey]) db.lhppPdm[dateKey] = {};

    if (Array.isArray(rows)) {
      rows.forEach((r: any) => {
        const areaKey = r.area || "";
        const cleanName = cleanYlName(r.nama || "");
        const ylKey = areaKey || cleanName;

        if (!ylKey) return;

        const pdmSebelum = {
          yo: Number(r.pdmSebelum?.yo || 0),
          om: Number(r.pdmSebelum?.om || 0),
          os: Number(r.pdmSebelum?.os || 0),
          yt: Number(r.pdmSebelum?.yt || 0),
        };
        const bb = {
          yo: Number(r.bb?.yo || 0),
          om: Number(r.bb?.om || 0),
          os: Number(r.bb?.os || 0),
          yt: Number(r.bb?.yt || 0),
        };
        const pdmHariIni = {
          yo: Number(r.pdmHariIni?.yo || 0),
          om: Number(r.pdmHariIni?.om || 0),
          os: Number(r.pdmHariIni?.os || 0),
          yt: Number(r.pdmHariIni?.yt || 0),
        };

        // Store in db.lhppPdm
        const entryData = { pdmSebelum, bb, pdmHariIni, isManualPdmSebelum: !!r.isManualPdmSebelum, pdmUpdatedAt: stampNow };
        db.lhppPdm[dateKey][ylKey] = entryData;
        if (areaKey && cleanName) {
          db.lhppPdm[dateKey][cleanName] = entryData;
        }

        // Terjual = PDM Sebelum - BB (dibatasi minimal 0)
        const tot_yo = Math.max(0, pdmSebelum.yo - bb.yo);
        const tot_om = Math.max(0, pdmSebelum.om - bb.om);
        const tot_os = Math.max(0, pdmSebelum.os - bb.os);
        const tot_yt = Math.max(0, pdmSebelum.yt - bb.yt);

        // Find transaction matching dateKey and YL (exact month-day match to avoid cross-month collision)
        const exactDate = `${month}-${dayPadded}`;
        const txIdx = db.transactions.findIndex((t: any) => {
          const matchDate = t.tanggal === dateKey || t.tanggal === exactDate;
          const matchYl = (areaKey && (t.area === areaKey || t.nama?.startsWith(areaKey))) ||
                          (cleanName && cleanYlName(t.nama || "") === cleanName) ||
                          (r.nama && t.nama === r.nama);
          return matchDate && matchYl;
        });

        if (txIdx !== -1) {
          // Merge / Patch ONLY tot_* and bb_* fields without modifying other fields
          db.transactions[txIdx].tot_yo = tot_yo;
          db.transactions[txIdx].tot_om = tot_om;
          db.transactions[txIdx].tot_os = tot_os;
          db.transactions[txIdx].tot_yt = tot_yt;

          db.transactions[txIdx].bb_yo = bb.yo;
          db.transactions[txIdx].bb_om = bb.om;
          db.transactions[txIdx].bb_os = bb.os;
          db.transactions[txIdx].bb_yt = bb.yt;
          if (areaKey && !db.transactions[txIdx].area) {
            db.transactions[txIdx].area = areaKey;
          }
        } else {
          // Create new record with tot_* and bb_* filled, others default 0
          const fullYlName = (areaKey && r.nama && !r.nama.startsWith(areaKey)) ? `${areaKey} - ${cleanName}` : (r.nama || "");
          db.transactions.push({
            tanggal: dateKey,
            nama: fullYlName,
            area: areaKey || "",
            tot_yo,
            tot_om,
            tot_os,
            tot_yt,
            bb_yo: bb.yo,
            bb_om: bb.om,
            bb_os: bb.os,
            bb_yt: bb.yt,
            rmh_yo: 0, rmh_om: 0, rmh_os: 0, rmh_yt: 0,
            psr_yo: 0, psr_om: 0, psr_os: 0, psr_yt: 0,
            skh_yo: 0, skh_om: 0, skh_os: 0, skh_yt: 0,
            ktr_yo: 0, ktr_om: 0, ktr_os: 0, ktr_yt: 0,
            tk_yo: 0, tk_om: 0, tk_os: 0, tk_yt: 0,
            ib_yo: 0, ib_om: 0, ib_os: 0, ib_yt: 0,
            pb_p: 0, pb_s: 0, f_plg: 0, f_rk: 0, f_ra: 0, f_rb: 0,
            apk_plg: 0, apk_botol: 0
          });
        }

        // --- NEW: Patch db.breakdownRealisasi so it appears in BD & Realisasi grid ---
        if (areaKey) {
          if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
          if (!db.breakdownRealisasi[month]) db.breakdownRealisasi[month] = {};
          if (!db.breakdownRealisasi[month][areaKey]) {
            db.breakdownRealisasi[month][areaKey] = { days: {}, pembagiTanggal: 25 };
          }
          if (!db.breakdownRealisasi[month][areaKey].days) {
            db.breakdownRealisasi[month][areaKey].days = {};
          }
          db.breakdownRealisasi[month][areaKey].days[dayStr] = {
            yo: tot_yo,
            om: tot_om,
            os: tot_os,
            yt: tot_yt
          };

          // Patch juga db.breakdownPlan untuk tanggal terealisasi ini
          if (db.breakdownPlan && db.breakdownPlan[month]) {
            if (!db.breakdownPlan[month][areaKey]) {
              db.breakdownPlan[month][areaKey] = { days: {}, pembagiTanggal: 25 };
            }
            if (!db.breakdownPlan[month][areaKey].days) {
              db.breakdownPlan[month][areaKey].days = {};
            }
            db.breakdownPlan[month][areaKey].days[dayStr] = {
              yo: tot_yo,
              om: tot_om,
              os: tot_os,
              yt: tot_yt
            };
          }

        }
      });
    }

    // 3. Cascade update PDM Sebelumnya ke tanggal transaksi berikutnya yang sudah tercatat
    const allFutureDates = Object.keys(db.lhppPdm)
      .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k > dateKey && Object.keys(db.lhppPdm[k] || {}).length > 0)
      .sort();

    if (allFutureDates.length > 0) {
      const nextDateKey = allFutureDates[0];
      const nextDayData = db.lhppPdm[nextDateKey];
      const nextMonth = nextDateKey.slice(0, 7);
      const nextDayStr = String(Number(nextDateKey.slice(8, 10)));
      if (nextDayData && Array.isArray(rows)) {
        rows.forEach((r: any) => {
          const areaKey = r.area || "";
          const cleanName = cleanYlName(r.nama || "");
          const ylKey = areaKey || cleanName;
          if (!ylKey) return;

          const existingNext = nextDayData[ylKey] || (areaKey && nextDayData[areaKey]) || (cleanName && nextDayData[cleanName]);
          if (existingNext && !existingNext.isManualPdmSebelum) {
            const newPdmSebelum = {
              yo: Number(r.pdmHariIni?.yo || 0),
              om: Number(r.pdmHariIni?.om || 0),
              os: Number(r.pdmHariIni?.os || 0),
              yt: Number(r.pdmHariIni?.yt || 0),
            };
            existingNext.pdmSebelum = { ...newPdmSebelum };
            if (areaKey && nextDayData[areaKey]) nextDayData[areaKey].pdmSebelum = { ...newPdmSebelum };
            if (cleanName && nextDayData[cleanName]) nextDayData[cleanName].pdmSebelum = { ...newPdmSebelum };

            // Recalculate transaksi untuk tanggal berikutnya
            const nextTotYo = Math.max(0, newPdmSebelum.yo - Number(existingNext.bb?.yo || 0));
            const nextTotOm = Math.max(0, newPdmSebelum.om - Number(existingNext.bb?.om || 0));
            const nextTotOs = Math.max(0, newPdmSebelum.os - Number(existingNext.bb?.os || 0));
            const nextTotYt = Math.max(0, newPdmSebelum.yt - Number(existingNext.bb?.yt || 0));

            const nextTxIdx = db.transactions.findIndex((t: any) => {
              const matchDate = t.tanggal === nextDateKey;
              const matchYl = (areaKey && (t.area === areaKey || t.nama?.startsWith(areaKey))) ||
                              (cleanName && cleanYlName(t.nama || "") === cleanName);
              return matchDate && matchYl;
            });
            if (nextTxIdx !== -1) {
              db.transactions[nextTxIdx].tot_yo = nextTotYo;
              db.transactions[nextTxIdx].tot_om = nextTotOm;
              db.transactions[nextTxIdx].tot_os = nextTotOs;
              db.transactions[nextTxIdx].tot_yt = nextTotYt;
            }

            if (areaKey) {
              if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
              if (!db.breakdownRealisasi[nextMonth]) db.breakdownRealisasi[nextMonth] = {};
              if (!db.breakdownRealisasi[nextMonth][areaKey]) {
                db.breakdownRealisasi[nextMonth][areaKey] = { days: {}, pembagiTanggal: 25 };
              }
              if (!db.breakdownRealisasi[nextMonth][areaKey].days) {
                db.breakdownRealisasi[nextMonth][areaKey].days = {};
              }
              db.breakdownRealisasi[nextMonth][areaKey].days[nextDayStr] = {
                yo: nextTotYo,
                om: nextTotOm,
                os: nextTotOs,
                yt: nextTotYt,
              };

              if (db.breakdownPlan && db.breakdownPlan[nextMonth]) {
                if (!db.breakdownPlan[nextMonth][areaKey]) {
                  db.breakdownPlan[nextMonth][areaKey] = { days: {}, pembagiTanggal: 25 };
                }
                if (!db.breakdownPlan[nextMonth][areaKey].days) {
                  db.breakdownPlan[nextMonth][areaKey].days = {};
                }
                db.breakdownPlan[nextMonth][areaKey].days[nextDayStr] = {
                  yo: nextTotYo,
                  om: nextTotOm,
                  os: nextTotOs,
                  yt: nextTotYt,
                };
              }
            }
          }
        });
      }
    }

    // 4. Masukkan PDM Hari Ini tanggal D ke Breakdown Plan pada tanggal kunjungan berikutnya setelah D
    // (hanya Breakdown Plan, bukan Realisasi; lewati bila tanggal target sudah terealisasi).
    if (Array.isArray(rows) && rows.length > 0) {
      const resolveJadwal = await resolveJadwalByAreaForDb(db);
      for (const r of rows) {
        const areaKey = r?.area || "";
        const cleanName = cleanYlName(r?.nama || "");
        if (!areaKey) continue;
        const jadwal = await resolveJadwal(areaKey, cleanName);
        applyPdmHariIniToNextVisitBreakdown(db, {
          dateKey,
          areaKey,
          cleanName,
          pdmHariIni: r.pdmHariIni,
          jadwal,
          stampNow,
          forceOverwrite: true,
        });
      }
    }

    cleanEmptyTransactions(db);

    // Simpan penuh (ada summary) = draf tanggal ini sudah resmi -> buang draf bersama
    // (diganti penanda kecil "clearedAt" agar draf lama di perangkat lain tidak hidup lagi)
    if (summary) {
      if (!db.lhppDraft) db.lhppDraft = {};
      db.lhppDraft[dateKey] = { rows: null, summary: null, clearedAt: new Date().toISOString() };
    }

    await saveData(db);
    const currentWibYm = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
    const dateMonth = String(dateKey).slice(0, 7);
    triggerBkMasterSync(db, {
      bulan: dateMonth >= currentWibYm ? dateMonth : currentWibYm,
      areas: Array.isArray(rows) ? rows.map((r: any) => r?.area).filter(Boolean) : undefined,
      oleh: "auto_lhpp",
    });

    res.json({ ok: true, message: "✅ Data LHPP tersimpan & tersambung ke Realisasi" });
  } catch (err: any) {
    console.error("Error in saveLhppPdm:", err);
    res.status(500).json({ ok: false, error: err?.message || "Gagal menyimpan data LHPP" });
  }
});

// POST /api/deleteLhppPdm - Delete LHPP PDM data and clean associated transactions & Realisasi
app.post("/api/deleteLhppPdm", async (req, res) => {
  try {
    const { month, day, tanggal } = req.body;
    const db = loadData();

    const dayNum = Number(day || 1);
    const dayPadded = String(dayNum).padStart(2, "0");
    const dateKey = tanggal || `${month}-${dayPadded}`;
    const dayStr = String(dayNum);

    // 1. Delete from db.lhppPdm & db.lhppPdmYlm & db.lhppRealisasi
    if (db.lhppPdm) {
      delete db.lhppPdm[dateKey];
      delete db.lhppPdm[`${month}-${dayStr}`];
    }
    if (db.lhppPdmYlm) {
      delete db.lhppPdmYlm[dateKey];
      delete db.lhppPdmYlm[`${month}-${dayStr}`];
    }
    if (!db.lhppDraft) db.lhppDraft = {};
    db.lhppDraft[dateKey] = { rows: null, summary: null, clearedAt: new Date().toISOString() };
    if (db.lhppRealisasi) {
      delete db.lhppRealisasi[dateKey];
      delete db.lhppRealisasi[`${month}-${dayStr}`];
    }

    // 2. Clear tot_* and bb_* from db.transactions for this date, then cleanEmptyTransactions
    if (db.transactions && Array.isArray(db.transactions)) {
      db.transactions.forEach((t: any) => {
        const isMatch = t.tanggal === dateKey ||
                        t.tanggal === `${month}-${dayPadded}` ||
                        t.tanggal === `${month}-${dayStr}` ||
                        (t.tanggal && t.tanggal.startsWith(`${month}-`) && t.tanggal.endsWith(`-${dayPadded}`));
        if (isMatch) {
          t.tot_yo = 0;
          t.tot_om = 0;
          t.tot_os = 0;
          t.tot_yt = 0;
          t.bb_yo = 0;
          t.bb_om = 0;
          t.bb_os = 0;
          t.bb_yt = 0;
        }
      });
    }

    // 3. Clear db.breakdownRealisasi for this month and day
    if (db.breakdownRealisasi && db.breakdownRealisasi[month]) {
      Object.keys(db.breakdownRealisasi[month]).forEach((areaKey) => {
        const areaData = db.breakdownRealisasi[month][areaKey];
        if (areaData && areaData.days) {
          if (areaData.days[dayStr]) {
            delete areaData.days[dayStr];
          }
          if (areaData.days[dayPadded]) {
            delete areaData.days[dayPadded];
          }
        }
      });
    }

    cleanEmptyTransactions(db);

    await saveData(db);
    const currentWibYm = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
    const delMonth = String(dateKey).slice(0, 7);
    triggerBkMasterSync(db, {
      bulan: delMonth >= currentWibYm ? delMonth : currentWibYm,
      oleh: "auto_lhpp_delete",
    });

    res.json({ ok: true, message: `✅ Data LHPP dan transaksi tanggal ${dateKey} berhasil dihapus.` });
  } catch (err: any) {
    console.error("Error in deleteLhppPdm:", err);
    res.status(500).json({ ok: false, error: err?.message || "Gagal menghapus data LHPP" });
  }
});

// Cache memory untuk breakdownRealisasi dari arsip Supabase (menghemat egress dan mempercepat respon)
const archiveBreakdownCache = new Map<string, any>();

async function getMonthBreakdownRealisasiMap(db: any, monthKey: string): Promise<any> {
  // 1. Cek di memori db.breakdownRealisasi
  if (db.breakdownRealisasi && db.breakdownRealisasi[monthKey] && Object.keys(db.breakdownRealisasi[monthKey]).length > 0) {
    return db.breakdownRealisasi[monthKey];
  }
  // 2. Cek di archiveBreakdownCache
  if (archiveBreakdownCache.has(monthKey)) {
    return archiveBreakdownCache.get(monthKey);
  }
  // 3. Cek di Supabase app_store
  if (supabase) {
    try {
      const { data: arcRow } = await (supabase.from("app_store") as any)
        .select("data")
        .eq("key", `monthly_archive_${monthKey}`)
        .maybeSingle();
      if (arcRow && arcRow.data && arcRow.data.breakdownRealisasiMap) {
        archiveBreakdownCache.set(monthKey, arcRow.data.breakdownRealisasiMap);
        if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
        if (!db.breakdownRealisasi[monthKey]) db.breakdownRealisasi[monthKey] = arcRow.data.breakdownRealisasiMap;
        return arcRow.data.breakdownRealisasiMap;
      }
      const { data: bdRow } = await (supabase.from("app_store") as any)
        .select("data")
        .eq("key", `bd_realisasi_${monthKey}`)
        .maybeSingle();
      if (bdRow && bdRow.data) {
        archiveBreakdownCache.set(monthKey, bdRow.data);
        if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
        if (!db.breakdownRealisasi[monthKey]) db.breakdownRealisasi[monthKey] = bdRow.data;
        return bdRow.data;
      }
    } catch (err) {
      console.warn(`[Supabase] Gagal mengambil arsip breakdown untuk ${monthKey}:`, err);
    }
  }
  return {};
}

function getSalesForDate(
  monthMaps: Record<string, any>,
  monthKey: string,
  day: number,
  area: string,
  ylName: string,
  dateStr: string,
  transactions: any[]
): number {
  const mMap = monthMaps[monthKey];
  if (mMap && mMap[area] && mMap[area].days && mMap[area].days[String(day)]) {
    const dx = mMap[area].days[String(day)];
    const val = (dx.yo || 0) + (dx.om || 0) + (dx.os || 0) + (dx.yt || 0);
    if (val > 0) return val;
  }
  if (Array.isArray(transactions)) {
    const tx = transactions.find((t: any) =>
      t.tanggal === dateStr && (
        t.nama === ylName ||
        (area && t.area && String(t.area) === String(area)) ||
        (area && t.nama && t.nama.startsWith(area))
      )
    );
    if (tx) {
      const val = (tx.tot_yo || 0) + (tx.tot_om || 0) + (tx.tot_os || 0) + (tx.tot_yt || 0);
      if (val > 0) return val;
    }
  }
  return 0;
}

function getCumulativeDailyAverage(
  monthMaps: Record<string, any>,
  monthKey: string,
  targetDay: number,
  area: string,
  ylName: string,
  transactions: any[]
): number {
  if (targetDay <= 0) return 0;
  let cumSales = 0;
  for (let d = 1; d <= targetDay; d++) {
    const dayStr = `${monthKey}-${String(d).padStart(2, "0")}`;
    const sales = getSalesForDate(monthMaps, monthKey, d, area, ylName, dayStr, transactions);
    cumSales += sales;
  }
  if (cumSales === 0) return 0;
  return Math.round(cumSales / targetDay);
}

// 6. Evaluasi Harian
app.get("/api/getEvaluasi", async (req, res) => {
  const { month } = req.query;
  const db = loadData();
  const currentMonth = (month as string) || new Date().toISOString().substring(0, 7);
  const ylList = db.ylList || INITIAL_YL_LIST;
  const names = ylList.map((y: any) => y.nama);

  // Hitung bulan sebelumnya jika rentang minggu berjalan melintasi batas bulan
  const [yStr, mStr] = currentMonth.split("-");
  const yNum = parseInt(yStr, 10);
  const mNum = parseInt(mStr, 10);
  const prevMonthKey = mNum === 1
    ? `${yNum - 1}-12`
    : `${yNum}-${String(mNum - 1).padStart(2, "0")}`;
  const prevMonthDaysCount = new Date(yNum, mNum - 1, 0).getDate() || 31;

  const [currentMonthMap, prevMonthMap] = await Promise.all([
    getMonthBreakdownRealisasiMap(db, currentMonth),
    getMonthBreakdownRealisasiMap(db, prevMonthKey)
  ]);

  const breakdownRealisasiMonth = (db.breakdownRealisasi && db.breakdownRealisasi[currentMonth]) || currentMonthMap || {};
  const monthMaps: Record<string, any> = {
    [currentMonth]: breakdownRealisasiMonth,
    [prevMonthKey]: prevMonthMap || {}
  };

  const isBkMonth = currentMonth >= BK_CUTOFF_MONTH;
  const targetDatesByArea: Record<string, string> = {};
  if (isBkMonth) {
    Object.keys(breakdownRealisasiMonth || {}).forEach((aKey) => {
      const pDay = Number(breakdownRealisasiMonth[aKey]?.pembagiTanggal);
      if (pDay > 0) {
        targetDatesByArea[aKey] = `${currentMonth}-${String(pDay).padStart(2, "0")}`;
      }
    });
  }
  const bkMetrics = isBkMonth
    ? await getBkMonthMetricsSafe(currentMonth, { targetDatesByArea, targetDateStr: `${currentMonth}-15` })
    : null;
  const dashboard = getCachedDashboardDP1(db, currentMonth, bkMetrics);

  const normAreaDigitsServer = (v: any) => {
    const d = String(v ?? "").replace(/\D/g, "");
    return d ? d.slice(-2).padStart(2, "0") : "";
  };

  const tableData = names.map(name => {
    const ylItem = ylList.find((y: any) => y.nama === name);
    const area = ylItem ? ylItem.area : areaPrefix(name);
    const yl = pickByArea(dashboard.perYL, area) || { yo:0, om:0, os:0, yt:0, akumulasi:0, bbYL:0, rata2:0 };
    const ylTxs = db.transactions.filter((t: any) => (t.nama === name || (area && t.area && sameArea(t.area, area)) || (area && t.nama && sameArea(areaFromName(t.nama), area))) && t.tanggal && t.tanggal.startsWith(currentMonth));

    const areaData = breakdownRealisasiMonth[area];
    const pembagi = areaData && areaData.pembagiTanggal > 0 ? Number(areaData.pembagiTanggal) : 15;

    // Hari ini is date = pembagi
    const hariIniDateStr = currentMonth + "-" + String(pembagi).padStart(2, '0');
    let latestTx = ylTxs.find((t: any) => t.tanggal === hariIniDateStr) || {};

    // Rata2 Minggu Ini = Kumulatif rata-rata pada posisi tanggal pembagi saat ini
    const rataMingguIni = Math.trunc(yl.rata2) || getCumulativeDailyAverage(monthMaps, currentMonth, pembagi, area, name, db.transactions);

    // Rata2 Minggu Lalu = Kumulatif rata-rata pada posisi 7 hari kalender sebelumnya
    let rataMingguLalu = 0;
    if (pembagi > 7) {
      rataMingguLalu = getCumulativeDailyAverage(monthMaps, currentMonth, pembagi - 7, area, name, db.transactions);
    } else {
      const prevTargetDay = prevMonthDaysCount - (7 - pembagi);
      rataMingguLalu = getCumulativeDailyAverage(monthMaps, prevMonthKey, prevTargetDay, area, name, db.transactions);
    }

    // Baseline fallback dinamis dari target/rata2 bulan lalu milik YL ini jika data arsip belum ada
    if (rataMingguLalu === 0) {
      const tgtObj = db.targetYL?.[`${area}_${prevMonthKey}`] || db.targetYL?.[`${area}_${currentMonth}`] || db.targetYL?.[area];
      rataMingguLalu = Math.trunc(tgtObj?.bln_lalu || tgtObj?.target || yl.rata2 || 0);
    }

    const dayData = (areaData && areaData.days && areaData.days[String(pembagi)]) || {};
    const mainYo = (dayData.yo !== undefined && dayData.yo !== null && dayData.yo > 0) ? dayData.yo : (latestTx.tot_yo || 0);
    const mainOm = (dayData.om !== undefined && dayData.om !== null && dayData.om > 0) ? dayData.om : (latestTx.tot_om || 0);
    const mainOs = (dayData.os !== undefined && dayData.os !== null && dayData.os > 0) ? dayData.os : (latestTx.tot_os || 0);
    const mainYt = (dayData.yt !== undefined && dayData.yt !== null && dayData.yt > 0) ? dayData.yt : (latestTx.tot_yt || 0);
    const todayAll = mainYo + mainOm + mainOs + mainYt;

    const vsMingguLaluPct = rataMingguLalu > 0 ? Math.trunc((rataMingguIni / rataMingguLalu) * 100) : 0;

    const areaDigits = normAreaDigitsServer(area);
    const bkEval = isBkMonth && bkMetrics?.perYlEval
      ? (bkMetrics.perYlEval[area] ||
         (areaDigits && bkMetrics.perYlEval[areaDigits]) ||
         (ylItem?.kodeYl && bkMetrics.perYlEval[ylItem.kodeYl]) ||
         bkMetrics.perYlEval[`name:${cleanYlName(name).toLowerCase()}`] ||
         null)
      : null;

    // Bulan BK: PLG/RB/PB/sampah/sektor HANYA dari BK. Bila YL belum punya data BK, tampil 0
    // (bukan angka input manual lama yang menyesatkan). Fallback ke transaksi hanya bila
    // metrik BK gagal dihitung server (bkMetrics null).
    const bkMonthOnly = Boolean(isBkMonth && bkMetrics && bkMetrics.perYlEval);
    const useBkEval = bkMonthOnly;
    const bkEvalSafe: any = bkEval || {
      hasBkData: false, rumahHariIni: 0, rumahAkm: 0, allSektorAkm: 0, plg: 0, rb: 0,
      pbPagi: 0, pbSore: 0, pbAkm: 0, sampahHariIni: 0, sampahAkm: 0,
    };

    const txRumahHariIni = (latestTx.rmh_yo||0) + (latestTx.rmh_om||0) + (latestTx.rmh_os||0) + (latestTx.rmh_yt||0);
    const txRumahAkm = ylTxs.reduce((sum: number, t: any) => sum + (t.rmh_yo||0) + (t.rmh_om||0) + (t.rmh_os||0) + (t.rmh_yt||0), 0);
    const txAllAkmSektor = ylTxs.reduce((sum: number, t: any) => sum +
      ((t.rmh_yo||0) + (t.rmh_om||0) + (t.rmh_os||0) + (t.rmh_yt||0)) +
      ((t.psr_yo||0) + (t.psr_om||0) + (t.psr_os||0) + (t.psr_yt||0)) +
      ((t.skh_yo||0) + (t.skh_om||0) + (t.skh_os||0) + (t.skh_yt||0)) +
      ((t.ktr_yo||0) + (t.ktr_om||0) + (t.ktr_os||0) + (t.ktr_yt||0)) +
      ((t.tk_yo||0)  + (t.tk_om||0)  + (t.tk_os||0)  + (t.tk_yt||0)) +
      ((t.ib_yo||0)  + (t.ib_om||0)  + (t.ib_os||0)  + (t.ib_yt||0)), 0);

    const rumahHariIni = useBkEval ? bkEvalSafe.rumahHariIni : txRumahHariIni;
    const rumahAkm = useBkEval ? bkEvalSafe.rumahAkm : txRumahAkm;
    const allAkmSektor = useBkEval ? bkEvalSafe.allSektorAkm : txAllAkmSektor;
    // Bulan BK: % Rumah = rumah akumulasi (per siklus PDM) / akumulasi penjualan Realisasi, sama dengan Evaluasi di BK
    // dan baris TOTAL. Selain itu tetap rumus lama.
    const persenRumah = useBkEval
      ? (yl.akumulasi > 0 ? Math.trunc((rumahAkm / yl.akumulasi) * 100) : 0)
      : (allAkmSektor > 0 ? Math.trunc((rumahAkm / allAkmSektor) * 100) : 0);

    // RB vs PLG
    const plg = useBkEval ? bkEvalSafe.plg : (Number(latestTx.f_plg) || 0);
    const rb = useBkEval ? bkEvalSafe.rb : (Number(latestTx.f_rb) || 0);
    const persenRbPlg = plg > 0 ? Math.trunc((rb / plg) * 100) : 0;

    // Propaganda / PB
    const pbPagi = useBkEval ? bkEvalSafe.pbPagi : (latestTx.pb_p || 0);
    const pbSore = useBkEval ? bkEvalSafe.pbSore : (latestTx.pb_s || 0);
    const pbAkm = useBkEval ? bkEvalSafe.pbAkm : ylTxs.reduce((sum: number, t: any) => sum + (t.pb_p||0) + (t.pb_s||0), 0);

    // Sampah Botol (gunakan input BK S.ev[d].sb bila sudah diisi; fallback ke transaksi bila 0)
    const txSampahHariIni = latestTx.apk_botol || 0;
    const txSampahAkm = ylTxs.reduce((sum: number, t: any) => sum + (t.apk_botol||0), 0);
    const sampahHariIni = useBkEval ? bkEvalSafe.sampahHariIni : txSampahHariIni;
    const sampahAkm = useBkEval ? bkEvalSafe.sampahAkm : txSampahAkm;
    const vs900 = sampahAkm - 900;
    
    const bbHariIni = (latestTx.bb_yo||0) + (latestTx.bb_om||0) + (latestTx.bb_os||0) + (latestTx.bb_yt||0);
    const bbPersenHariIni = (todayAll + bbHariIni) > 0 ? Math.trunc((bbHariIni / (todayAll + bbHariIni)) * 100) : 0;
    const bbAkm = yl.bbYL || 0;
    const bbPersenAkm = (yl.akumulasi + bbAkm) > 0 ? Math.trunc((bbAkm / (yl.akumulasi + bbAkm)) * 100) : 0;

    return [
      area,
      name,
      rataMingguLalu,
      mainYo,
      mainOm,
      mainOs,
      mainYt,
      todayAll,
      yl.akumulasi,
      yl.yo,
      yl.om,
      yl.os,
      yl.yt,
      Math.trunc(yl.rata2),
      rataMingguIni,
      vsMingguLaluPct,
      rumahHariIni,
      rumahAkm,
      persenRumah,
      plg,
      rb,
      persenRbPlg,
      pbPagi,
      pbSore,
      pbAkm,
      sampahHariIni,
      sampahAkm,
      vs900,
      bbHariIni,
      bbPersenHariIni,
      bbAkm,
      bbPersenAkm
    ];
  });

  const sumRataMingguLalu = tableData.reduce((s: number, r: any) => s + (r[2]||0), 0);
  const sumRataMingguIni = tableData.reduce((s: number, r: any) => s + (r[14]||0), 0);
  const sumVsMingguLalu = sumRataMingguLalu > 0 ? Math.trunc((sumRataMingguIni / sumRataMingguLalu) * 100) : 0;
  
  const totalYo = tableData.reduce((s: number, r: any) => s + (r[9]||0), 0);
  const totalOm = tableData.reduce((s: number, r: any) => s + (r[10]||0), 0);
  const totalOs = tableData.reduce((s: number, r: any) => s + (r[11]||0), 0);
  const totalYt = tableData.reduce((s: number, r: any) => s + (r[12]||0), 0);
  const totalAllAkmSektor = totalYo + totalOm + totalOs + totalYt;
  const sumRumahAkm = tableData.reduce((s: number, r: any) => s + (r[17]||0), 0);
  const sumPersenRumah = totalAllAkmSektor > 0 ? Math.trunc((sumRumahAkm / totalAllAkmSektor) * 100) : 0;
  
  const sumPlg = tableData.reduce((s: number, r: any) => s + (r[19]||0), 0);
  const sumRb = tableData.reduce((s: number, r: any) => s + (r[20]||0), 0);
  const sumPersenRbPlg = sumPlg > 0 ? Math.trunc((sumRb / sumPlg) * 100) : 0;
  
  const sumSampahAkm = tableData.reduce((s: number, r: any) => s + (r[26]||0), 0);
  const sumVs900 = sumSampahAkm - (900 * tableData.length);
  
  const sumTodayAll = tableData.reduce((s: number, r: any) => s + (r[7]||0), 0);
  const sumBbHariIni = tableData.reduce((s: number, r: any) => s + (r[28]||0), 0);
  const sumBbPersenHariIni = (sumTodayAll + sumBbHariIni) > 0 ? Math.trunc((sumBbHariIni / (sumTodayAll + sumBbHariIni)) * 100) : 0;
  
  const sumAkm = tableData.reduce((s: number, r: any) => s + (r[8]||0), 0);
  const sumBbAkm = tableData.reduce((s: number, r: any) => s + (r[30]||0), 0);
  const sumBbPersenAkm = (sumAkm + sumBbAkm) > 0 ? Math.trunc((sumBbAkm / (sumAkm + sumBbAkm)) * 100) : 0;

  const totalRow = [
    "TOTAL", "",
    sumRataMingguLalu,
    tableData.reduce((s: number, r: any) => s + (r[3]||0), 0),
    tableData.reduce((s: number, r: any) => s + (r[4]||0), 0),
    tableData.reduce((s: number, r: any) => s + (r[5]||0), 0),
    tableData.reduce((s: number, r: any) => s + (r[6]||0), 0),
    sumTodayAll,
    sumAkm,
    totalYo,
    totalOm,
    totalOs,
    totalYt,
    tableData.reduce((s: number, r: any) => s + (r[13]||0), 0),
    sumRataMingguIni,
    sumVsMingguLalu,
    tableData.reduce((s: number, r: any) => s + (r[16]||0), 0),
    sumRumahAkm,
    sumPersenRumah,
    sumPlg,
    sumRb,
    sumPersenRbPlg,
    tableData.reduce((s: number, r: any) => s + (r[22]||0), 0),
    tableData.reduce((s: number, r: any) => s + (r[23]||0), 0),
    tableData.reduce((s: number, r: any) => s + (r[24]||0), 0),
    tableData.reduce((s: number, r: any) => s + (r[25]||0), 0),
    sumSampahAkm,
    sumVs900,
    sumBbHariIni,
    sumBbPersenHariIni,
    sumBbAkm,
    sumBbPersenAkm
  ];

  const analisis = tableData.map(r => ({
    area: r[0],
    nama: r[1],
    jualHariIni: r[7],
    rata2BulanBerjalan: r[13],
    vsMingguLaluPct: r[15],
    persenRumah: r[18],
    persenRbVsPlg: r[21],
    propagandaHariIni: r[22] + r[23],
    sampahBotol: r[26],
    bb: r[28],
    akmBb: r[30],
    persenBbAkm: r[31]
  }));

  res.json({
    ok: true,
    evaluasiData: {
      dataRows: tableData,
      totalRow,
      analisis
    }
  });
});

// Evaluasi Harian YL: Rumah, PLG, RB, PB, Sampah per tanggal dari induk BK (sumber sama dengan Evaluasi Manager)
app.get("/api/getBkEvalDaily", async (req, res) => {
  try {
    const month = String(req.query.month || "").trim();
    const area = String(req.query.area || "").trim();
    const name = String(req.query.name || "").trim();
    if (!month || month < BK_CUTOFF_MONTH || !bkAdminHandle || typeof bkAdminHandle.computeDailyEvalForYl !== "function") {
      return res.json({ ok: true, found: false, days: {} });
    }
    const out = await bkAdminHandle.computeDailyEvalForYl(month, { area, name });
    res.json({ ok: true, ...out });
  } catch (err: any) {
    console.warn("[bkEvalDaily] gagal:", err?.message || err);
    res.json({ ok: true, found: false, days: {} });
  }
});

// Rangkuman Evaluasi BK semua YL (harian & mingguan) untuk admin. Hasil berupa angka ringkas.
// Cache 60 detik per bulan di memori server: membuka/menyegarkan berulang tidak membaca ulang seluruh data BK dari Supabase.
const bkTeamEvalCache = new Map<string, { at: number; data: any }>();
app.get("/api/getBkTeamEval", async (req, res) => {
  try {
    const month = String(req.query.month || "").trim();
    if (!/^\d{4}-\d{2}$/.test(month) || month < BK_CUTOFF_MONTH || !bkAdminHandle || typeof bkAdminHandle.computeTeamEval !== "function") {
      return res.json({ ok: true, found: false, yls: [], days: {}, weeks: [] });
    }
    const hit = bkTeamEvalCache.get(month);
    if (hit && Date.now() - hit.at < 60_000) return res.json({ ok: true, ...hit.data });
    const out = await bkAdminHandle.computeTeamEval(month);
    if (bkTeamEvalCache.size > 6) bkTeamEvalCache.clear();
    bkTeamEvalCache.set(month, { at: Date.now(), data: out });
    res.json({ ok: true, ...out });
  } catch (err: any) {
    console.warn("[bkTeamEval] gagal:", err?.message || err);
    res.json({ ok: true, found: false, yls: [], days: {}, weeks: [] });
  }
});

// Cache arsip bulanan di memori server. Isi arsip (satu bulan penuh) besar, sedangkan
// ngecek "berubah atau tidak" cukup baca kolom updated_at (~100 byte). Jadi egress
// Supabase turun drastis: isi arsip hanya diunduh ulang kalau updated_at-nya berubah.
const monthlyArchiveCache = new Map<string, { stamp: string; data: any }>();

app.get("/api/getMonthlyArchive", async (req, res) => {
  try {
    const monthKey = String(req.query.month || "");
    if (!monthKey) return res.status(400).json({ ok: false, error: "Month required" });
    const db = loadData();

    // 1. Cek dari Supabase jika terhubung
    if (supabase) {
      try {
        const arcKey = `monthly_archive_${monthKey}`;
        const { data: metaRow } = await (supabase.from("app_store") as any)
          .select("updated_at")
          .eq("key", arcKey)
          .maybeSingle();
        if (metaRow) {
          const stamp = String(metaRow.updated_at || "");
          const hit = monthlyArchiveCache.get(arcKey);
          if (hit && stamp && hit.stamp === stamp) {
            return res.json({ ok: true, archive: hit.data });
          }
          const { data: arcRow } = await (supabase.from("app_store") as any)
            .select("data")
            .eq("key", arcKey)
            .maybeSingle();
          if (arcRow && arcRow.data) {
            if (monthlyArchiveCache.size > 24) monthlyArchiveCache.clear();
            monthlyArchiveCache.set(arcKey, { stamp, data: arcRow.data });
            return res.json({ ok: true, archive: arcRow.data });
          }
        }
      } catch (err) {
        console.warn(`[Supabase] Gagal getMonthlyArchive ${monthKey}:`, err);
      }
    }

    // 2. Fallback: Bangun dari data lokal server untuk bulan terkait
    const bdMap = (db.breakdownRealisasi && db.breakdownRealisasi[monthKey]) || {};
    const filteredTxs = (db.transactions || []).filter((t: any) => typeof t.tanggal === "string" && t.tanggal.startsWith(monthKey));
    const targetMap = (db.targetYLByMonth && db.targetYLByMonth[monthKey]) || {};

    if (Object.keys(bdMap).length > 0 || filteredTxs.length > 0) {
      return res.json({
        ok: true,
        archive: {
          monthKey,
          breakdownRealisasiMap: bdMap,
          transactions: filteredTxs,
          targetYLMap: targetMap
        }
      });
    }

    res.json({ ok: false, message: "Archive not found" });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});


// ---------------------------------------------------------------------------
// Tukar Botol (TB): dicatat dari aplikasi Android (YLM JOSS TB), disimpan di db.tukarBotol
// (ikut tersimpan ke Supabase lewat mekanisme db yang sudah ada).
// ---------------------------------------------------------------------------
// Setiap catatan TB membawa yl_id pemiliknya (YL yang login di Joss pada HP itu), diverifikasi
// dengan sessionToken login. Dua jenis data: "tb" (penukaran botol) dan "reg" (pelanggan baru
// dari menu Register Pelanggan situs TB). Saat arsip bulan disimpan, data bulan itu dipindah ke
// db.tukarBotolArsip[bulan] sehingga daftar aktif mulai kosong lagi.
const WIB_MS = 7 * 3600 * 1000;
const wibYm = (ms: number = Date.now()) => new Date(ms + WIB_MS).toISOString().slice(0, 7);

function tbMonthData(db: any, month: string): { entries: any[]; plgBaru: any[]; arsip: boolean } {
  const arc = db.tukarBotolArsip && db.tukarBotolArsip[month];
  if (arc) return { entries: arc.entries || [], plgBaru: arc.plgBaru || [], arsip: true };
  const inMonth = (x: any) => x && String(x.tgl).startsWith(month);
  return {
    entries: (Array.isArray(db.tukarBotol) ? db.tukarBotol : []).filter(inMonth),
    plgBaru: (Array.isArray(db.tbPlgBaru) ? db.tbPlgBaru : []).filter(inMonth),
    arsip: false,
  };
}

function archiveTukarBotol(db: any, month: string) {
  const inMonth = (x: any) => x && String(x.tgl).startsWith(month);
  const tb: any[] = Array.isArray(db.tukarBotol) ? db.tukarBotol : [];
  const reg: any[] = Array.isArray(db.tbPlgBaru) ? db.tbPlgBaru : [];
  if (!db.tukarBotolArsip) db.tukarBotolArsip = {};
  const old = db.tukarBotolArsip[month] || { entries: [], plgBaru: [] };
  const ids = new Set(old.entries.map((x: any) => x.id));
  const rids = new Set(old.plgBaru.map((x: any) => x.id));
  db.tukarBotolArsip[month] = {
    savedAt: new Date().toISOString(),
    entries: old.entries.concat(tb.filter((x) => inMonth(x) && !ids.has(x.id))),
    plgBaru: old.plgBaru.concat(reg.filter((x) => inMonth(x) && !rids.has(x.id))),
  };
  db.tukarBotol = tb.filter((x) => !inMonth(x));
  db.tbPlgBaru = reg.filter((x) => !inMonth(x));
}

app.post("/api/tbPush", async (req, res) => {
  const body = req.body || {};
  const e = body.entry || null;
  const ylId = String(body.yl_id || "").trim();
  if (!ylId || !(await verifyYlAccess(ylId, String(body.sessionToken || "")))) {
    return res.status(401).json({ ok: false, error: "Login YL tidak valid." });
  }
  const id = String((e && e.id) || "").slice(0, 60);
  if (!e || !id) return res.status(400).json({ ok: false, error: "Data Tukar Botol tidak valid." });
  const ts = Number(e.ts) > 0 ? Number(e.ts) : Date.now();
  const tgl = tbWibDate(ts);
  const ylNama = cleanYlName(String(body.name || ylId)).slice(0, 80);
  const db = loadData();

  if (e.type === "reg") {
    const telp = String(e.telp || "").replace(/\D/g, "").slice(0, 20);
    const nama = String(e.nama || "").trim().slice(0, 120);
    if (telp.length < 8 || !nama) return res.status(400).json({ ok: false, error: "Data pelanggan baru tidak valid." });
    const reg: any[] = Array.isArray(db.tbPlgBaru) ? db.tbPlgBaru : [];
    const oldReg = reg.find((x: any) => x && x.id === id);
    if (oldReg && (!oldReg.yl_id || !oldReg.yl_nama)) {
      // Catatan lama tanpa pemilik: lengkapi dari YL yang mengirim ulang
      oldReg.yl_id = oldReg.yl_id || ylId;
      oldReg.yl_nama = oldReg.yl_nama || ylNama;
      db.tbPlgBaru = reg;
      await saveData(db);
    } else if (!oldReg) {
      reg.push({ id, ts, tgl, yl_id: ylId, yl_nama: ylNama, telp, nama, jenis: e.jenis === "FS" ? "FS" : "Biasa" });
      db.tbPlgBaru = reg.slice(-20000);
      await saveData(db);
    }
    return res.json({ ok: true, id });
  }

  const jml = Math.round(Number(e.jml));
  if (!(jml > 0 && jml < 100000)) return res.status(400).json({ ok: false, error: "Data Tukar Botol tidak valid." });
  const list: any[] = Array.isArray(db.tukarBotol) ? db.tukarBotol : [];
  const yls = await tbYlLookup(db);
  const namaClean = String(e.nama || "").trim().slice(0, 120);
  const dup = findDuplicateTbEntry(
    list,
    { id, ts, tgl, yl_id: ylId, yl_nama: ylNama, nama: namaClean, jml },
    yls
  );
  if (dup) {
    const existing = dup.entry;
    let changed = false;
    if (!existing.yl_id) { existing.yl_id = ylId; changed = true; }
    if (!existing.yl_nama) { existing.yl_nama = ylNama; changed = true; }
    if (!existing.jenis && e.jenis) { existing.jenis = String(e.jenis).slice(0, 10); changed = true; }
    if (!existing.telp && e.telp) { existing.telp = String(e.telp).slice(0, 30); changed = true; }
    if (!existing.alamat && e.alamat) { existing.alamat = String(e.alamat).slice(0, 120); changed = true; }
    if (dup.kind === "semantic" && (existing.scan || existing.impor)) {
      if (ts > 0) existing.ts = ts;
      delete existing.scan;
      delete existing.impor;
      changed = true;
    }
    if (changed) { db.tukarBotol = list; await saveData(db); }
    return res.json({ ok: true, id: existing.id, deduped: dup.kind === "semantic" });
  }

  list.push({
    id, ts, tgl, yl_id: ylId, yl_nama: ylNama,
    telp: String(e.telp || "").slice(0, 30),
    nama: namaClean,
    alamat: String(e.alamat || "").slice(0, 120),
    jenis: String(e.jenis || "").slice(0, 10),
    jml,
  });
  db.tukarBotol = list.slice(-20000);
  await saveData(db);
  res.json({ ok: true, id });
});

// Admin: tanpa yl_id = semua YL + total per YL. YL: yl_id + token = hanya miliknya sendiri.
// Impor satu kali: daftar penukaran Desember 2026 dari situs TB (dimasukkan admin atas nama tiap YL).
// [tanggal, pelanggan, botol, kata pertama nama YL]. Id tetap, jadi aman dijalankan berulang (tidak menggandakan).
// Mitha 6 Des (Suyik, 5 botol) sengaja tidak ada di sini karena sudah masuk lewat aplikasi.
const TB_IMPORT_DES: Array<[string, string, number, string]> = [
  ["2026-12-06", "Dr Hadi", 5, "GUSRINA"],
  ["2026-12-05", "Bu Guru Tutuk", 50, "GUSRINA"],
  ["2026-12-05", "Mas Gio", 20, "UMI"],
  ["2026-12-05", "Mas Gio", 100, "UMI"],
  ["2026-12-04", "Mbak naima", 45, "UMI"],
  ["2026-12-04", "Ayuk", 23, "RIA"],
  ["2026-12-04", "B.laila", 65, "DEWI"],
  ["2026-12-04", "Bunda uul", 60, "GUSRINA"],
  ["2026-12-04", "Bu hesty", 35, "RIA"],
  ["2026-12-04", "B.ervi", 32, "DEWI"],
  ["2026-12-04", "B.jawawi/lut", 27, "DEWI"],
  ["2026-12-04", "Bu Mamik", 50, "WAKIAH"],
  ["2026-12-04", "Mbak naima", 70, "UMI"],
  ["2026-12-04", "B.seh", 74, "DEWI"],
  ["2026-12-04", "B.sri", 40, "DEWI"],
  ["2026-12-04", "Mas Rizky", 70, "GUSRINA"],
  ["2026-12-04", "Pak nanang", 12, "RIA"],
  ["2026-12-02", "B iwan", 55, "DEWI"],
  ["2026-12-02", "B.ida puskesmas", 75, "DEWI"],
  ["2026-12-02", "Ayuk", 25, "RIA"],
  ["2026-12-02", "B.kum", 77, "DEWI"],
  ["2026-12-02", "B jumainah", 16, "SUYIK"],
  ["2026-12-02", "Bu sudarsih", 85, "TITIS"],
  ["2026-12-02", "Dr Hadi", 30, "GUSRINA"],
  ["2026-12-02", "Sholeh", 20, "ENI"],
  ["2026-12-02", "ERIK", 32, "SUYIK"],
  ["2026-12-02", "Mbk.ela", 15, "DEWI"],
  ["2026-12-02", "Wati", 20, "ENI"],
  ["2026-12-02", "Bu risa", 25, "RIA"],
  ["2026-12-02", "Bu lucky", 50, "WAKIAH"],
  ["2026-12-02", "Dr Hadi", 25, "GUSRINA"],
  ["2026-12-02", "Mas Rizky", 50, "GUSRINA"],
  ["2026-12-02", "Nisa", 25, "ENI"],
  ["2026-12-02", "Mitha", 13, "SUYIK"],
  ["2026-12-02", "Zulha", 8, "SUYIK"],
  ["2026-12-01", "Anggi", 50, "GUSRINA"],
  ["2026-12-01", "Mbak Unum", 60, "GUSRINA"],
  ["2026-12-06","Selisih rekap TB (cek)",10,"GUSRINA"]
];
async function importTbDesember(db: any): Promise<void> {
  if (db.tbImportDes2026v2) return;
  const repo = bkAdminHandle?.repo;
  if (!repo?.listYl) return;
  let yls: any[] = [];
  try { yls = (await repo.listYl({})) || []; } catch { return; }
  const first = (n: any) => cleanYlName(String(n || "")).trim().split(/\s+/)[0].toUpperCase();
  const list: any[] = Array.isArray(db.tukarBotol) ? db.tukarBotol : [];
  const ids = new Set(list.map((x: any) => x && x.id));
  let done = true;
  let added = 0;
  TB_IMPORT_DES.forEach((r, i) => {
    const [tgl, nama, jml, key] = r;
    const id = "imp2612-" + String(i + 1).padStart(2, "0");
    if (ids.has(id)) return;
    const y = yls.find((v: any) => first(v.nama) === key);
    if (!y) { done = false; return; }
    const dup = list.some((x: any) => x && x.yl_id === y.yl_id && x.tgl === tgl
      && String(x.nama || "").trim().toLowerCase() === nama.toLowerCase() && Number(x.jml) === jml);
    if (dup) return;
    const [yy, mm, dd] = tgl.split("-").map(Number);
    list.push({
      id, ts: Date.UTC(yy, mm - 1, dd, 5, 0, 0), tgl, yl_id: y.yl_id,
      yl_nama: cleanYlName(y.nama || "") || String(y.yl_id),
      telp: "", nama, alamat: "", jenis: "", jml, impor: true,
    });
    added++;
  });
  if (added) db.tukarBotol = list;
  if (done) db.tbImportDes2026v2 = true;
  if (added || done) await saveData(db);
}

// ===== Admin: scan foto tabel Tukar Botol (situs TB) -> baca datanya saja, foto TIDAK disimpan =====
// Aturan: nama + tanggal + jumlah botol yang SAMA PERSIS dengan data TB yang sudah ada (aplikasi / impor / scan sebelumnya) dilewati.
// Kalau salah satunya beda (mis. jumlah botol), data tetap masuk.
// Data yang masuk tersimpan di db.tukarBotol dengan yl_id, jadi otomatis ikut tersinkron ke BK tiap YL (syncDown).
async function tbYlLookup(db: any): Promise<Array<{ yl_id: string; nama: string }>> {
  let yls: any[] = [];
  try { yls = (await bkAdminHandle?.repo?.listYl?.({})) || []; } catch { /* pakai daftar lokal */ }
  if (!yls.length) yls = (db.ylList || INITIAL_YL_LIST).map((y: any) => ({ yl_id: y.kodeYl || y.nik || y.yl_id || "", nama: y.nama }));
  return yls.map((y: any) => ({ yl_id: String(y.yl_id || ""), nama: cleanYlName(y.nama || "") })).filter((y) => y.nama);
}
const tbKey3 = (nama: any, tgl: string, jml: number) => tbNormNama(nama) + "|" + tgl + "|" + Math.round(Number(jml));
// Hitung berapa kali tiap kombinasi (nama|tgl|jml) sudah ada. Tiap baris foto yang cocok memakai satu jatah,
// jadi dua baris kembar di foto dengan satu data lama -> satu dilewati, satu masuk.
function tbExistingKeys(db: any): Map<string, number> {
  const keys = new Map<string, number>();
  const add = (x: any) => { if (x && x.nama && x.tgl) { const k = tbKey3(x.nama, x.tgl, x.jml); keys.set(k, (keys.get(k) || 0) + 1); } };
  (Array.isArray(db.tukarBotol) ? db.tukarBotol : []).forEach(add);
  const arc = db.tukarBotolArsip && typeof db.tukarBotolArsip === "object" ? db.tukarBotolArsip : {};
  Object.keys(arc).forEach((m) => (Array.isArray(arc[m]?.entries) ? arc[m].entries : []).forEach(add));
  return keys;
}

app.post("/api/tbScanFoto", async (req, res) => {
  try {
    let img = String((req.body && req.body.image) || "");
    let mime = String((req.body && req.body.mime) || "image/jpeg");
    const m = img.match(/^data:([\w/+.-]+);base64,(.*)$/s);
    if (m) { mime = m[1]; img = m[2]; }
    if (!img || img.length < 100) return res.status(400).json({ ok: false, error: "Foto tidak terbaca." });
    if (img.length > 14 * 1024 * 1024) return res.status(413).json({ ok: false, error: "Foto terlalu besar." });
    const thisYear = new Date(Date.now() + WIB_MS).getUTCFullYear();
    const prompt =
      "Ini foto/screenshot tabel Tukar Botol dengan kolom: Pelanggan, Tgl_Terima, Botol(pcs), YL. " +
      "Baca SEMUA baris data (jangan baca judul kolom). Balas HANYA JSON array tanpa teks lain, tiap baris: " +
      '{"nama":"teks kolom Pelanggan persis seperti tertulis","tgl":"YYYY-MM-DD","jml":angka bulat,"yl":"teks kolom YL persis"}. ' +
      "Bulan bahasa Inggris (Dec=12, Jan=01, dst). Jika tahun tidak terlihat pakai " + thisYear + ". " +
      "Baris yang terpotong atau tidak jelas dilewati. Jangan menggabungkan atau membuang baris yang namanya sama.";
    const txt = await generateGeminiWithRetry({
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data: img } }, { text: prompt }] }],
      temperature: 0, thinkingBudget: 0, maxOutputTokens: 16000,
    });
    const js = String(txt || "").replace(/```json|```/g, "").trim();
    const a = js.indexOf("["), b = js.lastIndexOf("]");
    let arr: any[] = [];
    try { arr = JSON.parse(a >= 0 && b > a ? js.slice(a, b + 1) : "[]"); } catch { arr = []; }
    const db = loadData();
    const yls = await tbYlLookup(db);
    const keys = tbExistingKeys(db);
    const pakai = (k: string) => { const n = keys.get(k) || 0; if (n > 0) { keys.set(k, n - 1); return true; } return false; };
    const rows = (Array.isArray(arr) ? arr : []).map((r: any, i: number) => {
      const nama = String(r && r.nama || "").trim().slice(0, 120);
      const tgl = String(r && r.tgl || "").trim();
      const jml = Math.round(Number(r && r.jml));
      if (!nama || !/^\d{4}-\d{2}-\d{2}$/.test(tgl) || !(jml > 0 && jml < 100000)) return null;
      const yl = tbMatchYl(yls, String(r && r.yl || ""));
      return { i, nama, tgl, jml, yl_teks: String(r && r.yl || "").trim().slice(0, 80), yl_nama: yl ? yl.nama : "", sudah: pakai(tbKey3(nama, tgl, jml)) };
    }).filter(Boolean);
    res.json({ ok: true, rows, yls: yls.map((y) => y.nama).sort() });
  } catch (err: any) {
    console.warn("[tbScanFoto]", err?.message || err);
    res.status(500).json({ ok: false, error: "Foto gagal dibaca. Coba foto yang lebih jelas." });
  }
});

app.post("/api/tbScanSimpan", async (req, res) => {
  const inRows: any[] = Array.isArray(req.body && req.body.rows) ? req.body.rows.slice(0, 500) : [];
  if (!inRows.length) return res.status(400).json({ ok: false, error: "Tidak ada data." });
  const db = loadData();
  const yls = await tbYlLookup(db);
  const keys = tbExistingKeys(db);
  const pakai = (k: string) => { const n = keys.get(k) || 0; if (n > 0) { keys.set(k, n - 1); return true; } return false; };
  const list: any[] = Array.isArray(db.tukarBotol) ? db.tukarBotol : [];
  const stamp = Date.now().toString(36);
  let added = 0, dup = 0, tanpaYl = 0;
  inRows.forEach((r, i) => {
    const nama = String(r && r.nama || "").trim().slice(0, 120);
    const tgl = String(r && r.tgl || "").trim();
    const jml = Math.round(Number(r && r.jml));
    if (!nama || !/^\d{4}-\d{2}-\d{2}$/.test(tgl) || !(jml > 0 && jml < 100000)) return;
    if (pakai(tbKey3(nama, tgl, jml))) { dup++; return; }
    const yl = tbMatchYl(yls, String(r && r.yl_nama || ""));
    if (!yl) tanpaYl++;
    const [yy, mm, dd] = tgl.split("-").map(Number);
    const e = {
      id: "scan" + stamp + "_" + String(i + 1).padStart(3, "0"), ts: Date.UTC(yy, mm - 1, dd, 5, 0, 0), tgl,
      yl_id: yl ? yl.yl_id : "", yl_nama: yl ? yl.nama : "", telp: "", nama, alamat: "", jenis: "", jml, scan: true,
    };
    const arc = db.tukarBotolArsip && db.tukarBotolArsip[tgl.slice(0, 7)];
    if (arc) { arc.entries = (arc.entries || []).concat([e]); } else { list.push(e); }
    added++;
  });
  if (added) { db.tukarBotol = list.slice(-20000); await saveData(db); }
  res.json({ ok: true, added, dup, tanpaYl });
});

// Otomatis: catatan TB tanpa pemilik dicocokkan ke YL lewat salinan BK di cloud (bk_state.data.tb / tbReg),
// karena BK tiap YL menyimpan catatan TB yang masuk ke HP-nya. Hasilnya disimpan permanen di db.
let tbOwnerResolveAt = 0;
async function resolveTbOrphans(db: any): Promise<void> {
  const noOwner = (x: any) => x && x.id && (!x.yl_id || !x.yl_nama);
  const tbO: any[] = (Array.isArray(db.tukarBotol) ? db.tukarBotol : []).filter(noOwner);
  const regO: any[] = (Array.isArray(db.tbPlgBaru) ? db.tbPlgBaru : []).filter(noOwner);
  if (!tbO.length && !regO.length) return;
  if (Date.now() - tbOwnerResolveAt < 5000) return;
  tbOwnerResolveAt = Date.now();
  const h: any = bkAdminHandle;
  const listRepo = h?.repo;
  if (!listRepo?.listYl || typeof listRepo.getYlState !== "function") return;
  let changed = false;
  try {
    const yls: any[] = (await listRepo.listYl({})) || [];
    for (const y of yls) {
      if (!tbO.some(noOwner) && !regO.some(noOwner)) break;
      let st: any = null;
      try { st = await listRepo.getYlState(y.yl_id); } catch { continue; }
      const data = st && st.data;
      if (!data) continue;
      const nama = cleanYlName(y.nama || "") || String(y.yl_id);
      const fill = (list: any[], src: any) => {
        if (!Array.isArray(src)) return;
        const srcById = new Map(
          src
            .filter((e: any) => e && e.id && (!e.yl_id || String(e.yl_id) === String(y.yl_id)))
            .map((e: any) => [String(e.id), e])
        );
        list.forEach((x: any) => {
          const e = srcById.get(String(x.id));
          if (!noOwner(x) || !e) return;
          if (!x.yl_id) x.yl_id = y.yl_id;
          if (!x.yl_nama) x.yl_nama = nama;
          if (!x.jenis && e.jenis) x.jenis = String(e.jenis).slice(0, 10);
          if (!x.telp && e.telp) x.telp = String(e.telp).slice(0, 30);
          changed = true;
        });
      };
      fill(tbO, data.tb);
      fill(regO, data.tbReg);
    }
  } catch (err: any) {
    console.error("[tb] resolve pemilik gagal:", err?.message || err);
  }
  if (changed) await saveData(db);
}

// Impor satu kali: daftar pelanggan apk botol (situs TB "YES Everyday") per YL, disalin dari layar situs TB.
// [nama pelanggan, tanggal pendaftaran, 4 digit terakhir HP]. Yang mendaftar sejak 1 Des 2026 TIDAK masuk sini, tapi ke "plg apk baru" (db.tbPlgBaru).
const TB_PLG_APK: Record<string, Array<[string, string, string]>> = {
  DEWI: [
    ["B iwan", "2025-08-25", "7247"], ["B vita", "2025-07-01", "8597"], ["B yuli/tomi", "2025-07-07", "6062"],
    ["B.aan", "2025-07-14", "4300"], ["B.ali", "2025-07-01", "4243"], ["B.andre", "2025-07-01", "8556"],
    ["B.arin", "2026-08-04", "3203"], ["B.asih", "2025-07-07", "0117"], ["B.bibah", "2025-07-01", "7770"],
    ["B.cholis", "2025-09-04", "9585"], ["B.Devi", "2025-08-10", "0375"], ["B.diah", "2025-07-06", "6612"],
    ["B.erna", "2025-12-04", "3584"], ["B.ervi", "2025-07-01", "0214"], ["B.faris lojejer", "2026-11-05", "2187"],
    ["B.febri", "2026-08-10", "2181"], ["B.findi", "2025-07-01", "3048"], ["B.icha", "2025-07-01", "2696"],
    ["B.ida puskesmas", "2025-10-29", "6570"], ["B.jawawi/lut", "2025-07-07", "8399"], ["B.jefri", "2025-07-01", "5767"],
    ["B.kum", "2025-07-01", "8590"], ["B.laila", "2025-07-01", "8664"], ["B.may", "2025-07-01", "0129"],
    ["B.mira", "2025-07-01", "6745"], ["B.nab", "2025-07-01", "2497"], ["B.nita tamansari", "2026-10-13", "8669"],
    ["B.ririn", "2026-10-19", "9919"], ["B.seh", "2025-08-15", "9637"], ["B.setia tamansari", "2026-10-30", "0111"],
    ["B.sri", "2025-07-29", "4509"], ["B.sri ampel", "2026-10-30", "9448"], ["B.sulis", "2026-04-07", "3384"],
    ["B.tri", "2025-10-29", "2172"], ["B.wiji", "2026-05-18", "8805"], ["B.yayuk bidan", "2025-08-21", "1765"],
    ["B.yuyun", "2025-07-01", "3761"], ["Bunda kevin", "2026-10-13", "3653"], ["Erli", "2026-10-13", "9296"],
    ["Findi", "2026-09-21", "7809"], ["Mama zaki", "2026-10-19", "1504"], ["Mbk farid", "2026-10-05", "3539"],
    ["Mbk.alfia", "2026-08-13", "0310"], ["Mbk.ela", "2026-08-13", "4687"], ["Mbk.eni grobyok", "2026-10-19", "6717"],
    ["Mbk.fitri", "2026-08-10", "7834"], ["Mbk.tutik", "2026-08-04", "6232"], ["Tante.indah", "2026-08-10", "7123"],
    ["Wati ibu", "2026-11-04", "7380"],
  ],
  ENDANG: [
    ["B wawa jtsari", "2026-05-31", "5368"], ["Bu Aris sma pancasila", "2025-11-24", "8675"], ["Bu eka jtsari", "2025-07-13", "3913"],
    ["Bu Zahro sruni", "2026-06-04", "2408"], ["bunda eri", "2025-08-14", "7802"], ["Mbk ani", "2025-07-01", "1407"],
    ["Mbk dwi krempyeng", "2025-08-01", "0228"], ["mbk eni duta", "2025-08-06", "4061"], ["Mbk evi jm", "2025-07-05", "0386"],
    ["mbk lia jtsari", "2025-08-22", "2573"], ["Mbk martha", "2026-11-13", "6978"], ["Mbk mut maysaroh", "2025-07-11", "4358"],
    ["Mbk nia", "2025-07-01", "5149"], ["Mbk ningsih jajan", "2025-11-03", "2691"], ["mbk niroh", "2026-05-21", "3668"],
    ["Mbk rahma", "2025-07-01", "7357"], ["Mbk titania jatimulyo", "2026-11-07", "1734"], ["Mbk vivi", "2026-03-30", "6172"],
    ["Mbk watik", "2025-07-03", "6373"], ["Mbk Yetik Rom", "2026-02-04", "4811"], ["Mbk yul nuris", "2025-07-03", "0983"],
  ],
  ENI: [
    ["Elok", "2025-07-05", "0277"], ["Ema", "2025-07-14", "6270"], ["Intan", "2025-07-05", "2785"],
    ["Intan", "2025-12-22", "2783"], ["Lastri", "2025-12-22", "0890"], ["Leni", "2025-12-22", "2562"],
    ["Lia", "2026-10-09", "5313"], ["Malfa", "2025-12-22", "5213"], ["Nanik", "2026-10-09", "1027"],
    ["Nisa", "2025-07-05", "9744"], ["Nunun", "2025-07-05", "5084"], ["Rini", "2025-12-22", "6266"],
    ["Sholeh", "2025-08-06", "7618"], ["Sista", "2026-10-09", "2737"], ["Tatik", "2025-07-07", "7187"],
    ["Ten", "2026-10-09", "5901"], ["Vivi", "2025-07-05", "6693"], ["Wati", "2025-12-22", "0010"],
    ["Yayuk", "2025-07-05", "2577"], ["Yuni", "2025-12-15", "0866"],
  ],
  GUSRINA: [
    ["Bu Badriyah, mangaran", "2025-07-01", "7131"], ["Anggi", "2026-08-03", "3885"], ["Anni Hendra", "2026-11-16", "3564"],
    ["Bengkel Diki Tempurejo", "2026-08-30", "9101"], ["Bpk Sahri", "2025-07-08", "4175"], ["Bu Abdan", "2025-07-04", "7835"],
    ["Bu Amalia", "2025-07-02", "7108"], ["Bu Fahira", "2025-12-16", "9097"], ["Bu Gema", "2025-07-23", "2916"],
    ["Bu guru Watul", "2025-07-10", "9400"], ["Bu Ho", "2025-07-01", "5504"], ["Bu Ita", "2025-12-17", "3763"],
    ["Bu Ita TK temourejo", "2026-06-19", "3763"], ["Bu Khotifa", "2025-07-08", "3472"], ["Bu Siti Hotijah", "2025-07-17", "6051"],
    ["Bu Viroh", "2025-07-01", "2893"], ["Bu Wiwit", "2025-07-07", "4443"], ["Bu. Ho. Jamu", "2026-04-24", "1078"],
    ["Dr Hadi", "2025-07-01", "7136"], ["Dwi", "2025-07-14", "5338"], ["Ibu Rika", "2025-07-01", "3312"],
    ["Ibu Sulis", "2025-08-27", "5988"], ["Ibu Sulis", "2026-10-13", "5988"], ["Mas Rizky", "2025-07-01", "5247"],
    ["Mbak Dewi", "2025-12-14", "4341"], ["Mbak Dira", "2026-01-16", "1349"], ["Mbak Ela", "2026-09-08", "6956"],
    ["Mbak Evi", "2026-11-30", "2220"], ["Mbak Unum", "2026-11-30", "6579"], ["Mbk Della", "2025-07-01", "1303"],
    ["Mbk Erlin Cangkring", "2026-01-29", "0000"], ["Mbk Jannah", "2025-07-18", "7754"], ["Mbk Nayla", "2025-07-02", "0819"],
    ["Mbk Nita", "2025-07-01", "4146"], ["Mbk Nur", "2025-12-18", "9953"], ["Mbk Rosita", "2025-07-18", "4756"],
    ["Pak Jon", "2026-05-20", "2169"], ["Pelanggn ikan pasar", "2026-07-10", "6207"], ["Pk Isgiyanto", "2025-07-01", "4449"],
    ["Pk Untung", "2025-07-04", "0414"], ["UMI BUNGA", "2026-01-12", "5953"],
  ],
  GUSRINI: [
    ["B Alfiah", "2025-07-23", "6569"], ["B dwi", "2025-08-06", "5909"], ["B fifin", "2025-07-02", "6160"],
    ["B fifin", "2025-07-04", "3785"], ["B sri", "2026-07-15", "9563"], ["Bayu", "2026-04-24", "1154"],
    ["Bu Uun sumberjo", "2026-10-05", "0440"], ["Cikita", "2025-07-02", "8669"], ["Cikita", "2025-07-17", "8669"],
    ["Endang", "2025-07-18", "4066"], ["Endang sumber", "2025-07-18", "0252"], ["Fatimah", "2026-11-11", "3474"],
    ["Feni", "2025-07-01", "6556"], ["Fika", "2025-11-07", "3988"], ["Giani", "2026-05-17", "6208"],
    ["MB LULUK SUMBEREJO", "2026-01-21", "6599"], ["Mbk Alfiah", "2025-07-18", "6161"], ["Mbk enik", "2025-08-06", "3218"],
    ["Mbk Giani", "2025-07-17", "6208"], ["Mbk Kom sumberjo", "2026-11-24", "2255"], ["Mbk Lutfi", "2025-08-13", "5698"],
    ["Mbk Sol pasar", "2026-06-17", "7399"], ["Nita", "2025-08-06", "9440"], ["Purnomo", "2025-07-04", "3124"],
    ["Purnomo", "2025-07-17", "3124"], ["Rima", "2025-07-01", "3160"], ["Rom curnong", "2025-11-28", "0056"],
    ["Sujarwo", "2025-07-18", "0313"], ["Yuyun", "2025-07-01", "4210"],
  ],
  RIA: [
    ["Ayuk", "2026-10-15", "9792"], ["Bu al", "2026-08-12", "4097"], ["Bu ana", "2025-07-01", "4441"],
    ["Bu anis", "2025-07-01", "1647"], ["Bu eni", "2025-07-17", "1500"], ["Bu hesty", "2025-07-01", "9027"],
    ["Bu ida", "2025-07-01", "5876"], ["Bu ika", "2025-07-01", "6306"], ["Bu im", "2025-07-03", "7292"],
    ["Bu ina", "2025-07-01", "5955"], ["Bu naning", "2026-08-13", "8715"], ["Bu niken", "2025-07-03", "9328"],
    ["Bu partini", "2025-07-16", "7657"], ["Bu pur", "2025-07-01", "5510"], ["Bu rina", "2025-07-01", "3139"],
    ["Bu risa", "2025-07-01", "8148"], ["Bu utami", "2025-07-01", "1588"], ["Bu yayuk", "2025-07-01", "5249"],
    ["Ibu hajar", "2026-08-14", "9081"], ["Mas raka", "2025-07-01", "1909"], ["Mb latif", "2026-11-06", "1827"],
    ["Mb wiwit", "2026-11-06", "4999"], ["Mbak chua", "2025-07-01", "4349"], ["Pak hendrik", "2025-07-01", "7592"],
    ["Pak nanang", "2025-07-01", "4684"],
  ],
  SUYIK: [
    ["Ajeng", "2025-07-06", "9762"], ["Ayu", "2026-11-13", "3918"], ["B ainun", "2025-07-05", "8999"],
    ["B amini", "2026-10-28", "3542"], ["B erlin", "2025-07-30", "5784"], ["B ju", "2025-07-16", "0831"],
    ["B jumainah", "2025-07-03", "6787"], ["B mimit", "2025-07-11", "7176"], ["B neng", "2025-07-03", "0434"],
    ["B Rida", "2025-07-16", "9800"], ["B sol", "2025-09-07", "9846"], ["B suryani", "2025-07-03", "3585"],
    ["B sus", "2025-07-05", "2408"], ["B tri", "2025-07-03", "3485"], ["Badriyah", "2025-07-02", "7818"],
    ["Dartik", "2025-10-01", "9193"], ["Hj anik", "2025-07-25", "1960"], ["Hj tik", "2025-07-16", "1376"],
    ["Hofi", "2025-08-18", "7452"], ["Ifa", "2025-07-02", "1164"], ["Koko hariyono", "2025-07-09", "7288"],
    ["Laili", "2025-07-05", "2429"], ["Lilik", "2025-07-03", "2429"], ["Lilis", "2026-11-04", "1461"],
    ["Live", "2025-07-05", "2346"], ["Mama alan", "2025-08-04", "5952"], ["Marema", "2025-07-21", "3964"],
    ["Mas jun", "2025-07-16", "2999"], ["Mbak farida", "2025-07-11", "0623"], ["Mbak i id", "2025-08-01", "1111"],
    ["Mbak ainul", "2025-10-01", "6306"], ["Mbak dewi", "2025-12-30", "7878"], ["Mbak fiya", "2025-07-16", "1822"],
    ["Mbak mia", "2025-08-19", "3600"], ["Mbak saropah", "2025-08-14", "8299"], ["Mbak wiwik", "2025-07-03", "6600"],
    ["Mitha", "2025-07-21", "3330"], ["Nurfiqoh", "2026-05-31", "7145"], ["Nuryatima", "2025-10-17", "6609"],
    ["Rani", "2025-09-04", "8880"], ["Rini puji astuti", "2026-10-23", "0414"], ["Ririn", "2025-07-01", "0659"],
    ["Roni", "2025-07-29", "2946"], ["Sana", "2025-09-10", "9185"], ["Sarep", "2025-07-18", "1203"],
    ["Siti mariyam", "2026-05-31", "1271"], ["Siti zaenab", "2025-12-30", "3338"], ["St aisyah", "2026-06-04", "5824"],
    ["Sujai", "2026-10-23", "3190"], ["Suja'i", "2026-10-16", "4360"], ["Sulastri", "2025-07-09", "3964"],
    ["Sulis", "2025-07-02", "1696"], ["Sumaida", "2026-05-31", "5032"], ["Sumiati", "2025-07-01", "2404"],
    ["Sumiati", "2025-07-10", "9156"], ["Susana", "2026-05-31", "2022"], ["Umi kulsum", "2026-07-09", "4278"],
    ["Wati", "2025-07-05", "9993"], ["Zulha", "2025-07-03", "7077"],
  ],
  TITIS: [
    ["Attan", "2026-01-28", "3087"], ["Bu hera", "2026-01-23", "8579"], ["Bu hoo", "2025-07-04", "6404"],
    ["Bu kj.rohmah", "2026-07-30", "1928"], ["Bu nadia", "2025-07-01", "3309"], ["Bu nanik", "2025-07-01", "2529"],
    ["Bu sokik", "2025-07-07", "8870"], ["Bu sudarsih", "2026-01-16", "6278"], ["Mas fahri", "2026-01-16", "5091"],
    ["Mb dini", "2025-07-14", "1950"], ["Mb eki", "2026-01-16", "9652"], ["Mb indah", "2026-01-16", "1593"],
    ["Mb INDAH (PASAR BUAH BALUNG)", "2026-04-27", "5367"], ["Mb kholip", "2026-01-16", "0896"], ["Mb nayla", "2026-01-16", "2332"],
    ["Mb nita", "2026-01-16", "5385"], ["Mb titin nasi jagung", "2026-02-06", "1281"], ["Mb tiwi", "2026-01-19", "4299"],
    ["Pak bayu", "2025-07-16", "3554"], ["Pak jefri", "2026-01-16", "9527"], ["Pak Joko curle", "2026-01-23", "0639"],
    ["Salman curle", "2026-02-11", "1276"], ["Subhan persil", "2026-09-16", "2087"],
  ],
  WAKIAH: [
    ["Bu atim", "2026-10-24", "7926"], ["Bu elfarida", "2025-08-15", "2771"], ["Bu febi", "2026-11-18", "9331"],
    ["Bu las", "2025-07-01", "2847"], ["Bu lilik", "2025-08-15", "8456"], ["Bu lilis", "2025-07-03", "6514"],
    ["Bu lin", "2025-07-01", "3881"], ["Bu lis/herlin", "2026-10-24", "0193"], ["Bu lutfi", "2025-07-06", "9889"],
    ["Bu Mamik", "2026-09-08", "1733"], ["Bu min", "2026-11-06", "7206"], ["Bu sri", "2026-06-01", "1519"],
    ["Bu Sri Sidodadi", "2026-10-31", "3924"], ["Bu sus", "2025-07-01", "8660"], ["Lusi", "2025-07-01", "3437"],
    ["Maryam", "2026-10-29", "7482"], ["Mb amanda", "2025-07-02", "5612"], ["Mb ana", "2026-10-29", "1749"],
    ["Mb asih", "2026-01-16", "9028"], ["Mb ayu", "2026-01-18", "7644"], ["Mb dwi", "2025-09-01", "0742"],
    ["Mb eni", "2025-07-01", "0339"], ["Mb eri", "2025-12-05", "4386"], ["Mb evi", "2026-10-28", "4237"],
    ["Mb heni", "2025-07-03", "5919"], ["Mb lestari", "2026-04-11", "0792"], ["Mb maya", "2025-07-01", "2294"],
    ["Mb rima", "2025-07-01", "7670"], ["Mb risa", "2025-07-01", "6004"], ["Mb ulum", "2025-07-01", "4125"],
    ["Mb umi", "2025-07-01", "1767"], ["Mb Vera bap", "2026-10-26", "8398"], ["Mb yanti", "2025-07-01", "2382"],
    ["Mb yola", "2025-07-01", "9496"], ["Mb yuli", "2026-10-24", "3845"], ["Mb zakiah", "2026-01-16", "8826"],
    ["Nonik", "2025-07-01", "9090"], ["Oktavia", "2025-07-07", "2317"], ["Sofi", "2026-04-06", "9891"],
  ],
  UMI: [
    ["Bu Ayu", "2026-05-14", "9156"], ["Bu Domo", "2026-11-20", "1829"], ["Bu hamidah", "2026-10-26", "1176"],
    ["Bu saropah", "2026-05-14", "6296"], ["Bu sri", "2026-05-18", "0179"], ["Mas Fauzi", "2026-11-07", "7869"],
    ["Mas Gio", "2026-05-22", "8205"], ["Mbak Dian", "2025-07-23", "8841"], ["Mbak Dian Vino", "2025-08-05", "5324"],
    ["Mbak Dona", "2025-07-01", "2522"], ["Mbak Ida", "2025-07-03", "7126"], ["Mbak iin", "2025-07-01", "4229"],
    ["Mbak kasih", "2026-09-14", "5046"], ["Mbak Lia", "2025-07-01", "2527"], ["Mbak naima", "2026-08-31", "1384"],
    ["Mbak nia", "2026-10-19", "0817"], ["Mbak Retno", "2025-07-01", "3626"], ["Mbak siti", "2025-09-18", "7490"],
    ["Mbak Tika", "2025-07-01", "6314"], ["Mbak Tina", "2025-07-01", "7400"], ["Mbak Waroh", "2025-07-01", "4139"],
    ["Pak Hafid", "2025-08-04", "2956"], ["Pak Imam", "2025-08-10", "1264"], ["Pak mat", "2026-11-27", "7210"],
    ["Pak samsul", "2026-11-30", "0459"],
  ],
};
// Pendaftar apk botol bulan Desember 2026 -> masuk "plg apk baru" (Register TB). [kunci YL, nama, tanggal, 4 digit HP]
const TB_PLG_BARU_DES: Array<[string, string, string, string]> = [
  ["GUSRINA", "Bu Guru Tutuk", "2026-12-05", "3514"],
  ["GUSRINA", "Bunda uul", "2026-12-04", "3111"],
  ["RIA", "Tria", "2026-12-02", "4791"],
  ["SUYIK", "ERIK", "2026-12-02", "9328"],
  ["WAKIAH", "Bu lucky", "2026-12-02", "8653"],
];

async function importPlgApk(db: any): Promise<void> {
  if (db.tbPlgApkImport1) return;
  const repo = bkAdminHandle?.repo;
  if (!repo?.listYl) return;
  let yls: any[] = [];
  try { yls = (await repo.listYl({})) || []; } catch { return; }
  const first = (n: any) => cleanYlName(String(n || "")).trim().split(/\s+/)[0].toUpperCase();
  const tsOf = (tgl: string) => { const [yy, mm, dd] = tgl.split("-").map(Number); return Date.UTC(yy, mm - 1, dd, 5, 0, 0); };
  const daftar: any[] = Array.isArray(db.tbPlgDaftar) ? db.tbPlgDaftar : [];
  const dIds = new Set(daftar.map((x: any) => x && x.id));
  const reg: any[] = Array.isArray(db.tbPlgBaru) ? db.tbPlgBaru : [];
  const rIds = new Set(reg.map((x: any) => x && x.id));
  let done = true;
  let added = 0;
  for (const key of Object.keys(TB_PLG_APK)) {
    const y = yls.find((v: any) => first(v.nama) === key);
    if (!y) { done = false; continue; }
    TB_PLG_APK[key].forEach((r, i) => {
      const id = "plgapk-" + key.toLowerCase() + "-" + String(i + 1).padStart(3, "0");
      if (dIds.has(id)) return;
      daftar.push({
        id, ts: tsOf(r[1]), tgl: r[1], yl_id: y.yl_id,
        yl_nama: cleanYlName(y.nama || "") || String(y.yl_id),
        nama: r[0], telp4: r[2], impor: true,
      });
      added++;
    });
  }
  TB_PLG_BARU_DES.forEach((r, i) => {
    const [key, nama, tgl, l4] = r;
    const id = "impbaru2612-" + String(i + 1).padStart(2, "0");
    if (rIds.has(id)) return;
    const y = yls.find((v: any) => first(v.nama) === key);
    if (!y) { done = false; return; }
    // jangan dobel kalau YL sudah memasukkannya lewat aplikasi Register TB
    const dup = reg.some((x: any) => x && x.yl_id === y.yl_id && x.tgl === tgl
      && String(x.nama || "").trim().toLowerCase() === nama.toLowerCase());
    if (dup) return;
    reg.push({
      id, ts: tsOf(tgl), tgl, yl_id: y.yl_id,
      yl_nama: cleanYlName(y.nama || "") || String(y.yl_id),
      telp: "", telp4: l4, nama, jenis: "", impor: true,
    });
    added++;
  });
  if (added) { db.tbPlgDaftar = daftar; db.tbPlgBaru = reg; }
  if (done) db.tbPlgApkImport1 = true;
  if (added || done) await saveData(db);
}

// Daftar plg apk botol = daftar impor + pendaftar baru dari bulan-bulan yang sudah diarsipkan.
// Pendaftar bulan berjalan tampil di "plg apk baru" (db.tbPlgBaru), jadi tidak diulang di sini.
function tbDaftarAll(db: any): any[] {
  const out: any[] = Array.isArray(db.tbPlgDaftar) ? db.tbPlgDaftar.slice() : [];
  const seen = new Set(out.map((x: any) => String(x.yl_id || x.yl_nama || "") + "|" + String(x.nama || "").trim().toLowerCase() + "|" + x.tgl));
  const arc = db.tukarBotolArsip && typeof db.tukarBotolArsip === "object" ? db.tukarBotolArsip : {};
  Object.keys(arc).forEach((m) => {
    (Array.isArray(arc[m]?.plgBaru) ? arc[m].plgBaru : []).forEach((x: any) => {
      if (!x || !x.nama) return;
      const k = String(x.yl_id || x.yl_nama || "") + "|" + String(x.nama || "").trim().toLowerCase() + "|" + x.tgl;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ id: x.id, ts: x.ts, tgl: x.tgl, yl_id: x.yl_id, yl_nama: x.yl_nama, nama: x.nama, telp4: x.telp4 || String(x.telp || "").slice(-4) });
    });
  });
  return out.sort((a, b) => String(b.tgl).localeCompare(String(a.tgl)) || String(a.nama).localeCompare(String(b.nama)));
}


app.get("/api/getTukarBotol", async (req, res) => {
  const db = loadData();
  await importTbDesember(db);
  await importPlgApk(db);
  const ylsLookup = await tbYlLookup(db);
  const cleanRes = cleanTbServerData(db, ylsLookup);
  if (cleanRes.changed) await saveData(db);
  await resolveTbOrphans(db);
  const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : wibYm();
  const ylId = typeof req.query.yl_id === "string" ? req.query.yl_id.trim() : "";
  if (ylId && !(await verifyYlAccess(ylId, String(req.query.token || "")))) {
    return res.status(401).json({ ok: false, error: "Login YL tidak valid." });
  }
  const d = tbMonthData(db, month);
  const ylListAll: any[] = db.ylList || INITIAL_YL_LIST;
  const resolvedIdOf = (x: any): string => {
    if (x.yl_id) return String(x.yl_id);
    const m = x.yl_nama ? tbMatchYl(ylsLookup, x.yl_nama) : null;
    return m ? String(m.yl_id || "") : "";
  };
  const mine = (x: any) => !ylId || resolvedIdOf(x) === ylId;
  const nameOf = (x: any): string => {
    if (x.yl_nama) return x.yl_nama;
    const id = String(x.yl_id || "");
    if (!id) return "";
    const y = ylListAll.find((r: any) => r && (r.kodeYl === id || r.nik === id || r.yl_id === id));
    return y ? cleanYlName(y.nama || "") : "";
  };
  const entries = d.entries.filter(mine).map((x: any) => ({
    ...x,
    yl_id: resolvedIdOf(x),
    yl_nama: x.yl_nama || nameOf(x),
  }));
  const perYl: Record<string, { nama: string; jml: number }> = {};
  entries.forEach((x: any) => {
    const k = x.yl_nama || "";
    const o = perYl[k] || (perYl[k] = { nama: k || "Belum diketahui", jml: 0 });
    o.jml += Number(x.jml) || 0;
  });
  // Daftar YL aktif untuk dropdown admin (supaya semua YL tampil, juga yang belum punya data)
  const yls = (db.ylList || INITIAL_YL_LIST)
    .filter((y: any) => !y.status || y.status === "Aktif")
    .map((y: any) => cleanYlName(y.nama || ""))
    .filter(Boolean);
  res.json({
    ok: true, month, arsip: d.arsip, entries,
    plgBaru: d.plgBaru.filter(mine).map((x: any) => ({
      ...x,
      yl_id: resolvedIdOf(x),
      yl_nama: x.yl_nama || nameOf(x),
    })),
    plgDaftar: tbDaftarAll(db).filter(mine).map((x: any) => ({
      id: x.id, tgl: x.tgl, nama: x.nama, telp4: x.telp4 || "",
      yl_id: resolvedIdOf(x), yl_nama: x.yl_nama || nameOf(x),
    })),
    perYl: Object.values(perYl),
    yls: ylId ? [] : yls,
    total: entries.reduce((a: number, x: any) => a + (Number(x.jml) || 0), 0),
  });
});

// Admin: tetapkan YL secara manual untuk catatan TB yang pemiliknya belum diketahui
app.post("/api/tbAssign", async (req, res) => {
  const db = loadData();
  if (!isManagerReq(req, db)) {
    return res.status(401).json({ ok: false, error: "Otentikasi admin diperlukan." });
  }
  const id = String((req.body && req.body.id) || "").trim();
  const nama = cleanYlName(String((req.body && req.body.yl_nama) || "")).slice(0, 80);
  if (!id || !nama) return res.status(400).json({ ok: false, error: "Data tidak lengkap." });
  const ylsLookup = await tbYlLookup(db);
  const matched = tbMatchYl(ylsLookup, nama);
  const ylId = matched ? String(matched.yl_id || "") : "";
  const resolvedName = matched ? matched.nama : nama;
  let hit = 0;
  const apply = (arr: any) => (Array.isArray(arr) ? arr : []).forEach((x: any) => {
    if (x && x.id === id) { x.yl_nama = resolvedName; if (ylId) x.yl_id = ylId; hit++; }
  });
  apply(db.tukarBotol); apply(db.tbPlgBaru);
  if (!hit) return res.status(404).json({ ok: false, error: "Catatan tidak ditemukan." });
  await saveData(db);
  res.json({ ok: true });
});

app.post("/api/tbDelete", async (req, res) => {
  const body = req.body || {};
  const id = String(body.id || "").trim();
  if (!id) return res.status(400).json({ ok: false, error: "ID kosong." });
  const db = loadData();
  const isMgr = isManagerReq(req, db);
  const ylId = String(body.yl_id || "").trim();
  const token = String(body.token || body.sessionToken || "");
  if (!isMgr && (!ylId || !(await verifyYlAccess(ylId, token)))) {
    return res.status(401).json({ ok: false, error: "Otentikasi diperlukan untuk menghapus Tukar Botol." });
  }

  const ylsLookup = await tbYlLookup(db);
  const list: any[] = Array.isArray(db.tukarBotol) ? db.tukarBotol : [];
  const target = list.find((x: any) => x && String(x.id) === id);
  if (!target) {
    return res.json({ ok: true, missing: true });
  }
  if (!isMgr) {
    const resolvedOwner = target.yl_id
      ? String(target.yl_id)
      : String((target.yl_nama && tbMatchYl(ylsLookup, target.yl_nama)?.yl_id) || "");
    if (resolvedOwner !== ylId) {
      return res.status(403).json({ ok: false, error: "Catatan ini bukan milik akun YL yang aktif." });
    }
  }

  db.tukarBotol = list.filter((x: any) => x && String(x.id) !== id);
  await saveData(db);
  res.json({ ok: true, deleted: true });
});

app.get("/api/getPlgPjlData", async (req, res) => {
  const db = loadData();
  const ylList = db.ylList || INITIAL_YL_LIST;
  // FIX: dulu selalu pakai bulan berjalan (new Date()) dan mengembalikan SEMUA transaksi
  // tanpa filter bulan sama sekali. Sekarang terima query ?month=YYYY-MM (dipakai saat
  // membuka data arsip, misal bulan Juli) untuk memfilter data sesuai bulan yang diminta.
  const requestedMonth = (typeof req.query.month === "string" && req.query.month) || new Date().toISOString().substring(0, 7);
  const breakdownRealisasiMonth = (db.breakdownRealisasi && db.breakdownRealisasi[requestedMonth]) || {};
  
  let realisasiPembagi = 15;
  const brKeys = Object.keys(breakdownRealisasiMonth);
  if (brKeys.length > 0) {
    const p = breakdownRealisasiMonth[brKeys[0]]?.pembagiTanggal;
    if (p && Number(p) > 0) realisasiPembagi = Number(p);
  }

  const pembagiManager = realisasiPembagi;

  const allTransactions = db.transactions || [];
  // Kalau ?month= diberikan secara eksplisit (dipakai fitur arsip), filter transaksi
  // supaya hanya menampilkan data bulan itu. Kalau tidak ada query month, perilaku lama
  // (tanpa filter) dipertahankan supaya tampilan live yang sudah ada tidak berubah.
  const filteredTransactions = (typeof req.query.month === "string" && req.query.month)
    ? allTransactions.filter((t: any) => typeof t.tanggal === "string" && t.tanggal.startsWith(requestedMonth))
    : allTransactions;

  res.json({
    ok: true,
    ylList,
    pembagiManager,
    month: requestedMonth,
    transactions: filteredTransactions,
    potensiTembus: db.potensiTembus || {},
    breakdownRealisasiMap: breakdownRealisasiMonth
  });
});

function findYlPhoto(photos: Record<string, string> | undefined, queryName: string, db: any): string {
  if (!photos || typeof photos !== "object" || !queryName) return "";
  const qClean = cleanYlName(queryName).toLowerCase().trim();
  const qArea = areaPrefix(queryName);

  // 1. Exact key match
  if (photos[queryName]) return photos[queryName];

  // 2. Clean name match (case-insensitive)
  for (const [key, val] of Object.entries(photos)) {
    if (!val) continue;
    const kClean = cleanYlName(key).toLowerCase().trim();
    if (kClean && kClean === qClean) return val;
  }

  // 3. Area match
  if (qArea) {
    if (photos[qArea]) return photos[qArea];
    for (const [key, val] of Object.entries(photos)) {
      if (!val) continue;
      if (sameArea(areaPrefix(key), qArea)) return val;
    }
    if (Array.isArray(db.ylList)) {
      const yl = db.ylList.find((y: any) => sameArea(y.area, qArea));
      if (yl) {
        const ylClean = cleanYlName(yl.nama).toLowerCase().trim();
        for (const [key, val] of Object.entries(photos)) {
          if (!val) continue;
          const kClean = cleanYlName(key).toLowerCase().trim();
          if (kClean === ylClean || key === yl.nama) return val;
        }
      }
    }
  }

  return "";
}

// Menyimpan foto YL (dipakai endpoint admin dan unggahan dari BK). Mengembalikan alamat/data foto yang tersimpan.
async function persistYlFoto(db: any, nama: string, rawFoto: string): Promise<string> {
  if (!db.ylPhotos) db.ylPhotos = {};

  const clean = cleanYlName(nama) || nama;
  const foto = await storeImage("foto", clean, await compressBase64Image(rawFoto, 300, 75));

  // Simpan HANYA 1 salinan kanonikal (findYlPhoto sudah mendukung pencarian fleksibel nama/area/clean)
  db.ylPhotos[clean] = foto;
  if (!db.ylPhotoAt || typeof db.ylPhotoAt !== "object") db.ylPhotoAt = {};
  db.ylPhotoAt[clean] = Date.now(); // waktu ubah foto: dipakai HP BK untuk tahu foto mana yang terbaru
  // Hapus kunci duplikat lama jika ada agar database tetap bersih dan ramping
  if (clean !== nama && db.ylPhotos[nama]) delete db.ylPhotos[nama];
  const namaPrefix = areaPrefix(nama);
  if (namaPrefix && namaPrefix !== clean && db.ylPhotos[namaPrefix]) delete db.ylPhotos[namaPrefix];
  
  // Jangan menempelkan string base64 foto ke db.ylList agar main_db_ylList tetap ringan (menghemat egress Supabase)
  if (Array.isArray(db.ylList)) {
    const yl = db.ylList.find((y: any) => y.nama === nama || cleanYlName(y.nama) === clean);
    if (yl && yl.foto) {
      delete yl.foto;
    }
  }
  
  safeWriteFile(DATA_FILE, JSON.stringify(db));

  // Simpan ke Supabase Media (Akun Baru)
  let savedToMedia = false;
  if (supabaseMedia) {
    try {
      const { error } = await (supabaseMedia.from("app_store") as any).upsert([
        {
          key: "main_db_ylPhotos",
          data: db.ylPhotos,
          updated_at: new Date().toISOString()
        }
      ], { onConflict: "key" });
      if (!error) {
        savedToMedia = true;
        if (supabase) {
          try {
            await (supabase.from("app_store") as any).delete().eq("key", "main_db_ylPhotos");
          } catch {}
        }
      } else {
        console.warn("[Supabase Media] Gagal simpan ylPhotos ke media Supabase:", error.message);
      }
    } catch (err) {
      console.error("[Supabase Media] Exception save ylPhotos:", err);
    }
  }

  // Fallback cadangan ke Supabase Lama HANYA jika Supabase Media belum aktif / gagal
  if (!savedToMedia && supabase) {
    try {
      await (supabase.from("app_store") as any).upsert([
        {
          key: "main_db_ylPhotos",
          data: db.ylPhotos,
          updated_at: new Date().toISOString()
        }
      ], { onConflict: "key" });
    } catch (err) {
      console.error("[Supabase] Gagal menyimpan ylPhotos ke Supabase lama:", err);
    }
  }

  return foto;
}

app.post("/api/saveYlFoto", async (req, res) => {
  const db = loadData();
  const { nama, foto: rawFoto } = req.body;
  if (!nama) return res.status(400).json({ ok: false, message: "Nama required" });
  const foto = await persistYlFoto(db, nama, rawFoto);
  await saveData(db); // simpan juga waktu ubah foto (ylPhotoAt)
  triggerBkMasterSync(db, { oleh: "auto_foto" });
  res.json({ ok: true, foto });
});

app.get("/api/getYlFoto", async (req, res) => {
  const db = loadData();
  const nama = String(req.query.nama || "");
  if (!db.ylPhotos) db.ylPhotos = {};
  
  let foto = findYlPhoto(db.ylPhotos, nama, db);
  if (!foto && Array.isArray(db.ylList)) {
    const yl = db.ylList.find((y: any) => y.nama === nama || cleanYlName(y.nama) === cleanYlName(nama));
    if (yl && yl.foto) foto = yl.foto;
  }

  // 1. Lazy-load dari Supabase Media jika foto belum ada di memori dan belum pernah dimuat
  if (!foto && supabaseMedia && !ylPhotosRemoteLoaded) {
    try {
      const { data: row, error } = await (supabaseMedia.from("app_store") as any)
        .select("data")
        .eq("key", "main_db_ylPhotos")
        .maybeSingle();
      if (!error && row && row.data) {
        db.ylPhotos = { ...db.ylPhotos, ...row.data };
        foto = findYlPhoto(db.ylPhotos, nama, db);
        ylPhotosRemoteLoaded = true;
      }
    } catch (err) {
      console.warn("[Supabase Media] Gagal lazy-load ylPhotos:", err);
    }
  }

  // 2. Fallback ke Supabase Lama jika di Supabase Media belum ada
  if (!foto && supabase && !ylPhotosRemoteLoaded) {
    try {
      const { data: row } = await (supabase.from("app_store") as any)
        .select("data")
        .eq("key", "main_db_ylPhotos")
        .maybeSingle();
      if (row && row.data) {
        db.ylPhotos = { ...db.ylPhotos, ...row.data };
        foto = findYlPhoto(db.ylPhotos, nama, db);
      }
      ylPhotosRemoteLoaded = true;
    } catch (err) {
      console.warn("[Supabase] Gagal lazy-load ylPhotos dari akun lama:", err);
    }
  }

  res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
  res.json({ ok: true, foto });
});

app.get("/api/getAllYlPhotos", async (_req, res) => {
  const db = loadData();
  if (!db.ylPhotos) db.ylPhotos = {};

  if (supabaseMedia && !ylPhotosRemoteLoaded) {
    try {
      const { data: row } = await (supabaseMedia.from("app_store") as any)
        .select("data")
        .eq("key", "main_db_ylPhotos")
        .maybeSingle();
      if (row && row.data) {
        db.ylPhotos = { ...db.ylPhotos, ...row.data };
        ylPhotosRemoteLoaded = true;
      }
    } catch {}
  }
  if (supabase && !ylPhotosRemoteLoaded) {
    try {
      const { data: row } = await (supabase.from("app_store") as any)
        .select("data")
        .eq("key", "main_db_ylPhotos")
        .maybeSingle();
      if (row && row.data) {
        db.ylPhotos = { ...db.ylPhotos, ...row.data };
        ylPhotosRemoteLoaded = true;
      }
    } catch {}
  }

  res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
  res.json({ ok: true, photos: db.ylPhotos || {} });
});

app.post("/api/saveRealisasiPotensiYL", async (req, res) => {
  const data = req.body;
  const db = loadData();
  
  if (!db.transactions) db.transactions = [];
  
  const ylList = db.ylList || INITIAL_YL_LIST;
  const rawName = String(data.nama || "").trim();
  const cleanName = cleanYlName(rawName);
  let area: string | null = areaPrefix(rawName) || null;

  const ylMatch = ylList.find((y: any) => 
    (cleanName && cleanYlName(y.nama || "").toLowerCase() === cleanName.toLowerCase()) ||
    (y.area === rawName) ||
    (y.nama === rawName) ||
    (area && (sameArea(y.area, area) || sameArea(areaFromName(y.nama), area)))
  );

  if (ylMatch && !area) {
    area = ylMatch.area;
  }
  const cleanYl = ylMatch ? cleanYlName(ylMatch.nama) : cleanName;
  const standardFullName = area ? `${area} - ${cleanYl || rawName}` : rawName;

  let idx = db.transactions.findIndex((t: any) => {
    const matchDate = t.tanggal === data.tanggal;
    const matchYl = (t.nama === data.nama) ||
                    (area && (sameArea(t.area, area) || (t.nama && sameArea(areaFromName(t.nama), area)))) ||
                    (cleanName && cleanYlName(t.nama || "") === cleanName);
    return matchDate && matchYl;
  });
  
  const rmh_yo = Number(data.sektor?.rmh?.yo) || 0;
  const rmh_om = Number(data.sektor?.rmh?.om) || 0;
  const rmh_os = Number(data.sektor?.rmh?.os) || 0;
  const rmh_yt = Number(data.sektor?.rmh?.yt) || 0;

  const psr_yo = Number(data.sektor?.psr?.yo) || 0;
  const psr_om = Number(data.sektor?.psr?.om) || 0;
  const psr_os = Number(data.sektor?.psr?.os) || 0;
  const psr_yt = Number(data.sektor?.psr?.yt) || 0;

  const skh_yo = Number(data.sektor?.skh?.yo) || 0;
  const skh_om = Number(data.sektor?.skh?.om) || 0;
  const skh_os = Number(data.sektor?.skh?.os) || 0;
  const skh_yt = Number(data.sektor?.skh?.yt) || 0;

  const ktr_yo = Number(data.sektor?.ktr?.yo) || 0;
  const ktr_om = Number(data.sektor?.ktr?.om) || 0;
  const ktr_os = Number(data.sektor?.ktr?.os) || 0;
  const ktr_yt = Number(data.sektor?.ktr?.yt) || 0;

  const tk_yo = Number(data.sektor?.tk?.yo) || 0;
  const tk_om = Number(data.sektor?.tk?.om) || 0;
  const tk_os = Number(data.sektor?.tk?.os) || 0;
  const tk_yt = Number(data.sektor?.tk?.yt) || 0;

  const ib_yo = Number(data.sektor?.ib?.yo) || 0;
  const ib_om = Number(data.sektor?.ib?.om) || 0;
  const ib_os = Number(data.sektor?.ib?.os) || 0;
  const ib_yt = Number(data.sektor?.ib?.yt) || 0;

  const tot_yo = rmh_yo + psr_yo + skh_yo + ktr_yo + tk_yo + ib_yo;
  const tot_om = rmh_om + psr_om + skh_om + ktr_om + tk_om + ib_om;
  const tot_os = rmh_os + psr_os + skh_os + ktr_os + tk_os + ib_os;
  const tot_yt = rmh_yt + psr_yt + skh_yt + ktr_yt + tk_yt + ib_yt;

  const updates = {
    rmh_yo, rmh_om, rmh_os, rmh_yt,
    psr_yo, psr_om, psr_os, psr_yt,
    skh_yo, skh_om, skh_os, skh_yt,
    ktr_yo, ktr_om, ktr_os, ktr_yt,
    tk_yo, tk_om, tk_os, tk_yt,
    ib_yo, ib_om, ib_os, ib_yt,
    tot_yo, tot_om, tot_os, tot_yt,
    pb_p: Number(data.pb_p) || 0, pb_s: Number(data.pb_s) || 0,
    apk_plg: Number(data.apk_plg) || 0, apk_botol: Number(data.apk_botol) || 0,
    f_plg: Number(data.f_plg) || 0, f_rk: Number(data.f_rk) || 0, f_ra: Number(data.f_ra) || 0, f_rb: Number(data.f_rb) || 0
  };

  const lockBb = idx !== -1 && hasLhppBb(db, data.tanggal, area, cleanName);
  const bbUpdates = lockBb ? {} : {
    bb_yo: Number(data.bb_yo) || 0, bb_om: Number(data.bb_om) || 0,
    bb_os: Number(data.bb_os) || 0, bb_yt: Number(data.bb_yt) || 0
  };

  if (idx !== -1) {
    db.transactions[idx] = {
      ...db.transactions[idx],
      area: area || db.transactions[idx].area,
      nama: standardFullName,
      ...updates,
      ...bbUpdates
    };
  } else {
    db.transactions.push({
      tanggal: data.tanggal,
      nama: standardFullName,
      area: area || "",
      ...updates,
      ...bbUpdates
    });
  }

  // Sinkronkan otomatis ke db.breakdownRealisasi agar Admin langsung melihat angka total dan tidak tertimpa
  if (data.tanggal && area) {
    const month = data.tanggal.substring(0, 7);
    const day = String(parseInt(data.tanggal.substring(8, 10), 10));
    if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
    if (!db.breakdownRealisasi[month]) db.breakdownRealisasi[month] = {};
    if (!db.breakdownRealisasi[month][area]) db.breakdownRealisasi[month][area] = { days: {}, pembagiTanggal: 0 };
    if (!db.breakdownRealisasi[month][area].days) db.breakdownRealisasi[month][area].days = {};
    
    db.breakdownRealisasi[month][area].days[day] = {
      yo: tot_yo,
      om: tot_om,
      os: tot_os,
      yt: tot_yt
    };
  }

  db.transactions = deduplicateTransactions(db.transactions);
  
  await saveData(db);
  if (data.tanggal) {
    const currentWibYm = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
    const txMonth = String(data.tanggal).slice(0, 7);
    triggerBkMasterSync(db, {
      bulan: txMonth >= currentWibYm ? txMonth : currentWibYm,
      areas: area ? [area] : undefined,
      oleh: "auto_realisasi",
    });
  }
  res.json({ ok: true });
});

app.post("/api/saveBatchRealisasiPotensiYL", async (req, res) => {
  try {
    const { updates, nama } = req.body;
    if (!Array.isArray(updates) || updates.length === 0) {
      return res.json({ ok: true, count: 0 });
    }

    const db = loadData();
    if (!db.transactions) db.transactions = [];

    const ylList = db.ylList || INITIAL_YL_LIST;

    updates.forEach((data: any) => {
      if (!data || !data.tanggal) return;

      const rawItemName = String(data.nama || nama || updates[0]?.nama || "").trim();
      const cleanName = cleanYlName(rawItemName);
      let itemArea: string | null = areaPrefix(rawItemName) || null;

      const ylMatch = ylList.find((y: any) => 
        (cleanName && cleanYlName(y.nama || "").toLowerCase() === cleanName.toLowerCase()) ||
        (y.area === rawItemName) ||
        (y.nama === rawItemName) ||
        (itemArea && (y.area === itemArea || String(y.nama).startsWith(itemArea)))
      );
      if (ylMatch && !itemArea) {
        itemArea = ylMatch.area;
      }
      const cleanYl = ylMatch ? cleanYlName(ylMatch.nama) : cleanName;
      const standardFullName = itemArea ? `${itemArea} - ${cleanYl || rawItemName}` : rawItemName;

      const rmh_yo = Number(data.sektor?.rmh?.yo) || 0;
      const rmh_om = Number(data.sektor?.rmh?.om) || 0;
      const rmh_os = Number(data.sektor?.rmh?.os) || 0;
      const rmh_yt = Number(data.sektor?.rmh?.yt) || 0;

      const psr_yo = Number(data.sektor?.psr?.yo) || 0;
      const psr_om = Number(data.sektor?.psr?.om) || 0;
      const psr_os = Number(data.sektor?.psr?.os) || 0;
      const psr_yt = Number(data.sektor?.psr?.yt) || 0;

      const skh_yo = Number(data.sektor?.skh?.yo) || 0;
      const skh_om = Number(data.sektor?.skh?.om) || 0;
      const skh_os = Number(data.sektor?.skh?.os) || 0;
      const skh_yt = Number(data.sektor?.skh?.yt) || 0;

      const ktr_yo = Number(data.sektor?.ktr?.yo) || 0;
      const ktr_om = Number(data.sektor?.ktr?.om) || 0;
      const ktr_os = Number(data.sektor?.ktr?.os) || 0;
      const ktr_yt = Number(data.sektor?.ktr?.yt) || 0;

      const tk_yo = Number(data.sektor?.tk?.yo) || 0;
      const tk_om = Number(data.sektor?.tk?.om) || 0;
      const tk_os = Number(data.sektor?.tk?.os) || 0;
      const tk_yt = Number(data.sektor?.tk?.yt) || 0;

      const ib_yo = Number(data.sektor?.ib?.yo) || 0;
      const ib_om = Number(data.sektor?.ib?.om) || 0;
      const ib_os = Number(data.sektor?.ib?.os) || 0;
      const ib_yt = Number(data.sektor?.ib?.yt) || 0;

      const tot_yo = rmh_yo + psr_yo + skh_yo + ktr_yo + tk_yo + ib_yo;
      const tot_om = rmh_om + psr_om + skh_om + ktr_om + tk_om + ib_om;
      const tot_os = rmh_os + psr_os + skh_os + ktr_os + tk_os + ib_os;
      const tot_yt = rmh_yt + psr_yt + skh_yt + ktr_yt + tk_yt + ib_yt;

      const hasAnyValue = tot_yo > 0 || tot_om > 0 || tot_os > 0 || tot_yt > 0 ||
        Number(data.bb_yo) > 0 || Number(data.bb_om) > 0 || Number(data.bb_os) > 0 || Number(data.bb_yt) > 0 ||
        Number(data.pb_p) > 0 || Number(data.pb_s) > 0 ||
        Number(data.apk_plg) > 0 || Number(data.apk_botol) > 0 ||
        Number(data.f_plg) > 0 || Number(data.f_rk) > 0 || Number(data.f_ra) > 0 || Number(data.f_rb) > 0;

      let idx = db.transactions.findIndex((t: any) => {
        const matchDate = t.tanggal === data.tanggal;
        const matchYl = (t.nama === rawItemName) ||
                        (itemArea && (t.area === itemArea || (t.nama && String(t.nama).startsWith(itemArea)))) ||
                        (cleanName && cleanYlName(t.nama || "") === cleanName);
        return matchDate && matchYl;
      });

      const itemUpdates = {
        rmh_yo, rmh_om, rmh_os, rmh_yt,
        psr_yo, psr_om, psr_os, psr_yt,
        skh_yo, skh_om, skh_os, skh_yt,
        ktr_yo, ktr_om, ktr_os, ktr_yt,
        tk_yo, tk_om, tk_os, tk_yt,
        ib_yo, ib_om, ib_os, ib_yt,
        tot_yo, tot_om, tot_os, tot_yt,
        pb_p: Number(data.pb_p) || 0, pb_s: Number(data.pb_s) || 0,
        apk_plg: Number(data.apk_plg) || 0, apk_botol: Number(data.apk_botol) || 0,
        f_plg: Number(data.f_plg) || 0, f_rk: Number(data.f_rk) || 0, f_ra: Number(data.f_ra) || 0, f_rb: Number(data.f_rb) || 0
      };

      const lockBb = idx !== -1 && hasLhppBb(db, data.tanggal, itemArea, cleanName);
      const bbUpdates = lockBb ? {} : {
        bb_yo: Number(data.bb_yo) || 0, bb_om: Number(data.bb_om) || 0,
        bb_os: Number(data.bb_os) || 0, bb_yt: Number(data.bb_yt) || 0
      };

      if (idx !== -1) {
        db.transactions[idx] = {
          ...db.transactions[idx],
          area: itemArea || db.transactions[idx].area,
          nama: standardFullName,
          ...itemUpdates,
          ...bbUpdates
        };
      } else if (hasAnyValue) {
        db.transactions.push({
          tanggal: data.tanggal,
          nama: standardFullName,
          area: itemArea || "",
          ...itemUpdates,
          ...bbUpdates
        });
      }

      // Sinkronkan ke breakdownRealisasi
      if (data.tanggal && itemArea) {
        const month = data.tanggal.substring(0, 7);
        const day = String(parseInt(data.tanggal.substring(8, 10), 10));
        if (!db.breakdownRealisasi) db.breakdownRealisasi = {};
        if (!db.breakdownRealisasi[month]) db.breakdownRealisasi[month] = {};
        if (!db.breakdownRealisasi[month][itemArea]) db.breakdownRealisasi[month][itemArea] = { days: {}, pembagiTanggal: 0 };
        if (!db.breakdownRealisasi[month][itemArea].days) db.breakdownRealisasi[month][itemArea].days = {};
        
        db.breakdownRealisasi[month][itemArea].days[day] = {
          yo: tot_yo,
          om: tot_om,
          os: tot_os,
          yt: tot_yt
        };
      }
    });

    db.transactions = deduplicateTransactions(db.transactions);
    cleanEmptyTransactions(db);
    await saveData(db);
    const currentWibYm = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
    const latestMonth = updates.reduce((acc: string, u: any) => {
      const m = typeof u?.tanggal === "string" ? u.tanggal.slice(0, 7) : "";
      return m > acc ? m : acc;
    }, "");
    triggerBkMasterSync(db, {
      bulan: latestMonth >= currentWibYm ? latestMonth : currentWibYm,
      oleh: "auto_realisasi",
    });

    res.json({ ok: true, count: updates.length });
  } catch (err: any) {
    console.error("Error in saveBatchRealisasiPotensiYL:", err);
    res.status(500).json({ ok: false, error: err?.message || "Gagal menyimpan batch" });
  }
});

app.post("/api/savePotensiTembus", async (req, res) => {
  const data = req.body;
  const db = loadData();
  
  if (!db.potensiTembus) db.potensiTembus = {};
  if (!db.potensiTembus[data.bulan]) db.potensiTembus[data.bulan] = {};
  
  const val = {
    skhTotal: Number(data.skhTotal) || 0, skhTembus: Number(data.skhTembus) || 0,
    kntrTotal: Number(data.kntrTotal) || 0, kntrTembus: Number(data.kntrTembus) || 0,
    tkoTotal: Number(data.tkoTotal) || 0, tkoTembus: Number(data.tkoTembus) || 0
  };

  const rawName = String(data.nama || "").trim();
  const cleanName = cleanYlName(rawName);
  let areaCode: string | null = areaPrefix(rawName) || null;

  // Cari di ylList jika areaCode belum didapat
  const ylList = db.ylList || INITIAL_YL_LIST;
  const ylMatch = ylList.find((y: any) => 
    (cleanName && cleanYlName(y.nama || "").toLowerCase() === cleanName.toLowerCase()) ||
    (y.area === rawName) ||
    (y.nama === rawName)
  );
  if (ylMatch && !areaCode) {
    areaCode = ylMatch.area;
  }
  const ylClean = ylMatch ? cleanYlName(ylMatch.nama || "") : cleanName;

  db.potensiTembus[data.bulan][rawName] = val;
  if (cleanName) db.potensiTembus[data.bulan][cleanName] = val;
  if (ylClean) db.potensiTembus[data.bulan][ylClean] = val;
  if (areaCode) {
    db.potensiTembus[data.bulan][areaCode] = val;
    db.potensiTembus[data.bulan][`${areaCode} - ${ylClean || cleanName}`] = val;
  }
  
  await saveData(db);
  res.json({ ok: true });
});

app.get("/api/getPotensiTembus", async (req, res) => {
  const { bulan, nama } = req.query;
  const db = loadData();
  
  if (db.potensiTembus) {
    const reqMonth = (bulan as string) || "";
    const reqName = String(nama || "").trim();
    const cleanReq = cleanYlName(reqName).toLowerCase();
    let areaReq: string | null = areaPrefix(reqName) || null;

    const ylList = db.ylList || INITIAL_YL_LIST;
    const ylMatch = ylList.find((y: any) => 
      (cleanReq && cleanYlName(y.nama || "").toLowerCase() === cleanReq) ||
      (y.area === reqName) ||
      (y.nama === reqName) ||
      (areaReq && sameArea(y.area, areaReq))
    );
    if (ylMatch && !areaReq) {
      areaReq = ylMatch.area;
    }
    const matchedClean = ylMatch ? cleanYlName(ylMatch.nama || "").toLowerCase() : "";

    const findInMonth = (monthData: any) => {
      if (!monthData || typeof monthData !== "object") return null;
      if (monthData[reqName]) return monthData[reqName];
      if (cleanReq && monthData[cleanReq]) return monthData[cleanReq];
      if (areaReq && monthData[areaReq]) return monthData[areaReq];
      if (matchedClean && monthData[matchedClean]) return monthData[matchedClean];
      if (ylMatch?.nama && monthData[ylMatch.nama]) return monthData[ylMatch.nama];
      if (areaReq && ylMatch && monthData[`${areaReq} - ${ylMatch.nama}`]) return monthData[`${areaReq} - ${ylMatch.nama}`];

      const matchKey = Object.keys(monthData).find(k => {
        const ck = cleanYlName(k).toLowerCase();
        return (ck && (ck === cleanReq || ck === matchedClean)) || 
               (areaReq && (k === areaReq || k.startsWith(areaReq) || sameArea(areaPrefix(k), areaReq)));
      });
      return matchKey ? monthData[matchKey] : null;
    };

    let found = findInMonth(db.potensiTembus[reqMonth]);

    if (!found) {
      const sortedMonths = Object.keys(db.potensiTembus).sort().reverse();
      for (const m of sortedMonths) {
        found = findInMonth(db.potensiTembus[m]);
        if (found) break;
      }
    }

    if (found) {
      return res.json({ data: found });
    }
  }
  res.json({ data: null });
});


const handleExportRealisasi = async (req: any, res: any) => {
  try {
    const XLSX = await import("xlsx");
    const db = loadData();
    const wb = XLSX.utils.book_new();

    const monthParam = req.method === "POST" ? (req.body?.month || req.query?.month) : req.query?.month;
    const selectedMonth = (monthParam && typeof monthParam === "string" && /^\d{4}-\d{2}$/.test(monthParam))
      ? monthParam
      : (new Date().toISOString().slice(0, 7));

    let txs: any[] = [];
    let breakdownRealisasi: Record<string, any> = {};
    let potensiTembusData: any = {};
    let customYlList: any[] = db.ylList || [];

    // 1. Jika dikirim via POST dengan payload dari client (misal dari ArchiveEditor snapshot)
    if (req.method === "POST" && req.body) {
      if (Array.isArray(req.body.transactions) && req.body.transactions.length > 0) {
        txs = req.body.transactions;
      }
      if (req.body.breakdownRealisasiMap && typeof req.body.breakdownRealisasiMap === "object") {
        breakdownRealisasi = req.body.breakdownRealisasiMap;
      }
      if (req.body.potensiTembus) {
        potensiTembusData = req.body.potensiTembus;
      }
      if (Array.isArray(req.body.ylList) && req.body.ylList.length > 0) {
        customYlList = req.body.ylList;
      }
    }

    // 2. Jika transaksi belum didapat, cari di data berjalan
    if (txs.length === 0) {
      const allTxs = db.transactions || [];
      txs = allTxs.filter((t: any) => (t.tanggal || "").startsWith(selectedMonth));
      if (db.breakdownRealisasi && db.breakdownRealisasi[selectedMonth]) {
        breakdownRealisasi = db.breakdownRealisasi[selectedMonth];
      }
      potensiTembusData = db.potensiTembus || {};
    }

    // 3. Jika masih kosong (bulan arsip), ambil dari monthlyArchives lokal atau Supabase
    if (txs.length === 0) {
      let arcData = db.monthlyArchives?.[selectedMonth];
      if (!arcData && supabase) {
        try {
          const { data: row } = await (supabase.from("app_store") as any)
            .select("data")
            .eq("key", `monthly_archive_${selectedMonth}`)
            .maybeSingle();
          if (row && row.data) {
            arcData = row.data.data || row.data;
          }
        } catch (e: any) {
          console.warn("[exportRealisasi] Error fetching archive:", e?.message || e);
        }
      }
      if (arcData) {
        if (Array.isArray(arcData.transactions)) {
          txs = arcData.transactions;
        }
        if (arcData.breakdownRealisasiMap) {
          breakdownRealisasi = arcData.breakdownRealisasiMap;
        }
        if (arcData.potensiTembus) {
          potensiTembusData = arcData.potensiTembus;
        }
        if (Array.isArray(arcData.ylList)) {
          customYlList = arcData.ylList;
        }
      }
    }
    
    let realisasiPembagi = "";
    const brKeys = Object.keys(breakdownRealisasi);
    if (brKeys.length > 0) {
      realisasiPembagi = breakdownRealisasi[brKeys[0]]?.pembagiTanggal || "";
    }

    const aoa: any[][] = [];
    aoa.push(["Pembagi", realisasiPembagi]);
    aoa.push([]);
    aoa.push([]);
    aoa.push([]);

    const cleanYlNameLocal = (fullName: string): string => {
      if (!fullName) return "";
      return fullName.replace(/^(\d+[\s\-_]+)/, "").trim();
    };

    // 1. Buat daftar canonical YL berdasarkan Area (201..210) agar tidak ada duplikasi nama
    const ylMap = new Map<string, { area: string; nama: string }>();
    if (customYlList && Array.isArray(customYlList)) {
      customYlList.forEach((y: any) => {
        if (y.status !== "Resign" && y.area) {
          const areaKey = String(y.area).trim();
          const cleanName = cleanYlNameLocal(y.nama || "");
          ylMap.set(areaKey, { area: areaKey, nama: cleanName });
        }
      });
    }

    // Periksa apakah ada area di transaksi yang belum terdaftar di ylList
    txs.forEach((t: any) => {
      const areaKey = String(t.area || "").trim() || (t.nama ? areaPrefix(t.nama) : "");
      if (areaKey && !Array.from(ylMap.keys()).some((k: any) => sameArea(k, areaKey))) {
        const cleanName = cleanYlNameLocal(t.nama || "");
        ylMap.set(areaKey, { area: areaKey, nama: cleanName });
      }
    });

    const yls = Array.from(ylMap.values()).sort((a, b) => a.area.localeCompare(b.area, undefined, { numeric: true }));

    const ylData = yls.map(yl => {
      const cleanTargetName = cleanYlNameLocal(yl.nama).toLowerCase();
      // Filter SEMUA transaksi milik area ini (baik yang memakai nama murni maupun prefix "201 - ...")
      const myTxs = txs.filter((t: any) => {
        const tArea = String(t.area || "").trim();
        const tNama = String(t.nama || "").trim();
        const cleanTNama = cleanYlNameLocal(tNama).toLowerCase();

        if (tArea && tArea === yl.area) return true;
        if (tNama.startsWith(yl.area)) return true;
        if (cleanTargetName && cleanTNama === cleanTargetName) return true;
        return false;
      });

      const data = {
        rmh_yo: 0, rmh_om: 0, rmh_os: 0, rmh_yt: 0,
        psr_yo: 0, psr_om: 0, psr_os: 0, psr_yt: 0,
        skh_yo: 0, skh_om: 0, skh_os: 0, skh_yt: 0,
        ktr_yo: 0, ktr_om: 0, ktr_os: 0, ktr_yt: 0,
        tk_yo: 0, tk_om: 0, tk_os: 0, tk_yt: 0,
        ib_yo: 0, ib_om: 0, ib_os: 0, ib_yt: 0,
        f_plg: 0, f_rb: 0, pb: 0
      };

      myTxs.forEach((t: any) => {
        data.rmh_yo += Number(t.rmh_yo) || 0; data.rmh_om += Number(t.rmh_om) || 0; data.rmh_os += Number(t.rmh_os) || 0; data.rmh_yt += Number(t.rmh_yt) || 0;
        data.psr_yo += Number(t.psr_yo) || 0; data.psr_om += Number(t.psr_om) || 0; data.psr_os += Number(t.psr_os) || 0; data.psr_yt += Number(t.psr_yt) || 0;
        data.skh_yo += Number(t.skh_yo) || 0; data.skh_om += Number(t.skh_om) || 0; data.skh_os += Number(t.skh_os) || 0; data.skh_yt += Number(t.skh_yt) || 0;
        data.ktr_yo += Number(t.ktr_yo) || 0; data.ktr_om += Number(t.ktr_om) || 0; data.ktr_os += Number(t.ktr_os) || 0; data.ktr_yt += Number(t.ktr_yt) || 0;
        data.tk_yo += Number(t.tk_yo) || 0; data.tk_om += Number(t.tk_om) || 0; data.tk_os += Number(t.tk_os) || 0; data.tk_yt += Number(t.tk_yt) || 0;
        data.ib_yo += Number(t.ib_yo) || 0; data.ib_om += Number(t.ib_om) || 0; data.ib_os += Number(t.ib_os) || 0; data.ib_yt += Number(t.ib_yt) || 0;
        data.f_rb += Number(t.f_rb) || 0;
        data.pb += (Number(t.pb_p) || 0) + (Number(t.pb_s) || 0);
      });

      const myTxsSorted = [...myTxs].sort((a: any, b: any) => (a.tanggal || "").localeCompare(b.tanggal || ""));
      const last3Txs = myTxsSorted.slice(-3);
      data.f_plg = last3Txs.reduce((sum: number, t: any) => sum + (Number(t.f_plg) || 0), 0);

      let skhT = 0, skhTm = 0, ktrT = 0, ktrTm = 0, tkoT = 0, tkoTm = 0;
      if (potensiTembusData) {
        const monthData = potensiTembusData[selectedMonth] || potensiTembusData[Object.keys(potensiTembusData).sort().pop() || ""] || {};
        const cleanReq = cleanYlNameLocal(yl.nama).toLowerCase();
        const areaCode = yl.area;
        const matchKey = Object.keys(monthData).find(k => {
          const ck = cleanYlNameLocal(k).toLowerCase();
          return ck === cleanReq || k.startsWith(areaCode);
        });
        const p = monthData[yl.nama] || monthData[yl.area] || (matchKey ? monthData[matchKey] : null);
        if (p) {
          skhT = Number(p.skhTotal) || 0; skhTm = Number(p.skhTembus) || 0;
          ktrT = Number(p.kntrTotal) || 0; ktrTm = Number(p.kntrTembus) || 0;
          tkoT = Number(p.tkoTotal) || 0; tkoTm = Number(p.tkoTembus) || 0;
        } else if (db.plgPjlManual?.[yl.nama] || db.plgPjlManual?.[yl.area]) {
          const plg = db.plgPjlManual[yl.nama] || db.plgPjlManual[yl.area];
          skhT = Number(plg.skhTgt || plg.sklh_total) || 0;
          skhTm = Number(plg.skhTmbs || plg.sklh_tembus) || 0;
          ktrT = Number(plg.kntrTgt || plg.kntr_total) || 0;
          ktrTm = Number(plg.kntrTmbs || plg.kntr_tembus) || 0;
          tkoT = Number(plg.tkTgt || plg.tko_total) || 0;
          tkoTm = Number(plg.tkTmbs || plg.tko_tembus) || 0;
        }
      } else if (db.plgPjlManual?.[yl.nama] || db.plgPjlManual?.[yl.area]) {
        const plg = db.plgPjlManual[yl.nama] || db.plgPjlManual[yl.area];
        skhT = Number(plg.skhTgt || plg.sklh_total) || 0;
        skhTm = Number(plg.skhTmbs || plg.sklh_tembus) || 0;
        ktrT = Number(plg.kntrTgt || plg.kntr_total) || 0;
        ktrTm = Number(plg.kntrTmbs || plg.kntr_tembus) || 0;
        tkoT = Number(plg.tkTgt || plg.tko_total) || 0;
        tkoTm = Number(plg.tkTmbs || plg.tko_tembus) || 0;
      }
      
      const pembagiArea = pickByArea<any>(breakdownRealisasi, yl.area)?.pembagiTanggal || realisasiPembagi || 1;

      return { yl, data, potensi: { skhT, skhTm, ktrT, ktrTm, tkoT, tkoTm }, pembagi: Number(pembagiArea) || 1 };
    });

    // 2. Tambahkan Block TKU DP 1 (TOTAL TIM KESELURUHAN)
    const tkuData = {
      rmh_yo: 0, rmh_om: 0, rmh_os: 0, rmh_yt: 0,
      psr_yo: 0, psr_om: 0, psr_os: 0, psr_yt: 0,
      skh_yo: 0, skh_om: 0, skh_os: 0, skh_yt: 0,
      ktr_yo: 0, ktr_om: 0, ktr_os: 0, ktr_yt: 0,
      tk_yo: 0, tk_om: 0, tk_os: 0, tk_yt: 0,
      ib_yo: 0, ib_om: 0, ib_os: 0, ib_yt: 0,
      f_plg: 0, f_rb: 0, pb: 0
    };
    const tkuPotensi = { skhT: 0, skhTm: 0, ktrT: 0, ktrTm: 0, tkoT: 0, tkoTm: 0 };
    let sumPembagi = 0;

    ylData.forEach(yd => {
      Object.keys(tkuData).forEach(k => {
        (tkuData as any)[k] += (yd.data as any)[k] || 0;
      });
      tkuPotensi.skhT += yd.potensi.skhT;
      tkuPotensi.skhTm += yd.potensi.skhTm;
      tkuPotensi.ktrT += yd.potensi.ktrT;
      tkuPotensi.ktrTm += yd.potensi.ktrTm;
      tkuPotensi.tkoT += yd.potensi.tkoT;
      tkuPotensi.tkoTm += yd.potensi.tkoTm;
      sumPembagi += yd.pembagi;
    });

    const avgPembagi = ylData.length > 0 ? (sumPembagi / ylData.length) : (Number(realisasiPembagi) || 1);
    const tkuItem = {
      yl: { area: "TKU DP 1", nama: "TOTAL TIM" },
      data: tkuData,
      potensi: tkuPotensi,
      pembagi: avgPembagi
    };

    const allBlocksToExport = [ ...ylData, tkuItem ];

    const buildBlock = (ylItem: any) => {
      const b: any[][] = [];
      b.push([ `${ylItem.yl.area}   ${ylItem.yl.nama}`, "AKM", "", "RATA RATA", "", "PERSEN", "" ]);
      const d = ylItem.data;
      const sectors = [
        { label: "RUMAH", keys: ["rmh_yo", "rmh_om", "rmh_os", "rmh_yt"] as const },
        { label: "PASAR", keys: ["psr_yo", "psr_om", "psr_os", "psr_yt"] as const },
        { label: "SEKOLAH", keys: ["skh_yo", "skh_om", "skh_os", "skh_yt"] as const },
        { label: "KANTOR", keys: ["ktr_yo", "ktr_om", "ktr_os", "ktr_yt"] as const },
        { label: "TOKO", keys: ["tk_yo", "tk_om", "tk_os", "tk_yt"] as const },
        { label: "IB", keys: ["ib_yo", "ib_om", "ib_os", "ib_yt"] as const }
      ];

      const totProd = {
        yo: sectors.reduce((sum, s) => sum + (d[s.keys[0]] || 0), 0),
        om: sectors.reduce((sum, s) => sum + (d[s.keys[1]] || 0), 0),
        os: sectors.reduce((sum, s) => sum + (d[s.keys[2]] || 0), 0),
        yt: sectors.reduce((sum, s) => sum + (d[s.keys[3]] || 0), 0),
      };
      const grandTotal = totProd.yo + totProd.om + totProd.os + totProd.yt;
      const fmtP = (num: number, den: number) => den ? `${((num/den)*100).toFixed(2).replace('.',',')}%` : "0,00%";
      const fmtN = (num: number) => num ? Number(num.toFixed(2)) : 0;
      const pembagi = ylItem.pembagi > 0 ? ylItem.pembagi : 1;

      sectors.forEach(sec => {
        const sYo = d[sec.keys[0]] || 0, sOm = d[sec.keys[1]] || 0, sOs = d[sec.keys[2]] || 0, sYt = d[sec.keys[3]] || 0;
        const subTotal = sYo + sOm + sOs + sYt;
        
        b.push([ `${sec.label} YO`, sYo || 0, "", fmtN(sYo/pembagi), "", fmtP(sYo, totProd.yo), "" ]);
        b.push([ `${sec.label} OM`, sOm || 0, "", fmtN(sOm/pembagi), "", fmtP(sOm, totProd.om), "" ]);
        b.push([ `${sec.label} OS`, sOs || 0, "", fmtN(sOs/pembagi), "", fmtP(sOs, totProd.os), "" ]);
        b.push([ `${sec.label} YT`, sYt || 0, subTotal || 0, fmtN(sYt/pembagi), fmtN(subTotal/pembagi), fmtP(sYt, totProd.yt), fmtP(subTotal, grandTotal) ]);
      });

      b.push([ "", totProd.yo || 0, "", fmtN(totProd.yo/pembagi), "", fmtP(totProd.yo, totProd.yo), "" ]);
      b.push([ "", totProd.om || 0, "", fmtN(totProd.om/pembagi), "", fmtP(totProd.om, totProd.om), "" ]);
      b.push([ "", totProd.os || 0, "", fmtN(totProd.os/pembagi), "", fmtP(totProd.os, totProd.os), "" ]);
      b.push([ "total", totProd.yt || 0, grandTotal || 0, fmtN(totProd.yt/pembagi), fmtN(grandTotal/pembagi), fmtP(totProd.yt, totProd.yt), fmtP(grandTotal, grandTotal) ]);

      b.push([ "JLM PLG", d.f_plg || 0, "", "", "", "", "" ]);
      b.push([ "PLG RUTIN", "", "0,00%", "", "", "", "" ]);
      b.push([ "RB", d.f_rb || 0, "", "", "", "", "" ]);
      b.push([ "PB", d.pb || 0, "", "", "", "", "" ]);
      b.push([ "TTL SKLH/TMBS", `${ylItem.potensi.skhT}/${ylItem.potensi.skhTm}`, "", "", "", "", "" ]);
      b.push([ "TTL KNTR/TMBS", `${ylItem.potensi.ktrT}/${ylItem.potensi.ktrTm}`, "", "", "", "", "" ]);
      b.push([ "TTL TKO/TMBS", `${ylItem.potensi.tkoT}/${ylItem.potensi.tkoTm}`, "", "", "", "", "" ]);

      return b;
    };

    for (let i = 0; i < allBlocksToExport.length; i += 2) {
      const block1 = buildBlock(allBlocksToExport[i]);
      const block2 = (i + 1 < allBlocksToExport.length) ? buildBlock(allBlocksToExport[i+1]) : null;

      for (let r = 0; r < 35; r++) {
        const row = [""]; // Col A
        if (block1 && block1[r]) {
          row.push(...block1[r]);
        } else {
          row.push("", "", "", "", "", "", "");
        }
        row.push(""); // Col I (Separator)

        if (block2 && block2[r]) {
          row.push(...block2[r]);
        } else {
          row.push("", "", "", "", "", "", "");
        }
        aoa.push(row);
      }
      aoa.push([]);
      aoa.push([]);
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // Sheet name strictly requested by user: plg pjl(laporan Dp 1)
    XLSX.utils.book_append_sheet(wb, ws, "plg pjl(laporan Dp 1)");

    // Send file
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const downloadFilename = `Laporan_PLG_PJL_DP1_${selectedMonth}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadFilename}"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.send(buffer);
  } catch (error: any) {
    console.error("Export error:", error);
    res.status(500).json({ error: "Failed to export data" });
  }
};

// ---- Unduhan sementara untuk Android WebView ----
// WebView tidak bisa mengunduh blob:/data: URL. Klien menitipkan file ke sini,
// lalu mengunduhnya lewat URL http biasa (Content-Disposition: attachment)
// yang bisa ditangani DownloadListener aplikasi Android.
const tempDownloads = new Map<string, { buf: Buffer; filename: string; mime: string; exp: number }>();
const TEMP_DL_TTL_MS = 5 * 60 * 1000;
const sweepTempDownloads = () => {
  const now = Date.now();
  for (const [k, v] of tempDownloads) if (v.exp < now) tempDownloads.delete(k);
};

app.post("/api/tempDownload", (req, res) => {
  try {
    sweepTempDownloads();
    const { filename, mimeType, base64 } = req.body || {};
    if (!filename || !base64) return res.status(400).json({ ok: false, error: "filename & base64 wajib" });
    if (tempDownloads.size >= 50) return res.status(429).json({ ok: false, error: "Terlalu banyak unduhan tertunda" });
    const buf = Buffer.from(String(base64), "base64");
    const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
    tempDownloads.set(token, {
      buf,
      filename: String(filename).replace(/[\\/:*?"<>|\r\n]+/g, "_"),
      mime: String(mimeType || "application/octet-stream"),
      exp: Date.now() + TEMP_DL_TTL_MS
    });
    res.json({ ok: true, url: `/api/tempDownload/${token}` });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: e?.message || "Gagal menyiapkan unduhan" });
  }
});

app.get("/api/tempDownload/:token", (req, res) => {
  sweepTempDownloads();
  const item = tempDownloads.get(req.params.token);
  if (!item) return res.status(404).send("Tautan unduhan sudah kedaluwarsa. Silakan ulangi dari aplikasi.");
  res.setHeader("Content-Type", item.mime);
  res.setHeader("Content-Length", String(item.buf.length));
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${item.filename.replace(/[^\x20-\x7E]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(item.filename)}`
  );
  res.setHeader("Cache-Control", "no-store");
  res.send(item.buf);
});

app.get("/api/exportRealisasi", handleExportRealisasi);
app.post("/api/exportRealisasi", handleExportRealisasi);

app.post("/api/savePlgPjlManual", async (req, res) => {
  const { area, sklh_total, sklh_tembus, kntr_total, kntr_tembus, tko_total, tko_tembus } = req.body;
  if (!area) return res.status(400).json({ ok: false, error: "Area wajib diisi" });

  const db = loadData();
  if (!db.plgPjlManual) db.plgPjlManual = {};

  db.plgPjlManual[area] = {
    sklh_total: Number(sklh_total || 0),
    sklh_tembus: Number(sklh_tembus || 0),
    kntr_total: Number(kntr_total || 0),
    kntr_tembus: Number(kntr_tembus || 0),
    tko_total: Number(tko_total || 0),
    tko_tembus: Number(tko_tembus || 0)
  };

  await saveData(db);
  res.json({ ok: true, plgPjlManual: db.plgPjlManual });
});

app.post("/api/kirimPlgPjlKeSpreadsheet", async (req, res) => {
  try {
    const { bulan, data } = req.body;
    const db = loadData();
    if (!db.plgPjlSpreadsheetData) db.plgPjlSpreadsheetData = {};
    if (bulan) {
      db.plgPjlSpreadsheetData[bulan] = data;
    }
    await saveData(db);
    res.json({ ok: true, message: "Data Pelanggan & Penjualan berhasil dikirim dan disimpan." });
  } catch (err: any) {
    console.error("Error in kirimPlgPjlKeSpreadsheet:", err);
    res.status(500).json({ ok: false, error: err?.message || "Gagal menyimpan data ke spreadsheet." });
  }
});

// 7. General DP1 Target loading
app.get("/api/getTarget", async (req, res) => {
  const db = loadData();
  const currentMonth = (req.query.month as string) || new Date().toISOString().substring(0, 7);
  const perArea: any = {};
  const total = {
    target: { YO: 0, OM: 0, OS: 0, YT: 0, ALL: 0 },
    bulanLalu: { YO: 0, OM: 0, OS: 0, YT: 0, ALL: 0 },
    tahunLalu: { YO: 0, OM: 0, OS: 0, YT: 0, ALL: 0 }
  };

  const ylList = db.ylList || INITIAL_YL_LIST;
  const names = Object.values(db.ylPins || INITIAL_DATA.ylPins) as string[];
  names.forEach(name => {
    const ylItem = ylList.find((y: any) => y.nama === name);
    let area = ylItem ? ylItem.area : "";
    if (!area) {
      area = areaPrefix(name);
    }
    const tgtObj = getTargetYL(db.targetYL, area, currentMonth) || { target: 0, bln_lalu: 0, thn_lalu: 0, e6: 0 };
    perArea[area] = {
      target: { YO: Math.floor(tgtObj.target * 0.9), OM: Math.floor(tgtObj.target * 0.05), OS: Math.floor(tgtObj.target * 0.03), YT: Math.floor(tgtObj.target * 0.02), ALL: tgtObj.target },
      bulanLalu: { YO: Math.floor(tgtObj.bln_lalu * 0.9), OM: Math.floor(tgtObj.bln_lalu * 0.05), OS: Math.floor(tgtObj.bln_lalu * 0.03), YT: Math.floor(tgtObj.bln_lalu * 0.02), ALL: tgtObj.bln_lalu },
      tahunLalu: { YO: Math.floor(tgtObj.thn_lalu * 0.9), OM: Math.floor(tgtObj.thn_lalu * 0.05), OS: Math.floor(tgtObj.thn_lalu * 0.03), YT: Math.floor(tgtObj.thn_lalu * 0.02), ALL: tgtObj.thn_lalu }
    };
  });

  Object.values(perArea).forEach((a: any) => {
    ['target', 'bulanLalu', 'tahunLalu'].forEach(k => {
      ['YO', 'OM', 'OS', 'YT', 'ALL'].forEach(p => {
        (total as any)[k][p] += a[k][p];
      });
    });
  });

  res.json({ perArea, total });
});

// 8. General Dashboard DP1 (Main statistics card source)
app.get("/api/getDataVersion", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ v: `${DATA_BOOT_ID}-${dataVersion}` });
});

app.get("/api/getDashboardDP1", async (req, res) => {
  const reqMonth = req.query.month as string | undefined;
  const db = loadData();
  const activeMonth = reqMonth || resolveActiveMonth(db);
  const bkMetrics = await getBkMonthMetricsSafe(activeMonth);
  res.json(getCachedDashboardDP1(db, reqMonth, bkMetrics));
});

// 9. Gemini AI Evaluation - Deeper, structured and highly Jember 1 specific
// Ringkasan Evaluasi BK (harian semua YL) untuk konteks Analisa AI admin.
// Sumber sama dengan bagian "Evaluasi BK" di bawah Evaluasi Harian (computeTeamEval, cache 60 dtk).
async function buildBkEvalTextForAi(month: string): Promise<string> {
  const kosong = "Data Evaluasi BK belum tersedia untuk bulan ini (jangan mengarang angka BK).";
  try {
    if (!/^\d{4}-\d{2}$/.test(month) || month < BK_CUTOFF_MONTH || !bkAdminHandle || typeof bkAdminHandle.computeTeamEval !== "function") return kosong;
    let out: any;
    const hit = bkTeamEvalCache.get(month);
    if (hit && Date.now() - hit.at < 60_000) out = hit.data;
    else {
      out = await bkAdminHandle.computeTeamEval(month);
      if (bkTeamEvalCache.size > 6) bkTeamEvalCache.clear();
      bkTeamEvalCache.set(month, { at: Date.now(), data: out });
    }
    const dates = Object.keys(out?.days || {}).sort();
    if (!out?.found || dates.length === 0) return kosong;
    const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
    const yls: any[] = out.yls || [];
    const lines: string[] = [];
    lines.push("Istilah BK: PLG=pelanggan terjadwal, RK=rumah didatangi, RA=ada orang, RB=rumah beli, %Beli=RB/PLG, PB=propaganda baru, tot=total botol.");
    lines.push("PER HARI (tim, 10 hari terakhir yang ada datanya):");
    for (const d of dates.slice(-10)) {
      const t = out.days[d].team || {};
      const pv = out.days[d].prev || {};
      lines.push(`- ${d}: ${t.tot || 0} btl (pagi ${t.pagi || 0}, sore ${t.sore || 0}), ${t.yl || 0} YL, PLG ${t.plg || 0}, RK ${t.rk || 0}, RA ${t.ra || 0}, RB ${t.rb || 0}, %Beli ${pct(t.rb || 0, t.plg || 0)}%, PB ${t.pbN || 0}, pembanding minggu lalu: ${pv.tot || 0} btl`);
    }
    const agg = new Map<number, { tot: number; hari: number; plg: number; rb: number; pb: number }>();
    for (const d of dates) {
      for (const r of out.days[d].rows || []) {
        const a = agg.get(r.i) || { tot: 0, hari: 0, plg: 0, rb: 0, pb: 0 };
        a.tot += r.tot || 0; a.plg += r.plg || 0; a.rb += r.rb || 0; a.pb += r.pbN || 0;
        if ((r.tot || 0) > 0) a.hari++;
        agg.set(r.i, a);
      }
    }
    lines.push("PER YL (akumulasi bulan berjalan, urut botol terbanyak):");
    [...agg.entries()].sort((x, y) => y[1].tot - x[1].tot).forEach(([i, a]) => {
      const y = yls[i] || {};
      lines.push(`- ${y.area ? "Area " + y.area + " " : ""}${y.nama || "YL"}: ${a.tot} btl dalam ${a.hari} hari (rata-rata ${a.hari ? Math.floor(a.tot / a.hari) : 0}/hari), %Beli ${pct(a.rb, a.plg)}%, PB ${a.pb}`);
    });
    return lines.join("\n");
  } catch {
    return kosong;
  }
}

app.post("/api/gemini/evaluate", async (req, res) => {
  const { data, month } = req.body;
  if (!process.env.GEMINI_API_KEY) {
    return res.json({
      insight: "<b>Mode Demo:</b> Kunci API Gemini tidak terkonfigurasi di server. Silakan hubungi admin untuk menyetel GEMINI_API_KEY di panel Secrets agar mendapatkan analisis berbasis AI yang mendalam."
    });
  }

  const bkMonth = /^\d{4}-\d{2}$/.test(String(month || "")) ? String(month) : "";
  const bkText = bkMonth ? await buildBkEvalTextForAi(bkMonth) : "Bulan tidak dikirim, data Evaluasi BK tidak dilampirkan.";

  const prompt = `
Anda adalah konsultan bisnis senior khusus manajemen sales Yakult Lady (YL) Unit DP Jember 1.

PENTING UNTUK DIPAHAMI TERKAIT METRIK:
- "BB" atau "Balik Botol" adalah sisa botol/produk yang tidak terjual di lapangan dan harus dikembalikan (retur).
- Semakin TINGGI nilai BB, artinya semakin BURUK/NEGATIF kinerjanya (karena botol tidak laku).
- Nilai BB yang KECIL atau 0 adalah indikator KINERJA SANGAT BAGUS/POSITIF.
- Tolong pastikan analisis Anda menyoroti BB yang tinggi sebagai masalah (kerugian) dan BB yang rendah sebagai prestasi.

Berikut adalah data kinerja harian tim YL saat ini:
${JSON.stringify(data)}

EVALUASI BK (Buku Kunjungan, dari catatan lapangan tiap YL; bulan ${bkMonth || "-"}):
${bkText}
Gunakan data BK ini bersama data harian di atas. Kaitkan hubungan antara %Beli rumah, PB, dan jumlah botol. Jika data BK kosong, katakan jujur dan jangan mengarang.

Berdasarkan data di atas, tolong berikan analisis performa yang SANGAT mendalam, komprehensif, dan taktis dalam Bahasa Indonesia. Format dalam HTML bersih (gunakan tag seperti <p>, <b>, <ul>, <li>, <strong>, dll) dengan struktur sebagai berikut:

1. <b>🚨 HIGHLIGHT OPERASIONAL UTAMA:</b> Ringkasan singkat performa tim hari ini, termasuk pencapaian target kumulatif dan metrik penting lainnya.
2. <b>🏆 ANALISIS PERFORMA TERBAIK (SQUAD JUARA):</b> YL dengan kinerja terbaik dari segi penjualan, pertumbuhan, propaganda, atau rasio kunjungan. Berikan apresiasi spesifik.
3. <b>⚠️ AREA PERBAIKAN & NEGATIF HIGHLIGHTS:</b> Identifikasi YL yang memerlukan perhatian khusus (misalnya tingkat Balik Botol / BB yang tinggi, atau rasio kunjungan yang rendah). Berikan saran taktis perbaikan rute.
4. <b>📒 EVALUASI BK (BUKU KUNJUNGAN):</b> Ringkas tren harian BK, YL dengan %Beli rumah tertinggi/terendah, dan kaitannya dengan penjualan.
5. <b>💡 REKOMENDASI STRATEGIS & RENCANA AKSI:</b> Rekomendasi konkret untuk Manager DP Jember 1 guna meningkatkan efisiensi operasional tim di lapangan esok hari.
`;

  try {
    const text = await generateGeminiWithRetry({
      contents: prompt,
      temperature: 0.7
    });
    res.json({ insight: text || "Tidak ada analisis yang dihasilkan." });
  } catch (e: any) {
    console.warn("Gemini Evaluate Error, returning structured rule-based evaluation:", e?.message || e);
    const dataRows = data?.dataRows || [];
    let topPerformers: string[] = [];
    let highBb: string[] = [];

    dataRows.forEach((r: any) => {
      const area = String(r[0] || "");
      const nama = String(r[1] || "");
      const sales = Number(r[7]) || 0;
      const bb = Number(r[10]) || 0;
      if (sales >= 250) topPerformers.push(`Area ${area} (${nama}): ${sales} botol/hari`);
      if (bb > 10) highBb.push(`Area ${area} (${nama}): BB ${bb} botol`);
    });

    const fallbackHtml = `
    <div class="space-y-3">
      <p><b>🚨 HIGHLIGHT OPERASIONAL UTAMA:</b> Hasil evaluasi tim DP Jember 1 berdasarkan kalkulasi data transaksi realisasi terkini.</p>
      <p><b>🏆 ANALISIS PERFORMA TERBAIK (SQUAD JUARA):</b></p>
      <ul>
        ${topPerformers.length > 0 ? topPerformers.map(t => `<li><b>${t}</b> - Memenuhi standar penjualan minimal (>=250 botol/hari).</li>`).join('') : '<li>Belum ada YL yang menembus 250 botol/hari hari ini. Perlu dorongan pendampingan rute ekstra.</li>'}
      </ul>
      <p><b>⚠️ AREA PERBAIKAN & BALIK BOTOL (BB):</b></p>
      <ul>
        ${highBb.length > 0 ? highBb.map(h => `<li><b>${h}</b> - Perlu evaluasi alokasi PDM dan penataan rute toko agar tidak retur.</li>`).join('') : '<li>Tingkat Balik Botol (BB) seluruh tim terpantau dalam kondisi aman (<10 botol). Performa baik!</li>'}
      </ul>
      <p><b>💡 REKOMENDASI STRATEGIS MANAGER:</b> Evaluasi rute harian untuk area dengan penjualan di bawah 250 dan pastikan pendataan propaganda berjalan aktif esok hari.</p>
      <p class="text-xs text-slate-500 italic mt-2">*Catatan: Analisis ini dihasilkan secara otomatis dari sistem rule-based saat kuota jaringan AI Gemini sedang menyesuaikan.</p>
    </div>
    `;
    res.json({ insight: fallbackHtml });
  }
});

// 9b. Gemini AI Evaluation for specific Yakult Lady (Ibu-ibu Style)
app.post("/api/gemini/evaluate-yl", async (req, res) => {
  const { area, data } = req.body;
  const ylNama = data.nama || area;
  const avgSales = Math.trunc(data.rata2 || 0);
  const targetVal = data.targetYL || 0;
  const bbVal = data.bbYL || 0;

  if (!process.env.GEMINI_API_KEY) {
    return res.json({
      insight: `<p class="mb-3"><b>Assalamu'alaikum Ibu ${ylNama} sayang! ❤️</b></p>
<p class="mb-3">Alhamdulillah, capaian rata-rata harian Ibu bulan ini tercatat <b>${avgSales} botol/hari</b> dari target harian <b>${targetVal} botol</b>, dengan Balik Botol <b>${bbVal} botol</b>.</p>
<p class="mb-3">Ibu tahu betapa kerasnya perjuangan Ibu di rute harian. Jaga selalu kesehatan dan senyuman ramah untuk para pelanggan nggih Bu! 🌸</p>
<p><b>Pesan Hari Ini:</b> Fokus sapa pelanggan setia dan rapikan stok harian agar makin lancar. Semangat selalu Ibu sayang! ✨</p>`
    });
  }

  const prompt = `Anda adalah "Ibu AI", pendamping & supervisor senior yang sangat ramah, hangat, penuh perhatian, dan keibuan untuk Yakult Lady DP Jember 1.
Berikan analisis dan motivasi SINGKAT, PADAT, dan SIMPEL untuk Ibu ${ylNama} (Area ${area}) berdasarkan data bulan ini:

Data Kinerja:
- Nama: ${ylNama}
- Akumulasi Penjualan: ${data.akumulasi || 0} botol
- Rata-Rata Harian: ${avgSales} botol/hari (Target harian: ${targetVal} botol)
- Capaian vs Target: ${Math.trunc(((data.rata2 || 0) / (data.targetYL || 1)) * 100)}%
- Total Balik Botol (BB): ${bbVal} botol
- Total Propaganda Baru (PB): ${data.totalPb || 0} PB (${data.pbPersen || 0}%)

ATURAN PENTING:
1. Buat kalimat yang SANGAT SIMPEL, SINGKAT, dan LANGSUNG KE INTI (Maksimal 3-4 paragraf pendek/poin).
2. Gunakan gaya bahasa keibuan yang sangat hangat, manis, dan menyemangati (seperti: "Ibu ${ylNama} sayang", "Ibu tahu betapa hebatnya Ibu", "Tetap semangat nggih Bu").
3. Jangan pakai istilah teknis yang rumit. Gunakan bahasa sehari-hari yang sangat mudah dipahami ibu-ibu Yakult Lady yang sudah sepuh/tua.
4. Format dalam HTML bersih (<p>, <b>, <ul>, <li>) dengan emoji yang hangat.
5. PENGERTIAN BB (Balik Botol): BB adalah botol sisa yang tidak laku terjual. Nilai BB yang BESAR itu SANGAT JELEK/MERUGIKAN (berikan saran lembut untuk menghabiskan stok), sedangkan BB yang KECIL atau NOL itu SANGAT BAGUS (berikan pujian). JANGAN PERNAH memuji jika BB-nya tinggi!`;

  try {
    const text = await generateGeminiWithRetry({
      contents: prompt,
      temperature: 0.7
    });
    res.json({ insight: text || "Tidak ada analisis yang dihasilkan." });
  } catch (e: any) {
    console.error("Gemini YL Error:", e);
    res.json({
      insight: `<p class="mb-2"><b>Assalamu'alaikum Ibu ${ylNama} sayang! ❤️</b></p>
<p class="mb-2">Capaian rata-rata harian Ibu saat ini <b>${avgSales} botol/hari</b> (Target: <b>${targetVal} botol</b>) dan Balik Botol <b>${bbVal} botol</b>.</p>
<p>Tetap semangat nggih Bu! Jaga kesehatan di rute jalan harian Ibu. Ibu pasti bisa! 🌸✨</p>`
    });
  }
});

// 10. Reset Data to defaults
app.post("/api/resetData", async (req, res) => {
  res.status(403).json({ error: "Fitur reset global dinonaktifkan demi keamanan data." });
});

// Reset Data Khusus (4 Kategori)
app.post("/api/resetDataTargeted", async (req, res) => {
  try {
    const { scope, currentMonth } = req.body;
    // FIX: sebelumnya pakai loadData() yang mengembalikan cachedDb di MEMORI
    // instance ini saja. Kalau Cloud Run sedang menjalankan lebih dari satu
    // instance (jamak terjadi karena banyak YL + manager akses bersamaan),
    // instance lain yang melayani permintaan berikutnya masih punya cachedDb
    // versi LAMA di memorinya sendiri dan akan terus menampilkan/menimpa data
    // lama itu — sehingga reset terlihat "tidak berhasil". Di sini kita paksa
    // ambil data PALING BARU langsung dari Supabase (bukan cache lokal
    // instance ini) sebagai dasar sebelum menghapus, supaya hasil hapusnya
    // benar-benar berdasar kondisi terkini, bukan salinan basi.
    const existingPhotos = cachedDb?.ylPhotos || {};
    const existingSeragam = cachedDb?.seragam || { images: {}, schedules: {} };
    const existingMotivasi = cachedDb?.motivasi;

    let db = await loadDataFromSupabase();
    if (!db) db = loadData(); // fallback kalau Supabase belum aktif / gagal dibaca
    db = normalizeDb(db);

    // Pastikan aset media (foto, seragam, motivasi) TIDAK terhapus saat reset penjualan
    if (Object.keys(existingPhotos).length > 0) db.ylPhotos = existingPhotos;
    if (existingSeragam) db.seragam = existingSeragam;
    if (existingMotivasi) db.motivasi = existingMotivasi;

    const activeMonth = currentMonth || new Date().toISOString().substring(0, 7);

    if (scope === "all") {
      db.plgPjlManual = {};
      db.potensiTembus = {};
      db.transactions = [];
      db.breakdownRealisasi = {};
      db.breakdownPlan = {};
      db.lhppRealisasi = {};
      db.targetTKU = { target: 0, bln_lalu: 0, thn_lalu: 0, target_yo: 0, target_om: 0, target_os: 0, target_yt: 0, bln_lalu_yo: 0, bln_lalu_om: 0, bln_lalu_os: 0, bln_lalu_yt: 0, thn_lalu_yo: 0, thn_lalu_om: 0, thn_lalu_os: 0, thn_lalu_yt: 0 };
      db.targetYL = {};
      if (db.settingTargets) db.settingTargets = {};
    } else if (scope === "current_month" && activeMonth) {
      if (db.plgPjlManual) delete db.plgPjlManual[activeMonth];
      if (db.potensiTembus) delete db.potensiTembus[activeMonth];
      if (db.transactions) {
        db.transactions = db.transactions.filter((t: any) => !(t.tanggal && t.tanggal.startsWith(activeMonth)));
      }
      if (db.breakdownRealisasi) delete db.breakdownRealisasi[activeMonth];
      if (db.breakdownPlan) delete db.breakdownPlan[activeMonth];
      if (db.lhppRealisasi) {
        Object.keys(db.lhppRealisasi).forEach(date => {
          if (date.startsWith(activeMonth)) delete db.lhppRealisasi[date];
        });
      }
      db.targetTKU = { target: 0, bln_lalu: 0, thn_lalu: 0, target_yo: 0, target_om: 0, target_os: 0, target_yt: 0, bln_lalu_yo: 0, bln_lalu_om: 0, bln_lalu_os: 0, bln_lalu_yt: 0, thn_lalu_yo: 0, thn_lalu_om: 0, thn_lalu_os: 0, thn_lalu_yt: 0 };
      if (db.targetYL) {
        Object.keys(db.targetYL).forEach(key => {
          if (key.endsWith(activeMonth) || key.includes(activeMonth)) delete db.targetYL[key];
        });
      }
      if (db.targetTKUByMonth) delete db.targetTKUByMonth[activeMonth];
      if (db.targetYLByMonth) delete db.targetYLByMonth[activeMonth];
      if (db.settingTargets) delete db.settingTargets[activeMonth];
    } else {
      return res.status(400).json({ error: "Parameter tidak valid." });
    }

    await saveData(db);
    return res.json({ ok: true, message: `Data PLG & PJL, Input PJL, BD & Realisasi, dan Target (${scope === "all" ? "SEMUA RIWAYAT" : "BULAN " + activeMonth}) berhasil dihapus.` });
  } catch (err: any) {
    console.error("Error in resetDataTargeted:", err);
    return res.status(500).json({ error: "Gagal menghapus data: " + err.message });
  }
});


// Dismissed Notifications API (lightweight endpoint so BK mobile doesn't need client Supabase SDK)
app.get("/api/getDismissedNotifications", async (req, res) => {
  try {
    const key = String(req.query.key || "").trim().slice(0, 120);
    if (!key || !/^[a-zA-Z0-9_:-]+$/.test(key)) {
      return res.json({ ok: true, ids: [] });
    }
    const db = loadData();
    const map = db.dismissedNotifications && typeof db.dismissedNotifications === "object" ? db.dismissedNotifications : {};
    const ids = Array.isArray(map[key]) ? map[key] : [];
    res.json({ ok: true, ids });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: e?.message || "Gagal memuat status notifikasi." });
  }
});

app.post("/api/saveDismissedNotifications", async (req, res) => {
  try {
    const key = String(req.body?.key || "").trim().slice(0, 120);
    if (!key || !/^[a-zA-Z0-9_:-]+$/.test(key)) {
      return res.status(400).json({ ok: false, error: "Key notifikasi tidak valid." });
    }
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const cleanIds = Array.from(
      new Set(rawIds.map((x: any) => String(x || "").trim().slice(0, 160)).filter(Boolean))
    ).slice(-500);
    const db = loadData();
    if (!db.dismissedNotifications || typeof db.dismissedNotifications !== "object") {
      db.dismissedNotifications = {};
    }
    db.dismissedNotifications[key] = cleanIds;
    await saveData(db);
    res.json({ ok: true, ids: cleanIds });
  } catch (e: any) {
    res.status(500).json({ ok: false, error: e?.message || "Gagal menyimpan status notifikasi." });
  }
});

// Rencana breakdown yang diisi YL di BK masuk ke data Joss bila waktu simpannya lebih baru dari admin (terakhir menang)
async function onBkPushed(info: { yl: string; row: any; state: any }) {
  await ensureDbReady();
  const release = await acquireDbLock();
  try {
    await refreshFromSupabaseIfStale(0);
    const db = loadData();
    // Setiap kiriman BK menaikkan versi data supaya layar admin (Joss) langsung menyegarkan hasil BK
    dataVersion++;
    const r = foldBkPlanIntoJossDb(db, resolveYlAreaFromJossDb(db, info.row), info.state);
    if (!r.changed) return;
    await saveData(db);
    r.months.forEach((m: string) => triggerBkMasterSync(db, { bulan: m, oleh: "auto_bk_breakdown" }));
  } finally {
    release();
  }
}

// YL mengganti foto profil di BK -> disimpan sebagai foto YL di Joss, lalu master dikirim ulang ke HP
async function onBkFoto(info: { yl: string; row: any; foto: string }) {
  await ensureDbReady();
  const release = await acquireDbLock();
  try {
    await refreshFromSupabaseIfStale(0);
    const db = loadData();
    const nama = resolveYlNameFromJossDb(db, info.row);
    if (!nama) throw new Error("Nama YL tidak ditemukan di Joss");
    await persistYlFoto(db, nama, info.foto);
    await saveData(db);
    const area = resolveYlAreaFromJossDb(db, info.row);
    triggerBkMasterSync(db, { areas: area ? [area] : undefined, oleh: "auto_bk_foto" });
  } finally {
    release();
  }
}

// VITE MIDDLEWARE FOR DEVELOPMENT / STATIC SERVING FOR PRODUCTION
async function startServer() {
  // Pasang endpoint admin BK dan endpoint sinkron BK (bkApi.js) sebelum API 404 fallback, static files, dan wildcard '*'
  bkAdminHandle = await mountBkAdminApi(app, express, {
    // Cadangan permanen: bila tabel bk_* / service key belum siap, data BK disimpan di app_store (jalur yang sama dengan Joss)
    persistStore: () => {
      if (!supabase) return null;
      const tbl = () => supabase.from("app_store") as any;
      return {
        async loadAll() {
          const { data, error } = await tbl().select("key, data, updated_at").like("key", "bk_store_%");
          if (error) throw new Error(error.message);
          return data || [];
        },
        async listMeta() {
          const { data, error } = await tbl().select("key, updated_at").like("key", "bk_store_%");
          if (error) throw new Error(error.message);
          return data || [];
        },
        async loadKeys(keys: string[]) {
          const { data, error } = await tbl().select("key, data, updated_at").in("key", keys);
          if (error) throw new Error(error.message);
          return data || [];
        },
        async save(key: string, obj: any) {
          const at = new Date().toISOString();
          const { error } = await tbl().upsert([{ key, data: obj, updated_at: at }], { onConflict: "key" });
          if (error) throw new Error(error.message);
          return at;
        },
      };
    },
    getManagerPin: async () => {
      await ensureDbReady();
      return String(loadData().managerPin || "1111").trim();
    },
    getJossDb: async () => {
      await ensureDbReady();
      return loadData();
    },
    onYlStateSaved: async (info: { yl: string; row: any; state: any }) => {
      await onBkPushed(info);
    },
    onJadwalSaved: async () => {
      kontesTkuCache = { at: 0, data: {} };
      konvensiCache = { key: "", at: 0, data: null };
      kontesBkCache = { key: "", at: 0, data: null };
    },
  });

  const bkApiPath = path.join(process.cwd(), "bkApi.js");
  if (fs.existsSync(bkApiPath)) {
    const { mountBkApi } = await import(pathToFileURL(bkApiPath).href);
    const sbUrl = formatSupabaseUrlServer(process.env.SUPABASE_URL || "");
    const sbServiceKey = String(
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || ""
    ).trim();
    if (isValidHttpUrlServer(sbUrl) && sbServiceKey && bkAdminHandle?.repo?.mode !== "memory") {
      await mountBkApi(app, express, { lenientAuth: BK_LENIENT_AUTH, getClient: () => supabase, verifySessionToken: verifyBkSessionToken, onPushed: onBkPushed, onFoto: onBkFoto, onDevice: recordYlDevice, getMotivasi: getMotivasiForBk, getKontes: getKontesForBk });
    } else if (process.env.K_SERVICE && !process.env.BK_ALLOW_MEMORY && !bkAdminHandle?.repo?.persisted) {
      // Cloud Run tanpa Supabase siap: data di memori akan hilang saat restart / pindah instance.
      // Tolak sinkron agar HP YL TIDAK menandai data "sudah masuk Cloud" padahal tidak tersimpan permanen.
      console.error("[bkApi] Supabase/tabel BK belum siap di Cloud Run — sinkron BK ditolak (503) supaya data aman di HP YL.");
      app.use("/api/bk", express.json({ limit: "3mb" }), (_req: express.Request, res: express.Response) => {
        res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
        res.status(503).json({ ok: false, code: "not_ready" });
      });
    } else if (bkAdminHandle?.bkApiRepo) {
      await mountBkApi(app, express, {
        repo: bkAdminHandle.bkApiRepo,
        lenientAuth: BK_LENIENT_AUTH,
        verifySessionToken: verifyBkSessionToken,
        onPushed: onBkPushed,
        onFoto: onBkFoto,
        onDevice: recordYlDevice,
        getMotivasi: getMotivasiForBk,
        getKontes: getKontesForBk,
      });
      console.log("[bkApi] Berjalan dalam mode memori bersama dengan bkAdminApi (tabel BK Supabase belum siap / pratinjau).");
    }
  }


  // Admin: daftar HP per akun YL + lokasi terakhir tiap HP (hanya manager).
  app.get("/api/yl-devices", async (req, res) => {
    const db: any = loadData();
    if (!isManagerReq(req, db)) return res.status(401).json({ ok: false, error: "Hanya manager." });
    const yl = String(req.query.yl || "").trim();
    const src = db.ylDevices && typeof db.ylDevices === "object" ? db.ylDevices : {};
    const out: Record<string, any[]> = {};
    Object.keys(src).forEach((k) => {
      if (yl && k !== yl) return;
      out[k] = Object.values(src[k] || {})
        .map((d: any) => ({ id: d.id, label: d.label, first: d.first, last: d.last, loc: d.loc || null }))
        .sort((a: any, b: any) => (b.last || 0) - (a.last || 0));
    });
    if (yl) { catatAksesLokasi(db, yl, "lihat"); void saveData(db).catch(() => {}); }
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, now: Date.now(), devices: out, log: (Array.isArray(db.ylLokasiLog) ? db.ylLokasiLog : []).slice(-15).reverse() });
  });
  app.post("/api/yl-devices/hapus", express.json(), async (req, res) => {
    const db: any = loadData();
    if (!isManagerReq(req, db)) return res.status(401).json({ ok: false, error: "Hanya manager." });
    const yl = String(req.body?.yl || "").trim(); const id = String(req.body?.id || "").trim();
    if (yl && id && db.ylDevices?.[yl]?.[id]) {
      delete db.ylDevices[yl][id];
      catatAksesLokasi(db, yl, "hapus perangkat");
      await saveData(db);
    }
    res.json({ ok: true });
  });

  // API 404 Fallback - Ensure non-existent /api routes return JSON, not HTML
  app.all("/api/*", (req, res) => {
    res.status(404).json({ error: `API endpoint ${req.originalUrl} not found` });
  });

  // Express Global Error Handler for /api routes
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error("Global Server Error:", err);
    if (req.path.startsWith("/api")) {
      return res.status(500).json({ error: err?.message || "Internal server error" });
    }
    next(err);
  });

  const distPath = path.join(process.cwd(), "dist");
  const distIndexHtml = path.join(distPath, "index.html");

  const hasDist = fs.existsSync(distIndexHtml);
  // Ensure data store is initialized immediately in memory so server and API routes respond instantly
  if (!cachedDb) {
    cachedDb = buildDbFromLocal();
  }

  app.use(express.static(path.join(process.cwd(), "public"), { maxAge: "1h" }));

  if (isProduction) {
    if (hasDist) {
      app.use(
        express.static(distPath, {
          maxAge: "1d",
          setHeaders(res, filePath) {
            if (filePath.includes("/assets/")) {
              // File ber-hash: aman di-cache lama, karena nama berubah tiap build.
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            } else if (filePath.endsWith(".html")) {
              // index.html JANGAN di-cache: ia yang menunjuk ke file JS/CSS versi terbaru.
              // Tanpa ini WebView/HP memakai index.html lama sampai cache dihapus manual.
              res.setHeader("Cache-Control", "no-cache, must-revalidate");
            }
          },
        })
      );
    }
    app.get("*", (_req, res) => {
      if (hasDist && fs.existsSync(distIndexHtml)) {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(distIndexHtml);
      } else {
        res.status(200).send("App is running");
      }
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running in ${isProduction ? "production" : "development"} mode on http://0.0.0.0:${PORT}`);
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      console.warn(`[Server] Port ${PORT} sedang dipakai proses lain (EADDRINUSE). Server akan tetap berjalan saat port bebas.`);
    } else {
      console.error("[Server] Error pada server listener:", err);
    }
  });

  // Load remote data from Supabase in background without blocking server listen or Cloud Run health checks
  ensureDbReady().catch((err) => {
    console.warn("[startServer] Non-blocking ensureDbReady sync error:", err);
  });
}

export { app, loadData, ensureDbReady };

startServer();
