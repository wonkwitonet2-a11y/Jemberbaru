-- Skema dasar Buku Kunjung (BK) <-> Joss.
-- Jalankan sekali di Supabase (SQL Editor). Aman dijalankan ulang.
-- Semua tabel memakai RLS aktif tanpa policy; hanya server (service key) yang mengakses.

create table if not exists bk_yl (
  yl_id      text        primary key,
  nama       text        not null,
  area       text        not null default '',
  token_hash text        not null,
  aktif      boolean     not null default true,
  tku_id     integer,
  created_at timestamptz not null default now()
);
alter table bk_yl enable row level security;

create table if not exists bk_state (
  yl_id      text        primary key,
  data       jsonb       not null default '{}'::jsonb,
  rev        bigint      not null default 0,
  applied_op bigint      not null default 0,
  updated_at timestamptz not null default now()
);
alter table bk_state enable row level security;

create table if not exists bk_rekap (
  yl_id      text        not null,
  ym         text        not null,
  plg        integer     not null default 0,
  rk         integer     not null default 0,
  ra         integer     not null default 0,
  rb         integer     not null default 0,
  pjl        jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (yl_id, ym)
);
alter table bk_rekap enable row level security;

create table if not exists bk_koreksi (
  id         bigserial   primary key,
  yl_id      text        not null,
  tgl        date        not null,
  sesi       text        not null check (sesi in ('Pagi', 'Sore')),
  cust_id    text        not null,
  field      text        not null,
  value      jsonb,
  old_value  jsonb,
  oleh       text        not null default 'manager',
  created_at timestamptz not null default now()
);
create index if not exists bk_koreksi_yl_id_idx on bk_koreksi (yl_id, id);
alter table bk_koreksi enable row level security;

create table if not exists bk_master (
  yl_id      text        primary key,
  data       jsonb       not null default '{}'::jsonb,
  rev        integer     not null default 0,
  updated_at timestamptz not null default now()
);
alter table bk_master enable row level security;

create table if not exists bk_seragam (
  id         integer     primary key default 1,
  v          integer     not null default 0,
  items      jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint bk_seragam_satu_baris check (id = 1)
);
alter table bk_seragam enable row level security;
