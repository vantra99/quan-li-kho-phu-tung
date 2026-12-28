-- Nâng cấp nhóm hàng và tên hiển thị nhân viên.
-- An toàn khi chạy lại: chỉ thêm cột nếu chưa tồn tại; không xóa/sửa dữ liệu cũ.

ALTER TABLE public.parts
ADD COLUMN IF NOT EXISTS category text;

ALTER TABLE public.pick_requests
ADD COLUMN IF NOT EXISTS requester_name text;

ALTER TABLE public.part_notes
ADD COLUMN IF NOT EXISTS author_name text;

COMMENT ON COLUMN public.parts.category IS
'Nhóm hàng để phân loại và lọc kho, ví dụ LỌC GIÓ, LỌC LẠNH.';

COMMENT ON COLUMN public.pick_requests.requester_name IS
'Tên hiển thị của nhân viên được lưu tại thời điểm gửi phiếu.';

COMMENT ON COLUMN public.part_notes.author_name IS
'Tên hiển thị của người tạo ghi chú tại thời điểm gửi ghi chú.';

-- Giữ nguyên cột box_quantity_before đã được thêm ở bản nâng cấp trước.
ALTER TABLE public.pick_requests
ADD COLUMN IF NOT EXISTS box_quantity_before integer;

-- Xóa mã kho chỉ khi chưa từng phát sinh phiếu lấy hàng và không còn tồn.
-- Chạy đoạn SQL này trong Supabase SQL Editor trước khi cập nhật index.html.
CREATE OR REPLACE FUNCTION public.delete_unused_part(p_part_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid() AND role = 'manager'
  ) THEN
    RAISE EXCEPTION 'Chỉ quản lý mới được xóa mã kho.';
  END IF;

  SELECT bin_code INTO v_code
  FROM public.parts
  WHERE id = p_part_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mã kho không tồn tại hoặc đã được xóa.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.pick_requests WHERE part_id = p_part_id) THEN
    RAISE EXCEPTION 'Mã kho này đã từng phát sinh phiếu lấy hàng nên không thể xóa.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_boxes
    WHERE part_id = p_part_id AND COALESCE(quantity_remaining, 0) > 0
  ) THEN
    RAISE EXCEPTION 'Mã kho vẫn còn hàng trong thùng. Hãy xử lý tồn kho trước khi xóa.';
  END IF;

  -- Chỉ dọn dữ liệu phụ của mã kho không có giao dịch.
  DELETE FROM public.part_notes WHERE part_id = p_part_id;
  DELETE FROM public.inventory_boxes WHERE part_id = p_part_id;
  DELETE FROM public.inventory_locations WHERE part_id = p_part_id;
  DELETE FROM public.parts WHERE id = p_part_id;

  RETURN 'Đã xóa mã kho ' || v_code || '.';
END;
$$;

REVOKE ALL ON FUNCTION public.delete_unused_part(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_unused_part(uuid) TO authenticated;

-- Cho phép quản lý ẩn/hiện mã kho không thể xóa; không xóa dữ liệu hay lịch sử.
ALTER TABLE public.parts
ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.set_part_hidden(p_part_id uuid, p_hidden boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_code text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Bạn cần đăng nhập.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='manager') THEN
    RAISE EXCEPTION 'Chỉ quản lý mới được ẩn hoặc hiện mã kho.';
  END IF;
  UPDATE public.parts SET is_hidden=p_hidden WHERE id=p_part_id RETURNING bin_code INTO v_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mã kho không tồn tại.'; END IF;
  RETURN CASE WHEN p_hidden THEN 'Đã ẩn mã kho ' ELSE 'Đã hiện lại mã kho ' END || v_code || '.';
END;
$$;
REVOKE ALL ON FUNCTION public.set_part_hidden(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_part_hidden(uuid, boolean) TO authenticated;
