
import os
import json
import subprocess
import tempfile
import hashlib

from datetime import datetime, timezone
from google.oauth2.credentials import Credentials
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

DB = os.environ['SUPABASE_DB_URL']
ROOT = os.environ['GOOGLE_DRIVE_FOLDER_ID']

SCOPES = ['https://www.googleapis.com/auth/drive']

creds = Credentials.from_authorized_user_info(
    json.loads(os.environ['GOOGLE_OAUTH_TOKEN_JSON']),
    scopes=SCOPES
)

if not creds.valid:
    if creds.expired and creds.refresh_token:
        creds.refresh(Request())
    else:
        raise RuntimeError("Google OAuth credentials are invalid")

drive = build('drive', 'v3', credentials=creds)

now = datetime.now(timezone.utc)
stamp = now.strftime('%Y%m%dT%H%M%SZ')


def folder(name, parent):
    q = (
        f"name='{name}' and "
        "mimeType='application/vnd.google-apps.folder' and "
        f"'{parent}' in parents and trashed=false"
    )

    result = drive.files().list(
        q=q,
        fields='files(id,name)',
        pageSize=100
    ).execute().get('files', [])

    if result:
        return result[0]['id']

    return drive.files().create(
        body={
            'name': name,
            'mimeType': 'application/vnd.google-apps.folder',
            'parents': [parent]
        },
        fields='id'
    ).execute()['id']


def prune(fid, keep):
    result = drive.files().list(
        q=f"'{fid}' in parents and trashed=false",
        orderBy='createdTime desc',
        fields='files(id,name,createdTime)',
        pageSize=100
    ).execute().get('files', [])

    for item in result[keep:]:
        drive.files().update(
            fileId=item['id'],
            body={'trashed': True}
        ).execute()


with tempfile.TemporaryDirectory() as td:
    path = os.path.join(td, f'supabase_{stamp}.dump')

    subprocess.run([
        'pg_dump',
        DB,
        '--format=custom',
        '--no-owner',
        '--no-acl',
        '-f',
        path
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

        print(f'Uploaded: {name}')

    upload(daily, 'daily')
    prune(daily, 7)

    if now.weekday() == 6:
        upload(weekly, 'weekly')
        prune(weekly, 4)

    if now.day == 1:
        upload(monthly, 'monthly')
        prune(monthly, 12)

print('BACKUP COMPLETED SUCCESSFULLY')
