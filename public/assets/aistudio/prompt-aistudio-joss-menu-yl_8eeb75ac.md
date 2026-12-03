# PROMPT UNTUK AI STUDIO — Menu "YL" di Joss (sinkron dengan apk Buku Kunjung)

Salin SELURUH isi file ini ke AI Studio (proyek **Joss Uji**, bukan Joss asli).
Unggah dulu lampiran yang disebut di bagian 12.

---

## 0. PERAN DAN ATURAN KERJA (BACA DULU)

Kamu adalah engineer senior React/TypeScript + Supabase. Tugasmu menambah fitur ke aplikasi **Joss** (sistem penjualan Yakult DP Jember) agar terhubung dengan apk lain bernama **Buku Kunjung (BK)**.

Aturan yang tidak boleh dilanggar:

1. **Kerjakan hanya di proyek "Joss Uji"** (salinan). Jangan pernah deploy ke Joss asli.
2. **Jangan mengubah perilaku fitur Joss yang sudah ada** (Dashboard, Penjualan Harian, Evaluasi, Breakdown & Realisasi, Kendala & Solusi, Sisa Stock, Target, Profil TKU, Arsip, Pengaturan). Fitur baru ditambahkan **di samping**, bukan menggantikan.
3. **Jangan menyimpan data BK di baris `main_state`** tabel `app_store`. Data BK memakai tabel `bk_*` yang terpisah (bagian 3).
4. **Jangan menghapus akun YL lama** dan jangan menghapus data apa pun. Penghapusan dilakukan manual oleh pemilik belakangan.
5. **Kerjakan per tahap (bagian 5)**. Setelah selesai satu tahap: tampilkan daftar file yang dibuat/diubah, cara mengujinya, lalu **BERHENTI dan tunggu konfirmasi** sebelum tahap berikutnya. Jangan mengerjakan semua tahap sekaligus.
6. Semua teks antarmuka berbahasa Indonesia. Utamakan tampilan **HP** (layar sempit), ringan, dan tidak memperlambat Joss yang sekarang.
7. Kalau ada hal yang tidak jelas atau kodenya berbeda dari yang dijelaskan di sini, **tanyakan atau jelaskan asumsimu secara singkat** — jangan menebak diam-diam.

---

## 1. KEAMANAN PERTAMA: ARAHKAN KE SUPABASE UJI

File `src/config/defaultSupabase.ts` pada Joss berisi URL dan kunci Supabase **ASLI** dan membuat setiap perangkat otomatis terhubung ke sana. Salinan yang belum diubah akan **menulis ke database asli**.

Sebelum menjalankan aplikasi atau menulis kode lain:
- Ganti nilai di `defaultSupabase.ts` dengan URL dan anon key project Supabase **uji** (akan diberikan pemilik).
- Pastikan tabel `app_store` ada di project uji (SQL-nya sudah disiapkan pemilik).
- Server memakai variabel rahasia `SUPABASE_URL` dan `SUPABASE_SERVICE_KEY` (project uji) dari panel Secrets AI Studio. **Service key tidak boleh muncul di kode tampilan, log, atau respons.**

---

## 2. GAMBARAN BESAR (dua aplikasi)

**BK (Buku Kunjung)** — apk HP milik tiap YL (Yakult Lady, penjual lapangan). Offline-first: seluruh data tersimpan lokal di HP, bisa dipakai tanpa sinyal. Koneksi ke Joss bersifat **opsional** (bawaan mati) karena BK juga dipakai YL dari TKU lain yang tidak memakai Joss.

**Joss** — aplikasi kantor untuk admin dan TKU. Admin = pemilik/pengawas DP. TKU = pemimpin tim (tiap TKU membawahi beberapa YL; lihat `TkuItem` di `src/types/index.ts`, ada `jumlahYl`).

Saat BK dihubungkan ke Joss, tiap kali ada sinyal BK melakukan:
1. **Pull** — ambil koreksi dari admin, jadwal seragam, dan data master dari Joss.
2. **Terapkan** — masukkan semuanya ke data BK.
3. **Push** — kirim salinan seluruh data BK + ringkasan Rekap ke Joss.

Di Joss, admin membuka menu **YL**, memilih nama YL, dan melihat tampilan BK milik YL itu (data terakhir yang dikirim). Admin juga bisa mengoreksi transaksi; koreksi menunggu di server dan diterapkan BK saat HP YL online.

### Siapa pemilik data
| Data | Pemilik | Di sisi lain |
|---|---|---|
| Transaksi kunjungan, potensi, PLG, PJL, RK, RA, RB | **BK** | Joss: lihat + koreksi (admin) |
| Profil YL, target, breakdown, realisasi, terjual asli, BB | **Joss** | BK: hanya tampil |
| Jadwal seragam (teks per tanggal) | **Joss** (admin mengisi) | BK: tampil; bila tidak terhubung diisi manual |

Aturan konflik: **data yang paling akhir diubah yang menang**, dibandingkan per sel (satu angka pada satu tanggal/sesi/pelanggan), memakai **jam server** (`created_at` di `bk_koreksi`), bukan jam HP.

---

## 3. YANG SUDAH ADA (JANGAN DIBUAT ULANG)

### 3.1 Tabel Supabase (file `sql/001_bk_schema.sql`, sudah dijalankan di project uji)
Semua tabel memakai RLS aktif **tanpa policy** → anon/authenticated tidak bisa membaca/menulis. Hanya server (service key) yang boleh mengakses.

- `bk_yl(yl_id pk, nama, area, token_hash, aktif, created_at)` — `yl_id` = Kode YL, mis. `Y21000083`. Token disimpan sebagai SHA-256.
- `bk_state(yl_id pk, data jsonb, rev bigint, applied_op bigint, updated_at)` — salinan seluruh data BK per YL.
- `bk_rekap(yl_id, ym 'YYYY-MM', plg, rk, ra, rb, pjl jsonb, updated_at)` — pk `(yl_id, ym)`. `pjl` berbentuk `{"Rumah":{"OM":0,"OS":0,"YO":0,"YT":0},"Pasar":{...},"Sekolah":{...},"Kantor":{...},"Ruko":{...},"Toko":{...},"IB":{...},"Lain":{...}}`.
- `bk_koreksi(id bigserial, yl_id, tgl date, sesi 'Pagi'|'Sore', cust_id, field, value jsonb, old_value jsonb, oleh, created_at)` — koreksi dari Joss + riwayat.
- `bk_master(yl_id pk, data jsonb, rev, updated_at)` — data dari Joss yang tampil di BK.
- `bk_seragam(id=1, v int, items jsonb, updated_at)` — jadwal seragam global, `items` = `{"2026-11-26":"Batik"}`.

### 3.2 Server (`bkApi.js`, sudah dipasang di `server.js` / `server.ts` lewat `await mountBkApi(app, express)`)
Dua endpoint untuk **BK** (autentikasi: `yl` + `token`, bukan PIN Joss):

`POST /api/bk/pull`
```json
{ "yl":"Y21000083", "token":"...", "since_op":0, "seragam_v":0 }
```
→ `{ "ok":true, "server_time":"ISO", "rev":3, "ops":[{id,tgl,sesi,cust_id,field,value,old_value,oleh,created_at}], "more_ops":false, "master":{"rev":4,"data":{...}}|null, "seragam":{"v":2,"items":{...}} /* hanya jika versinya lebih baru */ }`

`POST /api/bk/push`
```json
{ "yl":"...", "token":"...", "base_rev":3, "applied_through":12, "state":{ "customers":[...], "days":{...}, ... }, "rekap":[{"ym":"2026-11","plg":0,"rk":0,"ra":0,"rb":0,"pjl":{...}}] }
```
→ `{ "ok":true, "rev":4 }` atau `409 {code:"stale"|"need_pull"}`.
Sudah ada: validasi, pembatas permintaan, CORS, batas ukuran 3 MB, perbandingan token yang aman, compare-and-set revisi. **Jangan diubah** kecuali ada bug nyata (laporkan dulu).

### 3.3 Apk BK (sudah jadi, ada di lampiran)
`src/jossSync.js` mengurus sinkron di sisi BK (urutan: pull → terapkan → push; antrean saat offline; HP kosong tidak boleh menimpa data Joss tanpa konfirmasi). Koreksi yang didukung BK saat ini: `field` = `tx.OM` / `tx.OS` / `tx.YO` / `tx.YT` (jumlah botol, bilangan bulat ≥ 0) dan `st` (status kunjungan: `X`, `-`, atau kosong; **cek nilai pastinya di App.jsx BK**).

### 3.4 Bentuk data `state` BK (ringkas; baca `App.jsx` BK untuk detail)
- `customers[]` — `{id, nama, alamat?, cats:["Rumah"|"Pasar"|"Sekolah"|"Kantor"|"Ruko"|"Toko"], block:"Senin Sore", active, ...}`
- `days["YYYY-MM-DD"].sv.Pagi|Sore.data` — `{ tx:{ [custId]:{OM,OS,YO,YT,st,pb} }, ib:[{OM,OS,YO,YT}] }`
- `kp` (identitas YL: nama, kode, area, TKU, cabang, HP), `bdCfg` (pola hari kunjungan), `bdSkip`/`bdAdd`, `pdms`, `bd`, dll.
- Fungsi hitung penting di App.jsx BK: `bdPeriodStat` (PJL per potensi + PLG/RK/RA/RB per periode), `bkRekapRows`, `rkBuild`, `kpBuild`.

---

## 4. MIGRASI TAMBAHAN (jalankan di Supabase uji)

```sql
-- Setiap YL milik satu TKU Joss (tkus[].id) agar TKU hanya melihat YL timnya.
alter table bk_yl add column if not exists tku_id int;

-- Catatan aksi admin (siapa mendaftarkan/mengoreksi/mereset token), tanpa data rahasia.
create table if not exists bk_admin_log (
  id bigserial primary key,
  aksi text not null,
  yl_id text,
  oleh text,
  detail jsonb,
  created_at timestamptz not null default now()
);
alter table bk_admin_log enable row level security;
```

---

## 5. YANG HARUS DIBANGUN — PER TAHAP

> Kerjakan **Tahap A dulu**, berhenti, tunggu konfirmasi. Dst.

### TAHAP A — Fondasi server untuk admin Joss (keamanan wajib benar)

Tabel `bk_*` terkunci, jadi tampilan Joss **tidak boleh** membacanya langsung lewat anon key. Buat modul server baru `bkAdminApi.js` (pola sama dengan `bkApi.js`: logika terpisah dari express, repository injeksi, bisa dites) dan pasang di `server.js` + `server.ts` (`await mountBkAdminApi(app, express)` **sebelum** static dan route `*`).

**Autentikasi admin.** Joss memakai PIN, bukan akun: `adminPin` dan `tkuPin` ada di `main_state` (tabel `app_store`, key `main_state`). Periksa dulu cara pastinya di `LoginView.tsx`, `src/services/storage.ts`, dan tipe `AppState`. Lalu:
- Klien mengirim header `x-joss-role` (`a` = admin, `t` = TKU), `x-joss-pin`, dan untuk TKU `x-joss-tku` (id TKU).
- Server membaca `main_state` memakai service key, membandingkan PIN dengan **perbandingan waktu-konstan**, dan menolak (401) bila salah. Beri pembatas percobaan gagal per alamat IP.
- **Admin** boleh semua endpoint. **TKU** hanya baca (list/state/rekap) untuk YL dengan `tku_id` = TKU-nya. Catatan keterbatasan: `tkuPin` hanya satu untuk semua TKU, jadi **jangan beri TKU hak edit/koreksi/daftar YL**.
- PIN **tidak boleh** muncul di log, URL, atau respons.

**Endpoint admin** (prefix `/api/bk-admin`, semua POST/GET dengan JSON, respons `{ok, code?, ...}`):
- `GET /yl` — daftar YL: `yl_id, nama, area, tku_id, aktif, rev, updated_at (terakhir sinkron), jumlah koreksi menunggu, ringkasan rekap bulan berjalan`.
- `GET /yl/:id/state` — `data` + `rev` + `updated_at` + koreksi yang menunggu (belum diterapkan BK: `id > applied_op`).
- `GET /yl/:id/rekap` — baris `bk_rekap` (maks 6 bulan).
- `GET /yl/:id/koreksi` — riwayat koreksi (terbaru dulu, paginasi).
- `POST /yl` — daftarkan/ubah YL (`yl_id, nama, area, tku_id`). **Admin only.** Menghasilkan token acak ≥ 12 karakter (crypto), menyimpan **hash**, mengembalikan token asli **sekali saja** di respons.
- `POST /yl/:id/token` — reset token (sama: tampil sekali). `POST /yl/:id/aktif` — aktif/nonaktif.
- `POST /koreksi` — (dipakai Tahap C) simpan koreksi. **Admin only.**
- `PUT /seragam` — (dipakai Tahap E) **Admin only.**
- `PUT /master/:id` — (dipakai Tahap D) **Admin only.**
Tahap A hanya wajib mengerjakan: auth, `GET /yl`, `GET /yl/:id/state`, `GET /yl/:id/rekap`, `GET /yl/:id/koreksi`, `POST /yl`, `POST /yl/:id/token`, `POST /yl/:id/aktif`, dan `bk_admin_log`. Sisanya bisa berupa kerangka yang menjawab 501 sampai tahapnya.

**Kriteria selesai Tahap A:** tes otomatis (pola `node:test`, lihat `tests/`) untuk: PIN salah ditolak, TKU tidak bisa melihat YL TKU lain, TKU tidak bisa memanggil endpoint admin, token baru tampil sekali dan hanya hash tersimpan, serta pembatas percobaan gagal. Lampirkan hasil tes.

### TAHAP B — Menu "YL" di Joss (lihat saja)

Tambahkan menu **YL** di sidebar (cek `Sidebar.tsx`, `App.tsx` untuk pola menu admin vs TKU). Isi:

1. **Daftar/pemilih YL** (dropdown di atas): nama + kode, **lencana status**: "Tersinkron 2 jam lalu" (hijau bila < 12 jam, kuning bila < 48 jam, merah bila lebih lama), jumlah koreksi menunggu.
2. **Tampilan BK milik YL terpilih** dalam mode **lihat saja**, memakai kode tampilan BK yang sama (menu: Dashboard, BK, BD&Real, KP, Rekap, Evaluasi). Pendekatan yang diutamakan:
   - Halaman viewer **terpisah dan terisolasi** (entry kedua Vite, mis. `bk-viewer.html`) yang di-embed lewat `<iframe>`, supaya CSS, `localStorage`, dan variabel global BK tidak bentrok dengan Joss. State dikirim dari Joss ke iframe lewat `postMessage`.
   - Salin `App.jsx` BK + helper-nya ke `src/bk/` dengan **perubahan seminimal mungkin**: komponen menerima prop `viewerState` dan `readOnly`; dalam mode ini **tidak boleh membaca/menulis `localStorage` BK** (kunci `bk-yakult-v3`, `bk-yakult-v3-foto`, `bk-yakult-v3-joss`), tidak menjalankan sinkron, semua input dinonaktifkan, dan tombol yang mengubah data (simpan, unggah, hapus, pengaturan, edit biodata, ganti foto) disembunyikan.
   - Dimuat **malas** (lazy) hanya saat menu YL dibuka. Joss biasa tidak boleh bertambah berat.
   - Jika pendekatan ini terlalu berisiko, **jelaskan alasannya** dan usulkan cadangan: tampilan ringkas buatan sendiri (tabel Rekap per YL + daftar transaksi per tanggal/sesi) yang meniru Rekap BK. Tunggu persetujuan sebelum memakai cadangan.
3. Data diambil lewat `GET /api/bk-admin/yl/:id/state` **hanya saat YL dipilih**, di-cache selama sesi. Bila `state` besar (hingga ±3 MB), tampilkan indikator memuat.
4. Teks tampilan wajib menyertakan "Data terakhir dari BK YL, jam sekian" supaya admin tahu datanya bisa tertinggal.

**Kriteria selesai Tahap B:** admin memilih YL → tampilan BK muncul sama dengan di apk BK, tidak bisa diubah; TKU hanya melihat YL timnya; Joss lama tidak berubah; ukuran bundle awal Joss tidak naik signifikan (laporkan ukuran sebelum/sesudah).

### TAHAP C — Koreksi dari Joss (admin saja)

Di tampilan YL (Tahap B), admin bisa mengetuk sel transaksi lalu mengoreksi:
- Yang boleh dikoreksi: `tx.OM`, `tx.OS`, `tx.YO`, `tx.YT` (bilangan bulat ≥ 0) dan `st`. Selain itu belum.
- Alur: admin mengubah nilai → dialog konfirmasi menampilkan **nilai lama → nilai baru** → `POST /api/bk-admin/koreksi` `{yl, tgl, sesi, cust_id, field, value, old_value, oleh}`. Server memvalidasi (YL ada, tanggal valid, sesi `Pagi|Sore`, field didukung, nilai valid), mengisi `created_at` dengan jam server, dan mencatat ke `bk_admin_log`.
- Koreksi **menunggu** diterapkan BK saat HP YL online. Selama menunggu, tampilan Joss menampilkan nilai baru dengan **lencana "menunggu YL online"**; setelah BK mengirim salinan baru (`applied_op` ≥ id koreksi), lencana berubah jadi "dikoreksi admin" (sel diberi tanda).
- Halaman **Riwayat koreksi**: siapa, kapan, sel mana, nilai lama → baru, status (menunggu/diterapkan/dilewati).
- Aturan: server **menolak** koreksi ke tanggal/sesi/pelanggan yang tidak ada di salinan BK terakhir.

**Kriteria selesai Tahap C:** tes otomatis untuk validasi dan untuk skenario "koreksi lalu BK pull+push" memakai `memoryRepo` dari `bkApi.js`. Koreksi tidak boleh pernah tertimpa kiriman lama dari BK (server sudah menolak push dengan `need_pull`; jangan dilonggarkan).

### TAHAP D — Data master dari Joss ke BK (TAMPILKAN RENCANA DULU)

Isi `bk_master.data` per YL dari data Joss: profil YL, target, breakdown, realisasi, terjual asli, dan BB. **Sebelum menulis kode, tampilkan rencana pemetaan** (field Joss mana → kunci `data` mana, siapa/kapan mengisinya, bagaimana `rev` naik) dan tunggu persetujuan pemilik. Syarat: `rev` hanya naik bila isi berubah; ukuran data kecil; tidak ada data rahasia (PIN, token) di dalamnya.

### TAHAP E — Layar jadwal seragam (admin)

Layar admin untuk mengisi jadwal seragam **teks per tanggal** (mis. 26 Nov = "Batik"). Simpan lewat `PUT /api/bk-admin/seragam`; `v` naik 1 setiap simpan, `items` diganti utuh. Tanpa foto. Tampilkan pratinjau 7 hari ke depan.

### TAHAP F — Perbandingan semua YL (mirip Rekap BK)

Halaman admin/TKU: tabel per bulan dari `bk_rekap` — satu baris per YL: **PLG, RK, RA, RB, PJL per potensi (Rumah, Pasar, Sekolah, Kantor, Ruko, Toko, IB) + total**, baris total semua YL di bawah, pilihan bulan, penanda YL yang sinkronnya sudah lama. Gaya dan istilah mengikuti menu Rekap di BK. TKU hanya melihat YL timnya.

### TAHAP G — Layar pendaftaran YL (admin)

Daftar YL, tombol **Tambah YL** (kode, nama, area, pilih TKU), **Buat/Reset token** (token tampil sekali dengan tombol salin + peringatan "simpan sekarang, tidak bisa dilihat lagi"), **Nonaktifkan**. Gunakan endpoint Tahap A.

---

## 6. KEAMANAN (WAJIB DI SEMUA TAHAP)

- Kunci Supabase service **hanya** di server (env). Tidak ada di bundle klien, log, atau respons.
- Semua tabel `bk_*` tetap terkunci (RLS tanpa policy). Jangan menambah policy untuk anon.
- **Data dari BK tidak dipercaya**: nama, alamat, dan teks lain harus di-escape saat ditampilkan; **dilarang** memakai `dangerouslySetInnerHTML` untuk data BK. Batasi panjang teks yang ditampilkan.
- Validasi semua input di server (tipe, rentang, panjang, pola). Respons error tidak membocorkan detail internal.
- Token YL dan PIN tidak pernah masuk log. Token hanya disimpan sebagai hash.
- Pembatas permintaan di endpoint admin (percobaan PIN gagal).

---

## 7. PERFORMA

- Daftar YL ringan (tanpa `data` besar). `state` hanya diambil saat satu YL dipilih.
- Viewer BK dimuat malas dan terisolasi. Jangan menambah pekerjaan di layar awal Joss.
- Hindari render ulang besar; pakai `useMemo` untuk hitungan Rekap dari `state`.

---

## 8. YANG TIDAK BOLEH DILAKUKAN

- Tidak mengubah `bkApi.js` (jalur BK) tanpa melaporkan alasan.
- Tidak menambah data BK ke `main_state` / `monthStore` / arsip Joss.
- Tidak mengubah struktur data atau perhitungan Joss yang sudah ada (target, breakdown, peringkat, evaluasi).
- Tidak menghapus akun/data YL lama, tidak deploy, tidak mengarahkan ke Supabase asli.
- Tidak membuat dependensi baru yang berat tanpa alasan; sebutkan setiap paket baru dan ukurannya.

---

## 9. PENGUJIAN

- Gaya tes: `node:test` + `tsx` seperti folder `tests/` Joss; logika server dipisah dari express supaya bisa dites memakai repository memori.
- Setiap tahap: tes otomatis untuk logika server + **daftar uji manual** singkat (langkah-langkah yang bisa dijalankan pemilik di HP).
- Jalankan `npm run lint` (tsc) dan semua tes sebelum menyatakan tahap selesai; laporkan hasilnya apa adanya, termasuk yang gagal.

---

## 10. FORMAT JAWABAN SETIAP TAHAP

1. Ringkasan apa yang dibuat (3–6 kalimat).
2. Daftar file **baru** dan **diubah** (path lengkap).
3. Perubahan SQL (jika ada) dalam satu blok siap tempel.
4. Variabel/Secrets yang perlu diisi (jika ada).
5. Hasil tes otomatis dan daftar uji manual.
6. Hal yang belum selesai atau asumsi yang kamu ambil.
7. Pertanyaan yang perlu dijawab pemilik sebelum tahap berikutnya.

Lalu **berhenti** dan tunggu "lanjut".

---

## 11. CONTOH SKENARIO UJI END-TO-END (untuk akhir semua tahap)

1. Admin mendaftarkan YL `Y21000083` (TKU 1) → mendapat token.
2. Di BK (mode uji), YL memasukkan alamat Joss uji, kode, dan token → saklar "Hubungkan ke Joss" → sinkron pertama berhasil, `bk_state.rev = 1`.
3. Di Joss, menu YL → pilih YL → tampilan BK muncul, status "baru saja".
4. Admin mengoreksi OM pelanggan X tanggal 20 Nov Sore dari 10 menjadi 20 → lencana "menunggu YL online".
5. BK sinkron lagi → nilai di BK menjadi 20, sel bertanda "dikoreksi admin", Joss menampilkan "diterapkan".
6. Admin mengisi seragam 27 Nov = "Putih" → BK menampilkan "Seragam hari ini: Putih" pada tanggalnya, dan tombol Atur seragam di BK tersembunyi.
7. Halaman perbandingan YL menampilkan PLG/RK/RA/RB/PJL dari `bk_rekap`.

---

## 12. LAMPIRAN YANG PEMILIK UNGGAH KE PROYEK

- Folder Joss uji (salinan lengkap) dengan `defaultSupabase.ts` sudah diarahkan ke Supabase uji.
- `bkApi.js`, `server.js`, `server.ts`, `sql/001_bk_schema.sql`, `tests/bkApi.test.ts` (sudah dipasang di langkah sebelumnya).
- Folder `src/` BK terbaru (`App.jsx`, `jossSync.js`, `bkRetention.js`, `importRealBk.js`, `realImportCore.js`, `ylmPaste.js`, `produkKnowledge.js`) — untuk rujukan struktur data dan fungsi hitung.

---

**MULAI DARI TAHAP A.** Sebelum menulis kode, balas dengan: (1) pemahamanmu tentang tugas dalam 5–8 kalimat, (2) rencana file yang akan dibuat/diubah di Tahap A, dan (3) pertanyaan yang kamu perlukan. Tunggu konfirmasi, baru kerjakan.
