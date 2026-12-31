# Bản cập nhật quản lý kho phụ tùng

## Có trong gói
- `index.html`: mã nguồn hiện tại, bổ sung nút FILE KIỂM KHO (4 cột; tổng chỉ cộng tồn các thùng, không cộng hàng trên kệ), đổi vị trí từng thùng và toàn bộ thùng theo mã kho.
- `config.js`: giữ nguyên cấu hình Supabase đã cung cấp.
- `supabase_upgrade.sql`: tạo hai RPC đổi vị trí. Chỉ quản lý được thao tác; chặn khi có phiếu pending.
- `supabase_schedule_cleanup.sql`: lịch xóa phiếu approved sau 7 ngày. Notification liên quan sẽ xóa theo FK CASCADE nếu cấu hình hiện tại đúng như đã kiểm tra.
- `.github/workflows/supabase-backup.yml` và `scripts/backup_supabase_to_drive.py`: sao lưu Google Drive.

## Cập nhật GitHub
Thay `index.html` và thêm các file mới. Giữ nguyên `config.js` đang chạy trên GitHub nếu cấu hình trên website khác file này. Không tải `supabase_setup.sql` lên để chạy trên database hiện tại.

## SQL
Chạy `supabase_upgrade.sql` trong Supabase SQL Editor. Chỉ chạy `supabase_schedule_cleanup.sql` sau khi đã bật pg_cron và xác nhận muốn xóa phiếu approved đủ 7 ngày.

## Sao lưu Drive
Trong GitHub Repository > Settings > Secrets and variables > Actions, tạo 3 secrets: `SUPABASE_DB_URL`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_DRIVE_FOLDER_ID`. DB URL và service account JSON chỉ lưu trong Secrets, tuyệt đối không commit vào mã nguồn. Chạy workflow thủ công một lần và kiểm tra file trong Drive trước khi tin cậy lịch tự động.

## Giới hạn kiểm thử
Gói được tạo từ mã nguồn bạn cung cấp; chưa kết nối hoặc chạy trên Supabase/GitHub thật. Hãy kiểm tra website sau deploy và thử trên dữ liệu thử trước khi dùng chính thức.


## Quản lý nhân viên (nhánh thử nghiệm)

Các file bổ sung trên nhánh `feature/employee-management`:
- `supabase_employee_management.sql`: tạo hồ sơ tên đăng nhập cho các Auth user hiện tại, hồ sơ nhân viên mới, và restrictive RLS gate theo trạng thái active.
- `supabase/functions/employee-admin/index.ts`: Edge Function xử lý đăng nhập bằng tên đăng nhập, liệt kê/tạo/khóa/tái sử dụng tài khoản. Service-role key chỉ được đọc từ Edge Function secrets.
- `supabase/config.toml`: tắt xác thực JWT tự động ở gateway cho function này vì action đăng nhập chưa có session; các action quản trị vẫn tự xác minh bearer token và role manager trong function.

### Các bước cần thực hiện trước khi dùng

1. Sao lưu database hiện tại và kiểm tra bản sao lưu có thể khôi phục.
2. Trong Supabase SQL Editor, chạy riêng `supabase_employee_management.sql`. Không chạy lại `supabase_setup.sql`.
3. Cài Supabase CLI, liên kết đúng project, sau đó đặt secrets:
   `supabase secrets set SUPABASE_URL=... SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=...`
4. Deploy function từ thư mục repo:
   `supabase functions deploy employee-admin --no-verify-jwt`
   (Function tự kiểm tra manager token cho mọi action quản trị; chỉ action login được phép gọi không có session.)
5. Lưu ý: hồ sơ tài khoản hiện tại được tạo với tên đăng nhập dựa trên phần trước dấu @ trong email. Kiểm tra danh sách và xử lý trùng tên trước khi thông báo tài khoản cho nhân viên.
6. Kiểm tra đăng nhập, tạo mới, khóa, tái sử dụng trên tài khoản thử trước. Không merge nhánh này vào `main` trước khi kiểm thử.

Không đặt `SUPABASE_SERVICE_ROLE_KEY` trong `config.js`, HTML, GitHub Pages hoặc bất kỳ file frontend nào.
