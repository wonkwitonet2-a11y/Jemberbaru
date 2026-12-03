-- Tahap 5: sesi kerja yang dikontrol admin + jejak perjalanan YL.
-- Jalankan sekali di Supabase (SQL Editor). Aman dijalankan ulang. Tidak mengubah/menghapus tabel lama.
-- Seperti tabel bk_* lain: RLS aktif tanpa policy; hanya server (service key) yang mengakses.

-- Satu baris per YL per tanggal (WIB): perintah terakhir admin + konfirmasi dari HP.
create table if not exists bk_sesi (
  yl_id       text    not null,
  tgl         date    not null,
  status      text    not null check (status in ('mulai', 'berhenti')),
  rev         integer not null default 1,      -- naik setiap ada perintah baru pada hari itu
  mulai_ms    bigint,                          -- waktu perintah mulai (epoch ms)
  berhenti_ms bigint,                          -- waktu perintah berhenti (epoch ms)
  oleh        text,
  updated_ms  bigint,
  ack_rev     integer not null default 0,      -- revisi yang sudah dijalankan HP
  ack_ms      bigint,                          -- kapan HP melaporkan
  last_t      bigint,                          -- waktu titik GPS terakhir yang diterima
  primary key (yl_id, tgl)
);
create index if not exists bk_sesi_tgl_idx on bk_sesi (tgl);
alter table bk_sesi enable row level security;

-- Titik jejak. Satu titik = ±40 byte data; dengan penyaringan di HP sekitar 1.000-2.000 titik per YL per hari.
create table if not exists bk_jejak (
  yl_id text             not null,
  tgl   date             not null,
  t     bigint           not null,             -- waktu titik (epoch ms)
  lat   double precision not null,
  lng   double precision not null,
  acc   integer,                               -- akurasi (meter)
  primary key (yl_id, tgl, t)
);
create index if not exists bk_jejak_tgl_idx on bk_jejak (tgl);
alter table bk_jejak enable row level security;
