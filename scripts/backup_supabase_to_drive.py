
import os, json, subprocess, tempfile, hashlib
from datetime import datetime, timezone
from google.oauth2 import service_account
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

DB = os.environ['SUPABASE_DB_URL']
ROOT = os.environ['GOOGLE_DRIVE_FOLDER_ID']

creds = service_account.Credentials.from_service_account_info(
    json.loads(os.environ['GOOGLE_SERVICE_ACCOUNT_JSON']),
    scopes=['https://www.googleapis.com/auth/drive']
)
drive = build('drive', 'v3', credentials=creds)

now = datetime.now(timezone.utc)
stamp = now.strftime('%Y%m%dT%H%M%SZ')


def folder(name, parent):
    q = f"name='{name}' and mimeType='application/vnd.google-apps.folder' and '{parent}' in parents and trashed=false"
    r = drive.files().list(
        q=q, fields='files(id,name)', pageSize=100
    ).execute().get('files', [])

    if r:
        return r[0]['id']

    return drive.files().create(
        body={
            'name': name,
            'mimeType': 'application/vnd.google-apps.folder',
            'parents': [parent]
        },
        fields='id'
    ).execute()['id']


def prune(fid, keep):
    r = drive.files().list(
        q=f"'{fid}' in parents and trashed=false",
        orderBy='createdTime desc',
        fields='files(id,name,createdTime)',
        pageSize=100
    ).execute().get('files', [])

    for f in r[keep:]:
        drive.files().update(
            fileId=f['id'],
            body={'trashed': True}
        ).execute()


with tempfile.TemporaryDirectory() as td:
    path = os.path.join(td, f'supabase_{stamp}.dump')

    subprocess.run([
        'pg_dump', DB,
        '--format=custom',
        '--no-owner',
        '--no-acl',
        '-f', path
    ], check=True)

    subprocess.run(
        ['pg_restore', '--list', path],
        check=True,
        stdout=subprocess.DEVNULL
    )

    with open(path, 'rb') as f:
        digest = hashlib.sha256(f.read()).hexdigest()

    daily = folder('Daily', ROOT)
    weekly = folder('Weekly', ROOT)
    monthly = folder('Monthly', ROOT)

    def upload(fid, label):
        name = f'{label}_{stamp}.dump'
        drive.files().create(
            body={
                'name': name,
                'parents': [fid],
                'description': f'SHA256 {digest}'
            },
            media_body=MediaFileUpload(
                path,
                mimetype='application/octet-stream'
            ),
            fields='id'
        ).execute()

    upload(daily, 'daily')
    prune(daily, 7)

    if now.weekday() == 6:
        upload(weekly, 'weekly')
        prune(weekly, 4)

    if now.day == 1:
        upload(monthly, 'monthly')
        prune(monthly, 12)
