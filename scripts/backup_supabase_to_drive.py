import hashlib
import json
import os
import re
import subprocess
import tempfile
import zipfile
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path

import psycopg
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload
from openpyxl import Workbook


DB_URL = os.environ["SUPABASE_DB_URL"]
ROOT_FOLDER_ID = os.environ["GOOGLE_DRIVE_FOLDER_ID"]
OAUTH_TOKEN_INFO = json.loads(os.environ["GOOGLE_OAUTH_TOKEN_JSON"])
VN_TZ = timezone(timedelta(hours=7))
DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"]
BACKUP_NAME_RE = re.compile(r"^Kho_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$")


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def query_inventory(connection):
    sql = """
        SELECT
            p.bin_code,
            p.oem_codes,
            p.category,
            p.shelf_quantity,
            p.shelf_location_code,
            COALESCE(boxes.box_count, 0) AS box_count,
            COALESCE(boxes.box_locations, '') AS box_locations,
            COALESCE(boxes.box_total, 0) AS box_total,
            p.note
        FROM public.parts AS p
        LEFT JOIN LATERAL (
            SELECT
                COUNT(*)::integer AS box_count,
                COALESCE(SUM(grouped.location_quantity), 0) AS box_total,
                COALESCE(
                    STRING_AGG(
                        grouped.location_code || ' (' || grouped.location_quantity::text || ')',
                        chr(10) ORDER BY grouped.location_code
                    ),
                    ''
                ) AS box_locations
            FROM (
                SELECT
                    COALESCE(il.location_code, 'Chưa có vị trí') AS location_code,
                    SUM(ib.quantity_remaining) AS location_quantity
                FROM public.inventory_boxes AS ib
                LEFT JOIN public.inventory_locations AS il
                    ON il.id = ib.location_id
                WHERE ib.part_id = p.id
                  AND ib.quantity_remaining > 0
                GROUP BY COALESCE(il.location_code, 'Chưa có vị trí')
            ) AS grouped
            CROSS JOIN LATERAL (
                SELECT COUNT(*)::integer AS active_box_count
                FROM public.inventory_boxes AS active_boxes
                WHERE active_boxes.part_id = p.id
                  AND active_boxes.quantity_remaining > 0
            ) AS active_count
        ) AS boxes ON TRUE
        ORDER BY p.bin_code NULLS LAST, p.name
    """
    # Count active boxes independently; location rows are aggregated only for display.
    sql = """
        SELECT
            p.bin_code,
            p.oem_codes,
            p.category,
            p.shelf_quantity,
            p.shelf_location_code,
            COALESCE(boxes.box_count, 0) AS box_count,
            COALESCE(locations.box_locations, '') AS box_locations,
            COALESCE(boxes.box_total, 0) AS box_total,
            p.note
        FROM public.parts AS p
        LEFT JOIN LATERAL (
            SELECT
                COUNT(*)::integer AS box_count,
                COALESCE(SUM(ib.quantity_remaining), 0) AS box_total
            FROM public.inventory_boxes AS ib
            WHERE ib.part_id = p.id
              AND ib.quantity_remaining > 0
        ) AS boxes ON TRUE
        LEFT JOIN LATERAL (
            SELECT STRING_AGG(
                grouped.location_code || ' (' || grouped.location_quantity::text || ')',
                chr(10) ORDER BY grouped.location_code
            ) AS box_locations
            FROM (
                SELECT
                    COALESCE(il.location_code, 'Chưa có vị trí') AS location_code,
                    SUM(ib.quantity_remaining) AS location_quantity
                FROM public.inventory_boxes AS ib
                LEFT JOIN public.inventory_locations AS il
                    ON il.id = ib.location_id
                WHERE ib.part_id = p.id
                  AND ib.quantity_remaining > 0
                GROUP BY COALESCE(il.location_code, 'Chưa có vị trí')
            ) AS grouped
        ) AS locations ON TRUE
        ORDER BY p.bin_code NULLS LAST, p.name
    """
    with connection.cursor() as cursor:
        cursor.execute(sql)
        rows = cursor.fetchall()

    output = []
    for row in rows:
        part_code, oem, category, shelf_qty, shelf_location, box_count, box_locations, box_total, note = row
        is_brake = (category or "").strip().upper() == "BỐ THẮNG"
        output.append((
            part_code or "",
            oem or "",
            shelf_qty if is_brake else None,
            shelf_location or "" if is_brake else "",
            box_count,
            box_locations,
            box_total,
            ((shelf_qty or 0) if is_brake else 0) + (box_total or 0),
            note or "",
        ))
    return output


def query_pick_history(connection):
    sql = """
        SELECT
            to_char(pr.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI:SS'),
            COALESCE(p.bin_code, ''),
            COALESCE(NULLIF(pr.requester_name, ''), NULLIF(pr.requester_email, ''), ''),
            pr.quantity,
            CASE
                WHEN pr.pick_type = 'full' THEN 'Lấy hết'
                WHEN pr.pick_type = 'partial' THEN 'Lấy lẻ'
                ELSE COALESCE(pr.pick_type, '')
            END,
            CASE
                WHEN pr.status = 'pending' THEN 'Đang chờ'
                WHEN pr.status = 'approved' THEN 'Đã xác nhận'
                WHEN pr.status = 'rejected' THEN 'Đã từ chối'
                ELSE COALESCE(pr.status, '')
            END,
            COALESCE(pr.manager_note, '')
        FROM public.pick_requests AS pr
        LEFT JOIN public.parts AS p ON p.id = pr.part_id
        ORDER BY pr.created_at ASC, pr.id ASC
    """
    with connection.cursor() as cursor:
        cursor.execute(sql)
        return cursor.fetchall()


def create_excel(path, backup_time, inventory_rows, history_rows, dump_hash):
    workbook = Workbook()
    info = workbook.active
    info.title = "Thông tin sao lưu"
    info.append(["Thông tin", "Giá trị"])
    info.append(["Ngày giờ sao lưu (giờ Việt Nam)", backup_time.strftime("%Y-%m-%d %H:%M:%S")])
    info.append(["Nguồn dữ liệu", "Supabase PostgreSQL"])
    info.append(["Phạm vi", "Bản tổng hợp tồn kho và toàn bộ lịch sử lấy hàng; bản .dump là bản phục hồi đầy đủ"])
    info.append(["Tệp phục hồi", "Kho_" + backup_time.strftime("%Y-%m-%d_%H-%M-%S") + ".dump"])
    info.append(["SHA-256 bản .dump", dump_hash])
    info.append(["Quy tắc thùng", "Chỉ tính thùng còn hàng (quantity_remaining > 0); thùng hết hàng không được tính"])
    info.append(["Lưu trữ", "Ngày: 7 bản; tuần: 4 bản; tháng: 12 bản; không tạo bản năm"])

    inventory = workbook.create_sheet("Tổng tồn kho")
    inventory.append([
        "STT", "Mã kho", "Mã OEM", "Số lượng trên kệ",
        "Vị trí kệ BỐ THẮNG", "Tổng số thùng", "Vị trí thùng (kèm số lượng)",
        "Tổng số lượng của thùng", "Tổng số lượng tồn", "Ghi chú mã kho"
    ])
    for index, row in enumerate(inventory_rows, start=1):
        inventory.append([index, *row])

    history = workbook.create_sheet("Lịch sử lấy hàng")
    history.append([
        "Ngày giờ (VN)", "Mã kho", "Người lấy", "Số lượng",
        "Hình thức", "Trạng thái", "Ghi chú quản lý"
    ])
    for row in history_rows:
        history.append(list(row))

    workbook.save(path)

    # XLSX is already ZIP-based; repack at maximum DEFLATE compression without changing workbook content.
    compressed_path = str(path) + ".compressed"
    with zipfile.ZipFile(path, "r") as source, zipfile.ZipFile(
        compressed_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9
    ) as target:
        for item in source.infolist():
            target.writestr(item, source.read(item.filename))
    os.replace(compressed_path, path)


def get_drive_service():
    credentials = Credentials.from_authorized_user_info(
        OAUTH_TOKEN_INFO, scopes=DRIVE_SCOPES
    )
    if not credentials.valid and credentials.refresh_token:
        from google.auth.transport.requests import Request
        credentials.refresh(Request())
    if not credentials.valid:
        raise RuntimeError("Google OAuth token is invalid or expired; check GOOGLE_OAUTH_TOKEN_JSON.")
    return build("drive", "v3", credentials=credentials, cache_discovery=False)


def get_or_create_folder(drive, name, parent_id):
    safe_name = name.replace("'", "\\'")
    query = (
        f"name='{safe_name}' and mimeType='application/vnd.google-apps.folder' "
        f"and '{parent_id}' in parents and trashed=false"
    )
    result = drive.files().list(
        q=query, fields="files(id,name)", pageSize=100,
        supportsAllDrives=True, includeItemsFromAllDrives=True
    ).execute().get("files", [])
    if result:
        return result[0]["id"]
    created = drive.files().create(
        body={
            "name": name,
            "mimeType": "application/vnd.google-apps.folder",
            "parents": [parent_id],
        },
        fields="id",
        supportsAllDrives=True,
    ).execute()
    return created["id"]


def upload_file(drive, folder_id, path, name, mime_type, description):
    drive.files().create(
        body={"name": name, "parents": [folder_id], "description": description},
        media_body=MediaFileUpload(path, mimetype=mime_type, resumable=True),
        fields="id,name",
        supportsAllDrives=True,
    ).execute()
    print(f"Uploaded: {name}")


def prune_backups(drive, folder_id, keep):
    files = []
    page_token = None
    while True:
        response = drive.files().list(
            q=f"'{folder_id}' in parents and trashed=false",
            orderBy="name desc",
            pageSize=1000,
            pageToken=page_token,
            fields="nextPageToken,files(id,name)",
            supportsAllDrives=True,
            includeItemsFromAllDrives=True,
        ).execute()
        files.extend(response.get("files", []))
        page_token = response.get("nextPageToken")
        if not page_token:
            break

    groups = defaultdict(list)
    for item in files:
        name = item.get("name", "")
        stem = name.rsplit(".", 1)[0] if "." in name else ""
        if BACKUP_NAME_RE.fullmatch(stem):
            groups[stem].append(item)

    ordered_stems = sorted(groups.keys(), reverse=True)
    for stem in ordered_stems[keep:]:
        for item in groups[stem]:
            drive.files().update(
                fileId=item["id"], body={"trashed": True}, supportsAllDrives=True
            ).execute()
            print(f"Pruned old backup file: {item['name']}")


def main():
    utc_now = datetime.now(timezone.utc)
    backup_time = utc_now.astimezone(VN_TZ)
    stamp = backup_time.strftime("%Y-%m-%d_%H-%M-%S")
    dump_name = f"Kho_{stamp}.dump"
    excel_name = f"Kho_{stamp}.xlsx"

    with tempfile.TemporaryDirectory() as temp_dir:
        dump_path = str(Path(temp_dir) / dump_name)
        excel_path = str(Path(temp_dir) / excel_name)

        subprocess.run(
            [
                "pg_dump", DB_URL, "--format=custom", "--no-owner", "--no-acl",
                "--verbose", "-f", dump_path
            ],
            check=True,
        )
        subprocess.run(
            ["pg_restore", "--list", dump_path],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        dump_hash = sha256_file(dump_path)

        with psycopg.connect(DB_URL, connect_timeout=30) as connection:
            inventory_rows = query_inventory(connection)
            history_rows = query_pick_history(connection)

        create_excel(excel_path, backup_time, inventory_rows, history_rows, dump_hash)

        drive = get_drive_service()
        folders = {
            "Daily": get_or_create_folder(drive, "Daily", ROOT_FOLDER_ID),
            "Weekly": get_or_create_folder(drive, "Weekly", ROOT_FOLDER_ID),
            "Monthly": get_or_create_folder(drive, "Monthly", ROOT_FOLDER_ID),
        }

        destinations = [("Daily", 7)]
        if backup_time.weekday() == 6:
            destinations.append(("Weekly", 4))
        if backup_time.day == 1:
            destinations.append(("Monthly", 12))

        for folder_name, keep_count in destinations:
            folder_id = folders[folder_name]
            description = (
                f"Backup time Vietnam: {backup_time.isoformat()}; "
                f"SHA256 dump: {dump_hash}"
            )
            upload_file(
                drive, folder_id, dump_path, dump_name,
                "application/octet-stream", description
            )
            upload_file(
                drive, folder_id, excel_path, excel_name,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                f"Backup time Vietnam: {backup_time.isoformat()}; "
                "Excel overview paired with the full PostgreSQL dump."
            )
            prune_backups(drive, folder_id, keep_count)

    print(
        "BACKUP COMPLETED SUCCESSFULLY: "
        f"{dump_name} + {excel_name}; "
        f"inventory rows={len(inventory_rows)}; history rows={len(history_rows)}"
    )


if __name__ == "__main__":
    main()
