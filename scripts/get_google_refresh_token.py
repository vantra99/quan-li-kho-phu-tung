import json
from pathlib import Path

from google_auth_oauthlib.flow import InstalledAppFlow

CLIENT_FILE = Path("client_secret.json")
SCOPES = ["https://www.googleapis.com/auth/drive.file"]

if not CLIENT_FILE.exists():
    raise SystemExit("Khong tim thay client_secret.json. Hay dat file nay trong thu muc goc cua repository.")

flow = InstalledAppFlow.from_client_secrets_file(str(CLIENT_FILE), SCOPES)
credentials = flow.run_local_server(
    host="localhost",
    port=0,
    access_type="offline",
    prompt="consent",
)

if not credentials.refresh_token:
    raise SystemExit(
        "Google khong tra ve refresh token. Hay thu lai va dam bao dang cap quyen lan dau "
        "voi prompt=consent."
    )

print("\n=== GOOGLE OAUTH REFRESH TOKEN ===")
print(json.dumps({
    "token": credentials.token,
    "refresh_token": credentials.refresh_token,
    "token_uri": credentials.token_uri,
    "client_id": credentials.client_id,
    "client_secret": credentials.client_secret,
    "scopes": credentials.scopes,
}, ensure_ascii=False, indent=2))
print("\nChi copy noi dung JSON o tren vao GitHub Actions Secret; khong gui vao chat va khong commit vao repository.")
