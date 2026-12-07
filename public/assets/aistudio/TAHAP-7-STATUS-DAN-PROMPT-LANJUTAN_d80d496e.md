# STATUS SAMPAI TAHAP 7 + RENCANA 10 TAHAP + PROMPT LANJUTAN (lanjut ke TAHAP 8)

Proyek: yakult-dp-jember-1-sales-system-pro (React/Vite + server.ts + Supabase; BK = src/bk/App.jsx)
Tahap 1 TIDAK mengubah kode. Isinya temuan akar masalah + rencana. Tahap 2-10 kirim file perbaikan saja.

## RENCANA 10 TAHAP
| Tahap | Isi | Status |
|---|---|---|
| 1 | Analisa semua 11 poin | SELESAI (file ini) |
| 2 | Poin 1 (konfirmasi paste) + Poin 4 (tulisan simpan ke cloud berulang) | SELESAI (perbaikan-tahap-2.zip) |
| 3 | Poin 8 (rekap BK admin vs BK YL, rata2 LHP kosong) | SELESAI (perbaikan-tahap-3.zip) |
| 4 | Poin 6 (KP berat, ukuran berubah, zoom halus) | SELESAI (perbaikan-tahap-4.zip) |
| 5 | Poin 2 (tabel Evaluasi Harian responsif + layar penuh) + Poin 3 (warna varian di semua tempat) | SELESAI (perbaikan-tahap-5.zip + perbaikan-tahap-5b.zip) |
| 6 | Poin 5 (Analisa AI + data evaluasi BK, tombol di paling bawah) | SELESAI (perbaikan-tahap-6.zip) |
| 7 | Poin 9 (Target / bulan lalu / tahun lalu per YL per varian) | SELESAI (perbaikan-tahap-7.zip) |
| 8 | Poin 7 (saklar Kontes & Konvensi + pilih YL konvensi) | BELUM |
| 9 | Poin 10 (Pengaturan Presentasi simpel; cek ramah-pengguna menu lain) | BELUM |
| 10 | Poin 11 (performa HP entri: lazy load, kurangi polling, kurangi re-render) | BELUM |

## TEMUAN PER POIN

### 1. Kotak konfirmasi saat paste di Breakdown admin
- Grid Breakdown admin memakai `useSimpleGrid.tsx` (ManagerView.tsx ~baris 1962, 4350-4378).
- Ctrl+V sudah diarahkan ke event native `paste` (handleNativePaste, useSimpleGrid ~712), tanpa kotak. Tapi:
  a) Handler itu `return` kalau fokus ada di `input/textarea` (mis. SpreadsheetInputBar atau NumberInput yang sedang fokus), jadi paste jatuh ke jalur lain.
  b) Tombol/menu "Tempel" (GridSelectionToolbar) memakai `navigator.clipboard.readText()` -> browser memunculkan izin "Tempel/Allow paste", atau ditolak.
  c) Jika readText ditolak/kosong, `fallbackToManualOrInternal` membuka kotak "Tempel Data (Manual)" (ClipboardFallbackModal). Salinan internal TIDAK dipakai karena `hasUserLeftAppSinceLastCopy` jadi true setiap window blur (saat pindah ke Spreadsheets) — ini sengaja, tapi membuat kotak hampir selalu muncul setelah copy dari Spreadsheets.
  d) `installNativeClipboard()` (main.tsx:45) menimpa readText saat di WebView Android; timeout 2 dtk -> reject -> kotak muncul.
- CATATAN: tanpa riwayat git saya tidak bisa membuktikan perubahan mana yang menjadi pemicu "sebelumnya tidak muncul". Dugaan terkuat: a/c. Perlu konfirmasi pengguna: kotak yang muncul itu "Tempel Data (Manual)" atau popup izin bawaan browser/WebView? Dipakai lewat Ctrl+V, tombol Tempel, atau tekan-lama?
- Rencana perbaikan: tangkap event `paste` pada wadah grid (termasuk saat input fokus & sel tunggal terpilih); tombol Tempel di HP memakai textarea tersembunyi yang difokuskan agar paste native tanpa izin; kotak manual hanya jadi cadangan terakhir.

### 2. Tabel Evaluasi Harian admin
- EvaluasiView.tsx (2134 baris), judul "Laporan Evaluasi Harian" ~baris 1300. Perlu: lebar tabel mengikuti layar (HP/tab/desktop), mode layar penuh (Fullscreen API + fallback CSS fixed), skala font/kolom lewat CSS clamp/ResizeObserver. BkTeamEvalSection.tsx ada di bagian paling bawah.

### 3. Warna varian angka (selisih/varian)
- Aturan warna yang dipakai di Breakdown admin harus dijadikan satu helper bersama (mis. src/lib/varianColor.ts) lalu dipakai di LhppRealisasiView, EvaluasiView, PlgPjlView, ManagerDashboardTab, Rata2BulananTab, dll. Perlu grep kata "varian/selisih/vs" untuk daftar tempat. (Tahap 5: baca dulu fungsi warna di Breakdown ManagerView lalu ekstrak.)

### 4. Tulisan "simpan ke cloud" muncul terus
- src/bk/App.jsx:
  - autosave 1,2 dtk (baris ~1158) memanggil `handleEmbedSave` (baris 2782) yang SELALU memanggil `say("Perubahan BK tersimpan ke Cloud")` -> toast muncul tiap perubahan.
  - Baris 2844 menampilkan status tetap "Tersinkron Cloud" + tombol "Simpan ke Cloud" di header.
- Perbaikan: toast sukses hanya sekali per sesi dirty->saved (atau hanya saat simpan manual / saat pertama berhasil); autosave diam. Status "Tersinkron Cloud" diganti ikon kecil (centang) tanpa kata berulang. Tombol manual tetap, toast hanya untuk manual/gagal.

### 5. Analisa AI di Evaluasi Harian admin
- Analisa AI saat ini ada di PresentasiView (slide 10, ~baris 2622-2746). Untuk Evaluasi Harian admin perlu: kumpulkan data BkTeamEvalSection (endpoint server evaluasi BK) ke prompt, dan pindahkan tombol "Analisa AI" ke paling bawah halaman. aiDataContext.ts bisa dipakai menyusun konteks. Perlu cek endpoint AI di server.ts.

### 6. KP (Lapor > KP) berat & ukuran berubah saat digeser
- src/bk/App.jsx ~1928-1975: ada state zoom `kpz` (tombol −/+, cubit layar). Dugaan penyebab: tabel KP besar dirender penuh, ukuran dihitung ulang tiap geser (ResizeObserver `bkW` baris ~1152 memicu setBkW berulang), zoom diterapkan via re-render React (bukan CSS transform). Perbaikan: ukuran dasar tetap (fit-to-width sekali), zoom memakai `transform: scale()` + `will-change: transform` dengan gesture pinch langsung ke DOM (requestAnimationFrame), tanpa setState tiap frame; `touch-action: pan-x pan-y pinch-zoom`; virtualisasi baris bila ratusan baris.

### 7. Saklar Kontes & Konvensi
- Sudah ada: src/components/KontesView.tsx, KonvensiView.tsx, src/lib/kontes.ts, src/lib/konvensi.ts, src/bk/KontesBk.jsx; menu "kontes" di AppSidebar. Belum ada saklar. Rencana: tambah setting `fitur.kontesAktif` (boolean) dan `fitur.konvensi = {aktif, ylIds[]}` di db (disimpan lewat mekanisme db yang ada), pengaturan diletakkan di dalam menu Kontes dan menu Konvensi masing-masing (admin); BK membaca flag lewat sinkron Joss/viewer (jossSync.js, bkAdminApi.js) dan menyembunyikan menu Kontes/Konvensi di NAV (App.jsx baris ~2225, MORE ~2819). Konvensi: tampil hanya jika `aktif` DAN yl_id ada di daftar.

### 8. Rekap BK admin vs BK YL; Rata2 LHP kosong di admin
- Admin: bkAdminApi.js (listAllRekap, buildCombinedRekapItem ~1321, normalizeRekapPjl) membaca tabel `bk_rekap` (rekap PJL per potensi saja: Rumah/Pasar/...). Tidak ada field LHP/rata2 LHP di rekap itu.
- BK YL: `m.lhp` (Rata2 LHP) dihitung langsung dari state BK di client (App.jsx ~2081). PlgPjlView.tsx (admin) memakai `m.lhp` baris 1073/1337 — nilainya kosong bila sumbernya `bk_rekap` yang tidak membawa LHP.
- Dugaan akar: data rekap yang disimpan ke server tidak menyertakan rata2 KP/LHP; server menghitung ulang dari state. Perlu pastikan satu fungsi hitung (sumber tunggal) dipakai BK dan admin, atau `bkRekapRows(S)` ikut menyimpan `lhp`/`pj`. Tahap 3 harus: (a) bandingkan angka BK YL vs admin untuk 2-3 YL, (b) tambah field di rekap + migrasi SQL (sql/006), (c) tes di tests/bkAdminApi.test.ts.

### 9. Target / Bulan Lalu / Tahun Lalu per YL per varian
- Ada TargetManagerRow.tsx, ManagerView (grid Target ~2119), targetArchiveLookup.ts, historicalArchiveLookup.ts, annualTargetArchive.ts. Perlu perluasan struktur dari total per YL menjadi per varian (YO/OM/OS/YT) — hati-hati kompatibilitas data lama (isi total lama tetap terbaca).

### 10. Pengaturan Presentasi terlalu ramai
- PresentasiView.tsx = 8503 baris (380 KB), salah satu file terbesar. Tampilan awal "Pengaturan Urutan & Tampilan Slide" (~baris 3224) dan CustomSlideCard (~2227). Rencana: layar awal hanya 3 aksi besar (Pilih bulan, Mulai Presentasi, Atur Slide), sisanya dilipat (accordion) / halaman kedua.

### 11. Kenapa berat (temuan nyata)
- File sangat besar dimuat: PresentasiView.tsx 380 KB, src/bk/App.jsx 402 KB (satu komponen), ManagerView.tsx 5644 baris, server.ts 7398 baris. Lazy-load ada (20 titik) tapi BK dan sebagian view besar perlu dicek apakah ikut dalam bundle awal.
- BK: `cloudDirty` memakai `JSON.stringify(S)` setiap state berubah (baris 1125) + `JSON.stringify(S)` total 4 kali -> mahal saat data besar (apalagi tiap ketukan). Autosave localStorage 0,6 dtk juga stringify seluruh S.
- 12 `setInterval`/polling: App.tsx (ping + interval), BK retry 15 dtk, poll TB 8 dtk (tbQueueSync), BK tick 15 dtk, MotivasiBar, SesiKerja 30 dtk. Banyak berjalan walau tab tidak aktif.
- PDF/AI/chart library kemungkinan masuk bundle awal; perlu `vite build` + visualizer untuk ukuran sebenarnya (belum dijalankan; jaringan sandbox mati, npm install tidak bisa).
- Rencana tahap 10: (1) manualChunks + lazy BK/Presentasi/Charts; (2) ganti `JSON.stringify(S)` dengan penghitung versi (revisi counter) untuk dirty; (3) polling dihentikan saat `document.hidden`, interval diperlebar; (4) React.memo/useMemo pada baris tabel besar; (5) kurangi animasi/blur/shadow berat untuk HP entri; (6) hormati `prefers-reduced-motion`.

## PROMPT UNTUK CLAUDE AKUN LAIN (salin semua di bawah garis)
-----------------------------------------------------------------
Kamu melanjutkan perbaikan aplikasi "Yakult DP Jember 1 Sales System Pro" (zip terlampir: yakult-dp-jember-1-sales-system-pro.zip; React/Vite + server.ts + Supabase; BK di src/bk/App.jsx; admin di src/components). Bahasa: Indonesia, ramah pemula. Pengguna menimpa file hasil perbaikan langsung, jadi SETIAP TAHAP kirim HANYA file yang berubah (dengan path asli) dalam satu zip + ringkasan singkat. Jangan ubah fungsi lain; hindari angka desimal ditampilkan (bulatkan ke bawah kecuali persen) sesuai aturan lama. Jangan hapus data yang sudah tersimpan.

Daftar 11 permintaan asli:
1. Copy dari Spreadsheets lalu paste di Breakdown admin muncul kotak konfirmasi (dulu tidak). Cari akar masalah.
2. Tabel Evaluasi Harian admin menyesuaikan layar HP, tab, komputer, juga saat layar penuh.
3. Warna varian angka di Breakdown admin dipakai juga di Realisasi admin dan semua tempat yang menyebut angka varian.
4. Tulisan "tersimpan ke cloud" saat membuka BK dari admin muncul terus; cukup sekali.
5. Analisa AI di Evaluasi Harian admin harus meliputi data evaluasi BK; tombol Analisa AI di paling bawah.
6. Buka KP: berat, ukuran berubah saat digeser. Harus tampil utuh selayar (HP/tab/komputer), bisa di-zoom dengan halus.
7. Saklar on/off Kontes dan Konvensi: ON = menu tampil di BK, OFF = tidak. Konvensi bisa dipilih YL mana saja (tidak semua YL aktif). Pengaturan ada di menu masing-masing di admin.
8. Rekap BK di admin: samakan dengan BK YL; Rata2 LHP di admin kosong padahal di BK YL ada. Pastikan semua data sama.
9. Menu Target / Bulan Lalu / Tahun Lalu per YL dibuat per varian.
10. Tampilan awal Pengaturan Presentasi disederhanakan; semua menu ramah pengguna.
11. Aplikasi berat; analisa dan ringankan untuk HP entry-level (tidak panas).

Rencana tahap: 1 Analisa (SELESAI: baca file TAHAP-1-ANALISA-DAN-PROMPT-LANJUTAN.md bagian TEMUAN; file ini diperbarui sebagai TAHAP-6-STATUS-DAN-PROMPT-LANJUTAN.md) | 2 poin 1+4 | 3 poin 8 | 4 poin 6 | 5 poin 2+3 | 6 poin 5 | 7 poin 9 | 8 poin 7 | 9 poin 10 | 10 poin 11.

STATUS: Tahap 1-7 SELESAI. Tahap 8-10 BELUM.
Tahap 7 (poin 9): src/components/TargetManagerRow.tsx ditulis ulang (ekspor TARGET_GROUPS, TARGET_VARIANTS, targetColToField, round2): tiap YL punya 15 sel = 3 grup (target, bln_lalu, thn_lalu) x [Total(otomatis) + YO/OM/OS/YT]. Field baru di targetYLMap[area]: target_yo/om/os/yt, bln_lalu_yo.., thn_lalu_yo..; field total lama (target, bln_lalu, thn_lalu) TETAP ada dan = jumlah varian (round 2 desimal) hanya untuk grup yang baru diedit, jadi data lama hanya-total tetap terbaca dan layar/server lain yang memakai total tidak berubah. src/components/ManagerView.tsx: grid Target per YL totalCols 3 -> 12 (kolom c: grup=floor(c/4), varian=c%4), getTargetCellValue/setTargetBatchCellValues, label sel, header 2 baris + tfoot per varian, handleFetchTargetFromArchive mengisi per varian bila arsip punya, handleSyncTargetTimFromYL menjumlah per varian ke targetTKU bila ada isian varian (kalau tidak, perilaku lama). src/lib/targetArchiveLookup.ts: MonthRealizationData.perYLProduk (dari rata2Data.rows[].yo/om/os/yt; sumber arsip lain tidak punya per varian sehingga varian tidak terisi). Server /api/saveTargetYL format batch menyimpan objek apa adanya sehingga field varian ikut tersimpan; format 'nama' individual (YL) masih hanya total (target/bln_lalu/thn_lalu/e6) dan menimpa objek — tidak dipakai oleh Manager. Belum diuji di perangkat/server. Belum dikerjakan: histori/arsip tahunan (annualTargetArchive.ts, historicalArchiveLookup.ts) masih membaca total saja; tabel lebar 16 kolom mengandalkan scroll .bd-table-wrap (cek di HP).
Tahap 6 (poin 5): server.ts: fungsi baru buildBkEvalTextForAi(month) (memakai bkAdminHandle.computeTeamEval + bkTeamEvalCache yang sama dengan /api/getBkTeamEval; hanya bulan >= BK_CUTOFF_MONTH, selain itu teks 'data BK belum tersedia'); /api/gemini/evaluate kini menerima `month` dan menambahkan ringkasan BK (10 hari terakhir tim + akumulasi per YL: botol, hari, rata2/hari, %Beli, PB) ke prompt, plus bagian 'EVALUASI BK' pada format jawaban. src/components/EvaluasiView.tsx: kartu Analisa AI dijadikan const aiCard; untuk role manager dirender SETELAH BkTeamEvalSection (paling bawah), role yl tetap di tempat lama; fetch mengirim month. Belum diuji di server nyata (butuh GEMINI_API_KEY dan data BK bulan >= 2026-12). Catatan: fallback rule-based saat Gemini gagal belum memuat data BK. Endpoint /api/gemini/evaluate-yl (Analisa AI untuk YL) tidak diubah.
Tahap 5b (poin 3 lanjutan): Rata2BulananTab (kelas bd-v-* pada sel YO/OM/OS/YT), PlgPjlView (sheet realisasi tim: VAR_FC, warna lewat style fc), src/bk/App.jsx SheetView mendukung st.fc (warna teks sel), PresentasiView PRODUCT_LABELS warna YO #c8102e & YT #3b82f6. Tidak ada angka varian di ManagerDashboardTab/SalesRecordTKU. KOREKSI TEMUAN: header YO/OM/OS/YT di EvaluasiView TERNYATA SEJAJAR. Urutan kolom baris: 3-6 = varian penjualan HARI INI (tanpa header, memang disembunyikan), 7 = Penjualan Hari Ini, 8 = Akm, 9-12 = Rata-rata bulan ini per varian YO/OM/OS/YT (header 'Bulan Ini' mengacu ke sini dan kolom ini TETAP tampil), 13 = ALL. Jangan menyembunyikan header YO-YT tanpa menyembunyikan kolom 9-12 juga. Masih terbuka: angka kolom 9-12 belum diberi warna varian, dan header 'Bulan Ini' colSpan=6 punya 5 sub-judul (kolom Akm tanpa sub-judul).
Tahap 5: (poin 2, 3) komponen baru src/components/FitToWidth.tsx (CSS zoom otomatis pas lebar; max 1x normal, 2x saat layar penuh; min 0.45 kolom lengkap / 0.6 ringkas; di bawah itu baru boleh geser) membungkus <table> di src/components/EvaluasiView.tsx; kartu tabel jadi col-span-12 saat layar penuh; tinggi layar penuh 100dvh. (poin 3) warna angka varian (YO merah, OM kuning, OS pink, YT biru; variabel --variant-* di src/index.css, sama dengan Breakdown) dipasang di LhppRealisasiView lewat CSS data-c dengan kelas .lhpp-var dan .lhpp-ylm (index.css bagian bawah). SUDAH: Breakdown & Realisasi admin (ManagerView, kelas bd-n-*/bd-v-* sudah ada) dan LHPP. (Sisa tempat sudah ditangani di tahap 5b, lihat di atas.) Catatan lama: grep 'YO'/'OM'/'OS'/'YT' di komponen tersebut dan pakai var(--variant-*) atau kelas bd-n-*. Belum diuji di perangkat.
Tahap 4 (poin 6): akar masalah = zoom lama mengubah font/lebar/padding tiap sel lewat state React di tiap gerakan jari (ribuan <td> render ulang), kpBuild dihitung ulang tiap render App, tinggi fullscreen 100vh. Perbaikan di src/bk/App.jsx: komponen baru KPViewer (React.memo; tabel dirender sekali z=1; zoom = CSS zoom; saat cubit hanya transform GPU lalu dikunci saat jari diangkat; Ctrl+scroll; tombol -/+/reset via objek kpCtl; awal = pas lebar layar, 100% = fit; ResizeObserver hanya bereaksi pada perubahan LEBAR), kpBuildC (cache per identitas S), fullscreen height 100dvh. src/components/PlgPjlView.tsx (KP admin) memakai KPViewer juga (file ini juga memuat perbaikan tahap 3 — selalu pakai versi terbaru). Belum diuji di perangkat nyata.
Tahap 3 (poin 8) AKAR MASALAH TERBUKTI: syncState() di src/bk/jossSync.js membuang `master` Joss dari bk_state.data; GET /api/bk-admin/plg-pjl hanya mengirim state_data, dan PlgPjlView memanggil rkBuild/lhpOf tanpa jossOn => jossMasterOf() null => LHP/realisasi nol. Perbaikan: bkAdminApi.js (/plg-pjl kini menyertakan `master` per YL untuk bulan terpilih lewat repo.getYlMaster atau buildBkMasterDataForYl) dan src/components/PlgPjlView.tsx (applyMasterToBkState + jossOn=true di rkBuild dan lhpOf). Belum diuji di server nyata. Belum dilakukan: perbandingan angka bk_rekap (plg/rk/ra/rb/pjl per kategori) vs BK YL untuk bulan lama (halaman historis PlgPjlView tidak memuat master); cek di tahap lanjutan bila pengguna masih menemukan selisih.
Tahap 2 mengubah 3 file: src/components/useSimpleGrid.tsx (paste native juga ditangkap saat fokus di input bila isinya tabel; skip jika sudah ditangani; atribut data-no-grid-paste), src/components/ClipboardFallbackModal.tsx (tempel di kotak manual langsung dipakai tanpa tombol Gunakan Data), src/bk/App.jsx (handleEmbedSave: toast 'tersimpan ke Cloud' hanya sekali, direset saat gagal; simpan manual tetap tampil). Belum diuji di perangkat: minta pengguna menguji paste dari Spreadsheets (Ctrl+V dan tombol Tempel) dan memberi tahu bila kotak masih muncul.
[Pengguna/Claude sebelumnya: perbarui baris ini setelah tiap tahap, mis. "Tahap 2 SELESAI: file X, Y"]

Tugas berikutnya: TAHAP 8 (poin 7: saklar Kontes & Konvensi + pilih YL konvensi; lihat TEMUAN poin 7).

Cara kerja: (1) unzip, baca bagian TEMUAN poin tahap yang dikerjakan, (2) verifikasi temuan di kode (temuan poin 1 masih dugaan), (3) perbaiki, uji dengan `npx tsc --noEmit` / `npm test` bila bisa, (4) kirim zip file berubah + prompt lanjutan yang diperbarui (apa sudah, apa belum).
-----------------------------------------------------------------
