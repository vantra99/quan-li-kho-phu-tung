-- Chay toan bo SQL nay trong Supabase > SQL Editor > New query.
-- Tao tai khoan trong Authentication > Users truoc, sau do gan vai tro quan ly o cuoi file.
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
  person text default '', reference text default '', note text default '',
  created_at timestamptz not null default now()
);

-- Vai tro: manager hoac employee. Mac dinh tai khoan moi la employee.
create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'employee' check (role in ('manager','employee')),
  updated_at timestamptz not null default now()
);
insert into public.user_roles(user_id, role) select id, 'employee' from auth.users on conflict (user_id) do nothing;

create or replace function public.handle_new_auth_user_role()
returns trigger language plpgsql security definer set search_path = public
as $$ begin insert into public.user_roles(user_id, role) values (new.id, 'employee') on conflict (user_id) do nothing; return new; end; $$;
drop trigger if exists on_auth_user_created_role on auth.users;
create trigger on_auth_user_created_role after insert on auth.users for each row execute procedure public.handle_new_auth_user_role();

create or replace function public.current_user_is_manager()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'manager'); $$;

-- Ghi chu rieng theo mat hang, co ten nguoi ghi va thoi gian.
create table if not exists public.part_notes (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.parts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  note text not null check (length(trim(note)) > 0),
  created_at timestamptz not null default now()
);

alter table public.parts enable row level security;
alter table public.stock_moves enable row level security;
alter table public.user_roles enable row level security;
alter table public.part_notes enable row level security;

-- Xoa policy cu cua ban dau (neu co) va tao policy phan quyen moi.
drop policy if exists "auth users manage parts" on public.parts;
drop policy if exists "parts_read_authenticated" on public.parts;
drop policy if exists "parts_manager_insert" on public.parts;
drop policy if exists "parts_manager_update" on public.parts;
drop policy if exists "parts_manager_delete" on public.parts;
create policy "parts_read_authenticated" on public.parts for select to authenticated using (true);
create policy "parts_manager_insert" on public.parts for insert to authenticated with check (public.current_user_is_manager());
create policy "parts_manager_update" on public.parts for update to authenticated using (public.current_user_is_manager()) with check (public.current_user_is_manager());
create policy "parts_manager_delete" on public.parts for delete to authenticated using (public.current_user_is_manager());

drop policy if exists "auth users manage stock moves" on public.stock_moves;
drop policy if exists "moves_read_authenticated" on public.stock_moves;
drop policy if exists "moves_manager_insert" on public.stock_moves;
drop policy if exists "moves_manager_update" on public.stock_moves;
drop policy if exists "moves_manager_delete" on public.stock_moves;
create policy "moves_read_authenticated" on public.stock_moves for select to authenticated using (true);
create policy "moves_manager_insert" on public.stock_moves for insert to authenticated with check (public.current_user_is_manager());
create policy "moves_manager_update" on public.stock_moves for update to authenticated using (public.current_user_is_manager()) with check (public.current_user_is_manager());
create policy "moves_manager_delete" on public.stock_moves for delete to authenticated using (public.current_user_is_manager());

-- Nhan vien chi doc vai tro cua chinh minh; quan ly doc va sua vai tro.
drop policy if exists "roles_read_own_or_manager" on public.user_roles;
drop policy if exists "roles_manager_all" on public.user_roles;
create policy "roles_read_own_or_manager" on public.user_roles for select to authenticated using (user_id = auth.uid() or public.current_user_is_manager());
create policy "roles_manager_all" on public.user_roles for all to authenticated using (public.current_user_is_manager()) with check (public.current_user_is_manager());

-- Nhan vien va quan ly duoc xem ghi chu; moi nguoi chi sua/xoa ghi chu cua minh.
drop policy if exists "notes_read_authenticated" on public.part_notes;
drop policy if exists "notes_insert_own" on public.part_notes;
drop policy if exists "notes_update_own_or_manager" on public.part_notes;
drop policy if exists "notes_delete_own_or_manager" on public.part_notes;
create policy "notes_read_authenticated" on public.part_notes for select to authenticated using (true);
create policy "notes_insert_own" on public.part_notes for insert to authenticated with check (user_id = auth.uid());
create policy "notes_update_own_or_manager" on public.part_notes for update to authenticated using (user_id = auth.uid() or public.current_user_is_manager()) with check (user_id = auth.uid() or public.current_user_is_manager());
create policy "notes_delete_own_or_manager" on public.part_notes for delete to authenticated using (user_id = auth.uid() or public.current_user_is_manager());

create index if not exists stock_moves_item_id_idx on public.stock_moves(item_id);
create index if not exists stock_moves_date_idx on public.stock_moves(move_date desc);
create index if not exists parts_bin_code_idx on public.parts(bin_code);
create index if not exists parts_name_idx on public.parts(name);
create index if not exists part_notes_part_id_idx on public.part_notes(part_id, created_at desc);

-- QUAN TRONG: sau khi tao tai khoan quan ly trong Authentication > Users,
-- thay email ben duoi bang email quan ly va chay rieng lenh UPDATE nay.
-- update public.user_roles ur set role = 'manager', updated_at = now()
-- from auth.users u where ur.user_id = u.id and lower(u.email) = lower('EMAIL_QUAN_LY_CUA_BAN');
