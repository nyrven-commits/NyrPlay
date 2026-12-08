"""ImageKit avatar upload for NyrPlay.

Credentials are never sent to the frontend. Read them from the process
environment first, then from a .env file in the project root or the app data
folder so a packaged desktop build can be configured without rebuilding.
"""

from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
UPLOAD_URL = "https://upload.imagekit.io/api/v1/files/upload"
DELETE_URL = "https://api.imagekit.io/api/v1/files/{file_id}"
PROFILE_FOLDER = "/NyrPlay/Photo_Profile"
_ALLOWED_IMAGE_MIMES = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
}
_FILE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,128}$")
_SAFE_UID_RE = re.compile(r"[^A-Za-z0-9_-]+")


class ImageKitError(Exception):
    pass


def _dotenv_value(key: str) -> str:
    candidates = [
        Path(os.environ.get("NYRPLAY_DATA_DIR", "")) / ".env" if os.environ.get("NYRPLAY_DATA_DIR") else None,
        Path(__file__).resolve().parents[2] / ".env",
    ]
    pattern = re.compile(rf"^\s*{re.escape(key)}\s*=\s*(.*?)\s*$")
    for path in candidates:
        if not path or not path.is_file():
            continue
        try:
            for line in path.read_text(encoding="utf-8-sig").splitlines():
                match = pattern.match(line)
                if match:
                    return match.group(1).strip().strip('"').strip("'")
        except OSError:
            continue
    return ""


def credential(key: str) -> str:
    return os.environ.get(key, "") or _dotenv_value(key)


def configured() -> bool:
    return bool(credential("IMAGEKIT_PUBLIC_KEY") and credential("IMAGEKIT_PRIVATE_KEY"))


class ImageKitService:
    def delete_file(self, file_id: str) -> bool:
        clean_id = (file_id or "").strip()
        if not configured() or not clean_id or not _FILE_ID_RE.fullmatch(clean_id):
            return False
        token = base64.b64encode(f"{credential('IMAGEKIT_PRIVATE_KEY')}:".encode()).decode()
        request = urllib.request.Request(
            DELETE_URL.format(file_id=clean_id),
            headers={
                "Authorization": f"Basic {token}",
                "Accept": "application/json",
            },
            method="DELETE",
        )
        try:
            with urllib.request.urlopen(request, timeout=15):
                return True
        except Exception:
            return False

    def upload_avatar(
        self,
        data_url: str,
        filename: str = "avatar.png",
        *,
        owner_uid: str = "",
        old_file_id: str = "",
    ) -> dict[str, Any]:
        if not configured():
            raise ImageKitError("ImageKit belum dikonfigurasi. Isi IMAGEKIT_PUBLIC_KEY dan IMAGEKIT_PRIVATE_KEY.")

        if "," not in data_url or not data_url.startswith("data:image/"):
            raise ImageKitError("Gambar tidak valid.")
        header, payload = data_url.split(",", 1)
        mime_type = header.split(";", 1)[0].replace("data:", "").strip().lower()
        ext = _ALLOWED_IMAGE_MIMES.get(mime_type)
        if not ext:
            raise ImageKitError("Format gambar tidak didukung. Gunakan PNG, JPG, WebP, atau GIF.")
        try:
            raw = base64.b64decode(payload, validate=True)
        except Exception as error:
            raise ImageKitError("Data gambar tidak dapat dibaca.") from error
        if not raw:
            raise ImageKitError("Gambar kosong.")
        if len(raw) > MAX_UPLOAD_BYTES:
            raise ImageKitError("Ukuran gambar maksimal 5 MB.")

        clean_uid = _SAFE_UID_RE.sub("_", (owner_uid or "").strip()).strip("_")[:64]
        if clean_uid:
            target_name = f"avatar_{clean_uid}.{ext}"
            use_unique = "false"
        else:
            stem = re.sub(r"[^A-Za-z0-9._-]+", "-", filename or f"avatar.{ext}")[-80:]
            target_name = stem or f"avatar.{ext}"
            use_unique = "true"

        boundary = "----NyrPlayBoundary" + uuid.uuid4().hex
        chunks: list[bytes] = []

        def add_field(key: str, value: str) -> None:
            chunks.append(
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n".encode()
            )

        add_field("publicKey", credential("IMAGEKIT_PUBLIC_KEY"))
        add_field("fileName", target_name)
        add_field("folder", PROFILE_FOLDER)
        add_field("useUniqueFileName", use_unique)
        add_field("overwriteFile", "true")
        chunks.append(
            (
                f"--{boundary}\r\n"
                f"Content-Disposition: form-data; name=\"file\"; filename=\"{target_name}\"\r\n"
                f"Content-Type: {mime_type}\r\n\r\n"
            ).encode()
        )
        chunks.append(raw)
        chunks.append(f"\r\n--{boundary}--\r\n".encode())
        body = b"".join(chunks)

        token = base64.b64encode(f"{credential('IMAGEKIT_PRIVATE_KEY')}:".encode()).decode()
        request = urllib.request.Request(
            UPLOAD_URL,
            data=body,
            headers={
                "Authorization": f"Basic {token}",
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                result = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "ignore")[:300]
            raise ImageKitError(f"ImageKit menolak upload (HTTP {error.code}): {detail}") from error
        except Exception as error:
            raise ImageKitError("Gagal menghubungi ImageKit.") from error

        url = str(result.get("url") or "")
        if not url:
            raise ImageKitError("ImageKit tidak mengembalikan URL gambar.")
        new_file_id = str(result.get("fileId") or "")
        old_clean = (old_file_id or "").strip()
        if old_clean and old_clean != new_file_id:
            # Remove previous image file only after the replacement succeeds.
            self.delete_file(old_clean)
        sep = "&" if "?" in url else "?"
        versioned_url = f"{url}{sep}v={int(time.time())}"
        return {
            "url": versioned_url,
            "fileId": new_file_id,
            "width": result.get("width"),
            "height": result.get("height"),
        }
