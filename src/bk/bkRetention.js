// Aturan upload & penyimpanan BK (tahap 1). Fungsi murni, bisa diuji di Node.
// - Cek kecocokan identitas Yakult Lady (nama / kode) antara data lama dan file baru.
// - Jendela penyimpanan: bulan ini -2 s/d +2 bulan (maksimal 5 bulan).
// - Bulan di luar jendela tidak disimpan; bulan terlama otomatis dihapus bila lebih dari 5.

export const RET_BEFORE = 2;
export const RET_AFTER = 2;
export const RET_MAX = RET_BEFORE + RET_AFTER + 1; // 5 bulan

const up = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim().toUpperCase();

export const shiftYm = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return Math.floor(t / 12) + "-" + String((t % 12) + 1).padStart(2, "0");
};

export const retWindow = todayYm => ({ min: shiftYm(todayYm, -RET_BEFORE), max: shiftYm(todayYm, RET_AFTER) });

export const inWindow = (ym, todayYm) => {
  const w = retWindow(todayYm);
  return ym >= w.min && ym <= w.max;
};

/* Bulan yang benar-benar punya isi BK (ada transaksi, IB, atau catatan di sv). */
export const monthsWithData = S => {
  const set = new Set();
  Object.entries((S && S.days) || {}).forEach(([d, D]) => {
    if (!D || !D.sv) return;
    const has = Object.values(D.sv).some(v => {
      const dt = (v && v.data) || {};
      return Object.keys(dt.tx || {}).length > 0 || (dt.ib || []).length > 0;
    });
    if (has) set.add(d.slice(0, 7));
  });
  return [...set].sort();
};

/* Bandingkan identitas YL data lama (S.kp) dengan meta file baru.
   Hasil: {status:"ok"|"mismatch"|"unknown"|"first", old:{nama,kode}, neu:{nama,kode}}
   - first   : belum ada identitas tersimpan -> boleh, identitas diisi dari file
   - unknown : file tidak memuat nama/kode -> boleh, beri catatan
   - ok      : kode sama ATAU nama sama
   - mismatch: nama dan kode sama-sama berbeda */
export const checkIdentity = (kp, meta) => {
  const old = { nama: up(kp && kp.nama), kode: up(kp && kp.kode) };
  const neu = { nama: up(meta && meta.nama), kode: up(meta && meta.kode) };
  if (!old.nama && !old.kode) return { status: "first", old, neu };
  if (!neu.nama && !neu.kode) return { status: "unknown", old, neu };
  const kodeSame = !!old.kode && !!neu.kode && old.kode === neu.kode;
  const namaSame = !!old.nama && !!neu.nama && old.nama === neu.nama;
  if (kodeSame || namaSame) return { status: "ok", old, neu };
  // salah satu sisi tidak punya pembanding yang sama jenisnya -> anggap cocok bila yang ada tidak bertentangan
  const kodeDiff = !!old.kode && !!neu.kode && old.kode !== neu.kode;
  const namaDiff = !!old.nama && !!neu.nama && old.nama !== neu.nama;
  if (kodeDiff || namaDiff) return { status: "mismatch", old, neu };
  return { status: "ok", old, neu };
};

/* Rencana upload: pisahkan baris yang masuk jendela vs di luar jendela.
   rows: parsed.rows; fbD: tanggal cadangan untuk baris tanpa tanggal. */
export const planImport = (S, rows, fbD, todayYm) => {
  const win = retWindow(todayYm);
  const keep = [], drop = [];
  const dropByYm = {};
  rows.forEach(r => {
    const d = r.date || fbD;
    const ym = (d || "").slice(0, 7);
    if (ym && ym >= win.min && ym <= win.max) keep.push(r);
    else { drop.push(r); dropByYm[ym || "?"] = (dropByYm[ym || "?"] || 0) + 1; }
  });
  const impMonths = [...new Set(keep.map(r => (r.date || fbD).slice(0, 7)))].sort();
  const existing = monthsWithData(S).filter(ym => ym >= win.min && ym <= win.max);
  const after = [...new Set([...existing, ...impMonths])].sort();
  const overflow = after.length > RET_MAX ? after.slice(0, after.length - RET_MAX) : [];
  return { win, keep, drop, dropByYm, impMonths, existing, after, overflow, full: after.length >= RET_MAX };
};

/* Hapus bulan yang di luar jendela, lalu bila masih > RET_MAX hapus yang terlama.
   purge(n, ym) = fungsi penghapus satu bulan milik aplikasi (purgeYm).
   Mengembalikan daftar bulan yang dihapus. */
export const pruneRetention = (n, todayYm, purge) => {
  const win = retWindow(todayYm);
  const removed = [];
  const all = new Set();
  Object.keys(n.days || {}).forEach(d => all.add(d.slice(0, 7)));
  [...all].sort().forEach(ym => {
    if ((ym < win.min || ym > win.max) && monthsWithData(n).includes(ym)) { purge(n, ym); removed.push(ym); }
  });
  let left = monthsWithData(n);
  while (left.length > RET_MAX) {
    const oldest = left[0];
    purge(n, oldest); removed.push(oldest);
    left = monthsWithData(n);
  }
  return removed;
};

/* Bulan yang akan keluar jendela pada pergantian bulan berikutnya (untuk peringatan dini). */
export const expiringNextMonth = (S, todayYm) => {
  const nextMin = shiftYm(todayYm, -RET_BEFORE + 1);
  return monthsWithData(S).filter(ym => ym < nextMin && ym >= retWindow(todayYm).min);
};

/* Daftar bulan yang bisa dilihat di menu BK (panah ◀ ▶): bulan berisi data + bulan aktif. */
export const viewableMonths = (S, actYm) => {
  const set = new Set([...monthsWithData(S), actYm]);
  return [...set].sort();
};
