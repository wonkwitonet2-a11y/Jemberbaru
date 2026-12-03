// bkPk.js — Product Knowledge (PK) untuk apk BK.
// Sumber TUNGGAL = src/lib/productKnowledgeData.ts (file yang sama dipakai menu PK di Joss admin & YL).
// Jadi isi PK di BK otomatis sama dengan PK Joss; tidak ada tabel bk_pk dan tidak ada pengisian terpisah.
import { PK_DATA } from './src/lib/productKnowledgeData.ts';

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/** Ubah data PK Joss (kategori + tanya-jawab) ke bentuk BK: [{ judul, isi:[poin,...] }]. */
export function buildPkItems(data = PK_DATA) {
  return data
    .map((c) => ({
      judul: oneLine(c.title === c.subtitle ? c.title : `${c.title} — ${c.subtitle}`),
      isi: (c.questions || []).flatMap((x) => [`Tanya: ${oneLine(x.q)}`, `Jawab: ${oneLine(x.a)}`]),
    }))
    .filter((t) => t.judul && t.isi.length > 0);
}

/** Nomor versi = sidik jari isi PK, jadi otomatis berubah kalau isi PK Joss diubah. Selalu > 0. */
export function pkVersion(items) {
  const str = JSON.stringify(items);
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return (h % 2147483646) + 1;
}

/** Bentuk yang dikirim ke HP / panel admin. */
export function currentPk(data = PK_DATA) {
  const items = buildPkItems(data);
  return { v: pkVersion(items), items };
}

export function createPkService(repo) {
  /** Untuk HP: { v, items } atau null bila belum ada isi. */
  async function forHp() {
    const p = await repo.getPk();
    return p && Array.isArray(p.items) && p.items.length > 0 ? { v: p.v, items: p.items } : null;
  }
  async function get() {
    const p = await repo.getPk();
    return { v: p ? p.v : 0, items: p && Array.isArray(p.items) ? p.items : [], oleh: 'joss', updated_ms: null };
  }
  return { forHp, get };
}

/** Pengganti penyimpanan: PK dibaca langsung dari data Joss (tanpa Supabase). */
export function jossPkMethods(data = PK_DATA) {
  return {
    async getPk() {
      return currentPk(data);
    },
  };
}
