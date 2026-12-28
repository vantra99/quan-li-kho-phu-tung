# Quản lý kho phụ tùng ô tô — bản nhiều người dùng

Bản này sử dụng Supabase làm cơ sở dữ liệu dùng chung. Nhân viên đăng nhập trên điện thoại/máy tính và cùng xem dữ liệu.

## Chức năng
- Đăng nhập bằng email/mật khẩu Supabase.
- Danh mục phụ tùng: mã phụ tùng, mã kho, tên, mã OEM tương đương, hãng/xe, đơn vị, tồn tối thiểu, tồn đầu kỳ.
- Tìm kiếm theo mã phụ tùng, mã kho, mã OEM, tên hàng, hãng/xe.
- Nhập / xuất kho, cảnh báo không cho xuất vượt tồn ở giao diện.
- Lịch sử giao dịch, xuất CSV.
- Dữ liệu tập trung trên Supabase, dùng chung giữa các thiết bị.

## Cài đặt một lần
1. Tạo tài khoản và project mới tại https://supabase.com.
2. Trong project, mở **SQL Editor → New query**, dán toàn bộ nội dung `supabase_setup.sql`, rồi nhấn **Run**.
3. Mở **Project Settings → API** (hoặc API Keys). Sao chép Project URL và khóa `anon` / `publishable` public.
4. Mở `config.js`, thay:
   - `YOUR_SUPABASE_PROJECT_URL` bằng Project URL.
   - `YOUR_SUPABASE_ANON_PUBLIC_KEY` bằng khóa anon/public.
   Không bao giờ dùng `service_role` / `secret` key trong ứng dụng trình duyệt.
5. Tạo repository GitHub, tải cả `index.html`, `config.js`, `supabase_setup.sql` lên thư mục gốc.
6. Vào **Settings → Pages → Deploy from a branch**, chọn `main` và `/ (root)`, Save.
7. Trong Supabase → **Authentication → Users**, tạo tài khoản email/mật khẩu cho từng nhân viên. Nhân viên mở link GitHub Pages và đăng nhập.

## Lưu ý vận hành và bảo mật
- Chính sách SQL hiện cho phép mọi người dùng đã đăng nhập trong cùng Supabase project xem/sửa/xoá dữ liệu kho. Chỉ tạo tài khoản cho nhân viên được phép truy cập.
- Nếu nhân viên nghỉ việc, vô hiệu hoá/xoá tài khoản của họ trong Supabase Auth.
- Bản hiện tại không có phân quyền chủ kho/nhân viên, không có nhật ký ai sửa/xoá bản ghi. Chưa có cơ chế khoá giao dịch đồng thời phía máy chủ; hai người xuất cùng lúc có thể gây rủi ro tồn âm. Nên bổ sung RPC/transaction phía server và vai trò người dùng trước khi dùng ở kho có nhiều giao dịch đồng thời.
- Ứng dụng chặn xuất vượt tồn ở phía trình duyệt để hỗ trợ thao tác, nhưng đây chưa phải kiểm soát đồng thời đủ an toàn.
- Sao lưu cơ sở dữ liệu định kỳ trong Supabase.
