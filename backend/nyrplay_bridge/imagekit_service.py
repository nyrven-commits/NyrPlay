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
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
UPLOAD_URL = "https://upload.imagekit.io/api/v1/files/upload"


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
    def upload_avatar(self, data_url: str, filename: str = "avatar.png") -> dict[str, Any]:
        if not configured():
            raise ImageKitError("ImageKit belum dikonfigurasi. Isi IMAGEKIT_PUBLIC_KEY dan IMAGEKIT_PRIVATE_KEY.")

        if "," not in data_url or not data_url.startswith("data:image/"):
            raise ImageKitError("Gambar tidak valid.")
        header, payload = data_url.split(",", 1)
        mime_type = header.split(";", 1)[0].replace("data:", "")
        try:
            raw = base64.b64decode(payload, validate=True)
        except Exception as error:
            raise ImageKitError("Data gambar tidak dapat dibaca.") from error
        if not raw:
            raise ImageKitError("Gambar kosong.")
        if len(raw) > MAX_UPLOAD_BYTES:
            raise ImageKitError("Ukuran gambar maksimal 5 MB.")

        name = re.sub(r"[^A-Za-z0-9._-]+", "-", filename or "avatar.png")[-80:]
        boundary = "----NyrPlayBoundary" + uuid.uuid4().hex
        chunks: list[bytes] = []

        def add_field(key: str, value: str) -> None:
            chunks.append(
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n".encode()
            )

        add_field("publicKey", credential("IMAGEKIT_PUBLIC_KEY"))
        add_field("fileName", f"nyrplay/avatars/{name}")
        add_field("useUniqueFileName", "true")
        chunks.append(
            (
                f"--{boundary}\r\n"
                f"Content-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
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
        return {
            "url": url,
            "fileId": str(result.get("fileId") or ""),
            "width": result.get("width"),
            "height": result.get("height"),
        }
