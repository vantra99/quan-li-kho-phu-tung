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


## Quản lý nhân viên

Chức năng quản lý nhân viên đã được triển khai trên website và Supabase vào ngày 31/12/2026.

- Migration `employee_management` đã áp dụng trên project Supabase hiện tại.
- Edge Function `employee-admin` đang hoạt động; khóa tài khoản được thực thi ở Auth và RLS.
- Tài khoản Auth hiện có được tạo tên đăng nhập từ phần trước dấu @ trong email; mật khẩu hiện tại được giữ nguyên.
- Tài khoản mới do quản lý tạo sẽ dùng tên đăng nhập và mật khẩu do quản lý thiết lập.
- Khi tái sử dụng tên đăng nhập đã khóa, hệ thống tạo Auth identity mới; hồ sơ và lịch sử của nhân viên cũ được giữ lại.

### Vận hành và bảo mật

- Không chạy lại `supabase_setup.sql` hoặc migration `employee_management` bằng tay.
- Không đặt `SUPABASE_SERVICE_ROLE_KEY` trong `config.js`, HTML hoặc GitHub Pages.
- Edge Function dùng các biến môi trường mặc định của Supabase; chỉ thao tác quản trị có bearer token hợp lệ và role manager mới được chấp nhận.
- Sau khi tạo tài khoản, quản lý nên thử đăng nhập bằng tài khoản mới trước khi bàn giao cho nhân viên.
- Khóa tài khoản sẽ chặn đăng nhập mới và quyền truy cập dữ liệu qua RLS; không xóa hồ sơ hay lịch sử cũ.
