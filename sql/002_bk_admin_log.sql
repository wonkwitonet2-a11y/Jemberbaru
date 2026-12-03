-- Catatan aksi admin Joss untuk menu BK (daftar YL, reset token, aktif/nonaktif, koreksi, dll)
-- Tanpa menyimpan PIN atau token asli.
create table if not exists bk_admin_log (
  id bigserial primary key,
  aksi text not null,
  yl_id text,
  oleh text,
  detail jsonb,
  created_at timestamptz not null default now()
);

alter table bk_admin_log enable row level security;
