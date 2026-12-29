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
