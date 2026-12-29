-- CHẠY TRÊN DATABASE HIỆN TẠI. Sao lưu trước khi chạy trên dữ liệu thật.
-- Hai RPC chỉ đổi inventory_boxes.location_id, không sửa mã thùng/số lượng/lịch sử.
create or replace function public.move_inventory_box_location(p_box_id uuid, p_location_code text)
returns text language plpgsql security definer set search_path=public as $$
declare v_part uuid; v_loc uuid; v_code text;
begin
 if auth.uid() is null or not public.current_user_is_manager() then raise exception 'MANAGER_ONLY'; end if;
 v_code := upper(trim(coalesce(p_location_code,''))); if v_code='' then raise exception 'LOCATION_REQUIRED'; end if;
 select part_id into v_part from public.inventory_boxes where id=p_box_id for update; if v_part is null then raise exception 'BOX_NOT_FOUND'; end if;
 if exists(select 1 from public.pick_requests where box_id=p_box_id and status='pending') then raise exception 'PENDING_REQUEST_EXISTS'; end if;
 insert into public.inventory_locations(part_id,location_code) values(v_part,v_code) on conflict do nothing;
 select id into v_loc from public.inventory_locations where part_id=v_part and upper(trim(location_code))=v_code limit 1;
 update public.inventory_boxes set location_id=v_loc where id=p_box_id; return 'Đã cập nhật vị trí thùng.';
end; $$;
revoke all on function public.move_inventory_box_location(uuid,text) from public; grant execute on function public.move_inventory_box_location(uuid,text) to authenticated;

create or replace function public.move_part_boxes_location(p_part_id uuid, p_location_code text)
returns text language plpgsql security definer set search_path=public as $$
declare v_loc uuid; v_code text; v_count integer;
begin
 if auth.uid() is null or not public.current_user_is_manager() then raise exception 'MANAGER_ONLY'; end if;
 v_code := upper(trim(coalesce(p_location_code,''))); if v_code='' then raise exception 'LOCATION_REQUIRED'; end if;
 perform 1 from public.parts where id=p_part_id for update; if not found then raise exception 'PART_NOT_FOUND'; end if;
 if exists(select 1 from public.pick_requests r join public.inventory_boxes b on b.id=r.box_id where b.part_id=p_part_id and r.status='pending') then raise exception 'PENDING_REQUEST_EXISTS'; end if;
 insert into public.inventory_locations(part_id,location_code) values(p_part_id,v_code) on conflict do nothing;
 select id into v_loc from public.inventory_locations where part_id=p_part_id and upper(trim(location_code))=v_code limit 1;
 update public.inventory_boxes set location_id=v_loc where part_id=p_part_id; get diagnostics v_count=row_count;
 return 'Đã cập nhật vị trí cho '||v_count||' thùng.';
end; $$;
revoke all on function public.move_part_boxes_location(uuid,text) from public; grant execute on function public.move_part_boxes_location(uuid,text) to authenticated;
