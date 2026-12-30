-- Chạy một lần trong Supabase > SQL Editor > New query.
-- Hai RPC này xử lý phiếu và tồn kho trong cùng một transaction.
-- Chỉ quản lý được xác nhận/từ chối; không cần mở quyền UPDATE trực tiếp cho trình duyệt.

create or replace function public.approve_pick_request(
  p_request_id uuid,
  p_processing_type text default 'sale'
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.pick_requests%rowtype;
  v_box public.inventory_boxes%rowtype;
  v_part public.parts%rowtype;
  v_qty numeric;
begin
  if auth.uid() is null or not public.current_user_is_manager() then
    raise exception 'MANAGER_ONLY: Chỉ quản lý mới được xác nhận phiếu.';
  end if;

  if p_processing_type not in ('sale', 'shelf') then
    raise exception 'INVALID_PROCESSING_TYPE';
  end if;

  select * into v_request
  from public.pick_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'PICK_REQUEST_NOT_FOUND: Không tìm thấy phiếu lấy hàng.';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'PICK_REQUEST_NOT_PENDING: Phiếu không còn ở trạng thái chờ xác nhận.';
  end if;

  select * into v_box
  from public.inventory_boxes
  where id = v_request.box_id
  for update;

  if not found then
    raise exception 'PICK_BOX_NOT_FOUND: Không tìm thấy thùng hàng.';
  end if;

  select * into v_part
  from public.parts
  where id = v_request.part_id
  for update;

  if not found or v_box.part_id <> v_part.id then
    raise exception 'PICK_PART_MISMATCH: Thùng hàng không khớp với mã kho của phiếu.';
  end if;

  v_qty := v_request.quantity;
  if v_qty is null or v_qty <= 0 or v_qty <> trunc(v_qty) then
    raise exception 'PICK_QUANTITY_INVALID: Số lượng phiếu không hợp lệ.';
  end if;
  if coalesce(v_box.quantity_remaining, 0) < v_qty then
    raise exception 'PICK_BOX_NOT_ENOUGH: Số lượng tồn trong thùng không đủ.';
  end if;

  if p_processing_type = 'shelf' then
    if upper(trim(coalesce(v_part.category, ''))) <> 'BỐ THẮNG' then
      raise exception 'PICK_SHELF_NOT_ALLOWED: Chỉ nhóm hàng BỐ THẮNG mới hỗ trợ chuyển lên kệ.';
    end if;
    update public.parts
    set shelf_quantity = coalesce(shelf_quantity, 0) + v_qty
    where id = v_part.id;
  end if;

  update public.inventory_boxes
  set quantity_remaining = quantity_remaining - v_qty
  where id = v_box.id;

  update public.pick_requests
  set status = 'approved',
      processing_type = p_processing_type
  where id = v_request.id;

  return case when p_processing_type = 'shelf'
    then 'Đã xác nhận phiếu và chuyển hàng lên kệ.'
    else 'Đã xác nhận phiếu và trừ số lượng trong thùng.' end;
end;
$$;

create or replace function public.reject_pick_request(p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.pick_requests%rowtype;
begin
  if auth.uid() is null or not public.current_user_is_manager() then
    raise exception 'MANAGER_ONLY: Chỉ quản lý mới được từ chối phiếu.';
  end if;

  select * into v_request
  from public.pick_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'PICK_REQUEST_NOT_FOUND: Không tìm thấy phiếu lấy hàng.';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'PICK_REQUEST_NOT_PENDING: Phiếu không còn ở trạng thái chờ xác nhận.';
  end if;

  update public.pick_requests
  set status = 'rejected'
  where id = v_request.id;

  return 'Đã từ chối phiếu lấy hàng. Số lượng giữ chỗ đã được giải phóng.';
end;
$$;

revoke all on function public.approve_pick_request(uuid, text) from public;
revoke all on function public.reject_pick_request(uuid) from public;
grant execute on function public.approve_pick_request(uuid, text) to authenticated;
grant execute on function public.reject_pick_request(uuid) to authenticated;
