-- Tahap 3: Product Knowledge (PK) diisi admin di Joss, dibaca HP lewat sinkron.
-- Jalankan sekali di Supabase (SQL Editor). Aman dijalankan ulang. Tidak mengubah/menghapus tabel lama.
-- Satu baris saja (id = 1). RLS aktif tanpa policy; hanya server (service key) yang mengakses.

create table if not exists bk_pk (
  id         integer primary key default 1,
  v          integer not null default 0,                 -- naik setiap admin menyimpan
  items      jsonb   not null default '[]'::jsonb,       -- [{ judul, isi: [poin, ...] }]
  oleh       text,
  updated_ms bigint,
  constraint bk_pk_satu_baris check (id = 1)
);
alter table bk_pk enable row level security;
