-- Quản lý nhân viên: chạy sau khi sao lưu database hiện tại.
-- Không xóa auth.users hoặc dữ liệu lịch sử. Tài khoản cũ được giữ nguyên user_id.
create table if not exists public.employee_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  full_name text not null default '',
  status text not null default 'active' check (status in ('active','locked','reused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists employee_profiles_username_current_uidx
  on public.employee_profiles (lower(username)) where status in ('active','locked');
create index if not exists employee_profiles_status_idx on public.employee_profiles(status);

-- Tạo hồ sơ cho tài khoản đang tồn tại; không sửa role hoặc lịch sử của họ.
-- Giữ trạng thái khóa cho tài khoản Auth hiện đang bị ban, tránh mở lại access token cũ.
do $$
declare u record; v_base text; v_username text;
begin
  for u in
    select au.id, au.email, au.banned_until, coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name','') as full_name
    from auth.users au
    left join public.employee_profiles ep on ep.user_id=au.id
    where ep.user_id is null
  loop
    v_base := lower(regexp_replace(split_part(coalesce(u.email,''),'@',1),'[^a-zA-Z0-9._-]','','g'));
    if length(v_base)<3 then v_base := 'nv' || left(replace(u.id::text,'-',''),8); end if;
    v_username := v_base;
    if exists(select 1 from public.employee_profiles where lower(username)=lower(v_username) and status in ('active','locked')) then
      v_username := left(v_base, greatest(3, 40-length(left(replace(u.id::text,'-',''),6))-1)) || '_' || left(replace(u.id::text,'-',''),6);
    end if;
    insert into public.employee_profiles(user_id,username,full_name,status)
    values(u.id,v_username,coalesce(nullif(trim(u.full_name),''),v_username),case when u.banned_until > now() then 'locked' else 'active' end)
    on conflict(user_id) do nothing;
  end loop;
end $$;

alter table public.employee_profiles enable row level security;
drop policy if exists employee_profiles_manager_read on public.employee_profiles;
create policy employee_profiles_manager_read on public.employee_profiles
  for select to authenticated using (public.current_user_is_manager());
revoke all on public.employee_profiles from anon, authenticated;
grant select on public.employee_profiles to authenticated;
grant all on public.employee_profiles to service_role;

-- Helper để các policy của dữ liệu kho có thể kiểm tra tài khoản còn hoạt động.
-- Khi khóa tài khoản, Edge Function sẽ ban Auth và chuyển hồ sơ sang locked.
-- Restrictive RLS gate bên dưới chặn access token cũ trước khi JWT hết hạn.
create or replace function public.current_user_is_active_employee()
returns boolean
language sql stable security definer set search_path=public
as $$
  select exists (
    select 1 from public.employee_profiles
    where user_id=auth.uid() and status='active'
  );
$$;
revoke all on function public.current_user_is_active_employee() from public;
grant execute on function public.current_user_is_active_employee() to authenticated;

-- Trigger cập nhật updated_at.
create or replace function public.set_employee_profile_updated_at()
returns trigger language plpgsql set search_path=public
as $$ begin new.updated_at=now(); return new; end; $$;
drop trigger if exists trg_employee_profiles_updated_at on public.employee_profiles;
create trigger trg_employee_profiles_updated_at before update on public.employee_profiles
for each row execute function public.set_employee_profile_updated_at();

-- Ràng buộc trạng thái active ở tầng RLS (restrictive policy).
-- Policy restrictive được AND với các policy hiện hữu, không cần thay thế
-- quyền manager/employee hiện tại. Access token cũ của tài khoản bị khóa
-- cũng không thể đọc/ghi các bảng này sau khi status chuyển thành locked.
do $$
declare t text;
begin
  foreach t in array array[
    'parts','stock_moves','user_roles','part_notes','notifications',
    'inventory_boxes','inventory_locations','pick_requests','part_note_reads'
  ] loop
    if to_regclass('public.'||t) is not null then
      -- Ensure the restrictive gate is actually enforced, even if a table's RLS was not enabled yet.
      execute format('alter table public.%I enable row level security',t);
      execute format('drop policy if exists employee_active_session_gate on public.%I',t);
      execute format(
        'create policy employee_active_session_gate on public.%I as restrictive for all to authenticated using (public.current_user_is_active_employee()) with check (public.current_user_is_active_employee())',
        t
      );
    end if;
  end loop;
end $$;
