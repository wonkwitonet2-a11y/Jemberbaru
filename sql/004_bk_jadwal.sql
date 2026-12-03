-- Tahap B: jadwal kunjungan YL diatur admin di Joss (BK hanya membaca).
-- Jalankan sekali di Supabase (SQL Editor). Aman dijalankan ulang. Tidak mengubah/menghapus tabel lama.
-- Seperti tabel bk_* lain: RLS aktif tanpa policy; hanya server (service key) yang mengakses.

create table if not exists bk_jadwal (
  yl_id      text    primary key,
  cfg        jsonb   not null default '{}'::jsonb,   -- { mode: ganjil|genap|center|manual, span: sore_pagi|pagi_sore, days: null | [0..6] }
  skip       jsonb   not null default '{}'::jsonb,   -- { "YYYY-MM-DD": true }  tanggal pola yang diliburkan
  add        jsonb   not null default '{}'::jsonb,   -- { "YYYY-MM-DD": true }  tanggal tambahan kunjungan
  rev        integer not null default 1,             -- naik setiap admin menyimpan
  oleh       text,
  updated_ms bigint
);
alter table bk_jadwal enable row level security;
