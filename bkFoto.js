// Foto profil YL: Joss (db.ylPhotos, berupa alamat gambar) <-> BK (HP).
// Modul murni tanpa dependensi supaya bisa dites tanpa server.

const cleanName = (s) =>
  String(s ?? '').trim().replace(/^Area\s+\d+\s*[-_:]?\s*/i, '').replace(/^\d+\s*[-_:]?\s*/, '').trim().toLowerCase();
const digits2 = (v) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d ? d.slice(-2).padStart(2, '0') : '';
};
const areaOfKey = (k) => {
  const m = String(k ?? '').trim().match(/^(?:Area\s*)?(\d{1,3})(?!\d)/i);
  return m ? m[1] : '';
};

export const isHttpUrl = (v) => typeof v === 'string' && v.length <= 600 && /^https?:\/\/\S+$/i.test(v);

/** Cari alamat foto YL di db.ylPhotos: nama persis, nama bersih, lalu kode area. Hanya alamat http(s) (bukan data base64). */
export function findFotoUrl(photos, names, area) {
  if (!photos || typeof photos !== 'object') return null;
  const list = (Array.isArray(names) ? names : []).map((x) => String(x ?? '').trim()).filter(Boolean);
  for (const n of list) if (isHttpUrl(photos[n])) return { key: n, url: photos[n] };
  const cl = new Set(list.map(cleanName).filter(Boolean));
  for (const [k, v] of Object.entries(photos)) if (isHttpUrl(v) && cl.has(cleanName(k))) return { key: k, url: v };
  const a = digits2(area);
  if (a) {
    for (const [k, v] of Object.entries(photos)) {
      if (isHttpUrl(v) && areaOfKey(k) && digits2(areaOfKey(k)) === a) return { key: k, url: v };
    }
  }
  return null;
}

/** Tambah penanda versi supaya HP memuat ulang gambar saat foto berganti (alamat penyimpanan sama). */
export const versionedUrl = (url, at) => {
  const t = Math.round(Number(at));
  if (!isHttpUrl(url) || !Number.isFinite(t) || t <= 0) return url;
  return url + (url.includes('?') ? '&' : '?') + 'v=' + t;
};

/** Foto dari HP: data gambar jpeg/png/webp, ukuran dibatasi. */
export const validFotoDataUrl = (s, max = 400000) =>
  typeof s === 'string' && s.length <= max && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
