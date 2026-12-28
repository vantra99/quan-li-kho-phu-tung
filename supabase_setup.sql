-- Chạy toàn bộ đoạn SQL này trong Supabase → SQL Editor → New query
create extension if not exists pgcrypto;

create table if not exists public.parts (
  id uuid primary key default gen_random_uuid(),
  part_code text not null unique,
  bin_code text not null,
  name text not null,
  oem_codes text default '',
  vehicle text default '',
  unit text default 'Cái',
  min_qty numeric not null default 0 check (min_qty >= 0),
  opening_qty numeric not null default 0 check (opening_qty >= 0),
  note text default '',
  created_at timestamptz not null default now()
);

create table if not exists public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.parts(id) on delete restrict,
  kind text not null check (kind in ('in','out')),
  quantity numeric not null check (quantity > 0),
  move_date date not null default current_date,
  person text default '',
  reference text default '',
  note text default '',
  created_at timestamptz not null default now()
);

alter table public.parts enable row level security;
alter table public.stock_moves enable row level security;

-- Mọi tài khoản đã đăng nhập trong dự án này có quyền sử dụng chung kho.
-- Chỉ mời/tạo tài khoản cho nhân viên được phép truy cập.
drop policy if exists "auth users manage parts" on public.parts;
create policy "auth users manage parts" on public.parts
for all to authenticated using (true) with check (true);

drop policy if exists "auth users manage stock moves" on public.stock_moves;
create policy "auth users manage stock moves" on public.stock_moves
for all to authenticated using (true) with check (true);

create index if not exists stock_moves_item_id_idx on public.stock_moves(item_id);
create index if not exists stock_moves_date_idx on public.stock_moves(move_date desc);
create index if not exists parts_bin_code_idx on public.parts(bin_code);
create index if not exists parts_name_idx on public.parts(name);
