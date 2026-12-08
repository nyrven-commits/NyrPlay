"""Runtime configuration for the NyrPlay local bridge.

The bridge is a loopback-only HTTP service. It owns the music database,
the recommendation model and all YouTube Music traffic, so the React/Tauri
shell never talks to YouTube directly.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from pathlib import Path

APP_NAME = "NyrPlay"
APP_IDENTIFIER = "com.nyrven.nyrplay"
LEGACY_APP_DIR_NAME = "NyrPlay"
APP_VERSION = os.environ.get("NYRPLAY_VERSION", "").strip() or "0.1.0"
BRIDGE_VERSION = "2.0.0"
BRIDGE_SCHEMA_VERSION = 2
_CORE_SOURCE_FILES = (
    "config.py",
    "db.py",
    "auth_service.py",
    "profile_service.py",
    "firebase_token.py",
    "otp_service.py",
    "main.py",
)
BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = int(os.environ.get("NYRPLAY_BRIDGE_PORT", "8797"))
BRIDGE_SECRET = os.environ.get("NYRPLAY_BRIDGE_SECRET", "").strip()


def is_frozen_packaged() -> bool:
    return bool(getattr(sys, "frozen", False))


def compute_source_build_hash(package_dir: Path | None = None) -> str:
    base = package_dir or Path(__file__).resolve().parent
    digest = hashlib.sha256()
    for name in _CORE_SOURCE_FILES:
        file_path = base / name
        digest.update(name.encode("utf-8"))
        digest.update(b"\0")
        if file_path.is_file():
            digest.update(file_path.read_bytes().replace(b"\r\n", b"\n"))
        digest.update(b"\0")
    return digest.hexdigest()[:16]


def bundled_bridge_metadata() -> dict[str, Any]:
    if not is_frozen_packaged():
        return {}
    bundle_meta_paths: list[Path] = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundle_meta_paths.append(Path(meipass) / "nyrplay_bridge" / "bridge-build.json")
        bundle_meta_paths.append(Path(meipass) / "bridge-build.json")
    bundle_meta_paths.append(Path(sys.executable).resolve().parent / "bridge-build.json")
    for candidate in bundle_meta_paths:
        if not candidate.is_file():
            continue
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
        except Exception:
            continue
        if isinstance(data, dict):
            return data
    return {}


def bridge_build_info() -> dict[str, str | int]:
    if is_frozen_packaged():
        data = bundled_bridge_metadata()
        build_id = str(data.get("buildId") or "").strip()
        if build_id:
            return {
                "bridgeVersion": str(data.get("bridgeVersion") or BRIDGE_VERSION),
                "buildId": build_id,
                "runtimeMode": "packaged",
                "schemaVersion": int(data.get("schemaVersion") or BRIDGE_SCHEMA_VERSION),
            }
        source_hash = compute_source_build_hash()
        return {
            "bridgeVersion": BRIDGE_VERSION,
            "buildId": f"pkg-{source_hash}",
            "runtimeMode": "packaged",
            "schemaVersion": BRIDGE_SCHEMA_VERSION,
        }
    source_hash = compute_source_build_hash()
    return {
        "bridgeVersion": BRIDGE_VERSION,
        "buildId": f"src-{source_hash}",
        "runtimeMode": "development",
        "schemaVersion": BRIDGE_SCHEMA_VERSION,
    }


BRIDGE_BUILD_INFO = bridge_build_info()


REQUIRE_BRIDGE_SECRET = is_frozen_packaged() or (
    os.environ.get("NYRPLAY_REQUIRE_BRIDGE_SECRET", "").strip().lower() in ("1", "true", "yes")
)
LEGACY_AUTH_ENABLED = os.environ.get("NYRPLAY_ENABLE_LEGACY_AUTH", "").strip().lower() in (
    "1",
    "true",
    "yes",
)
APP_ORIGINS = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "null",
}
MAX_HARVEST_ALBUMS = int(os.environ.get("NYRPLAY_MAX_HARVEST_ALBUMS", "120"))
HARVEST_CONCURRENCY = max(1, min(6, int(os.environ.get("NYRPLAY_HARVEST_CONCURRENCY", "4"))))
HARVEST_FRESH_HOURS = float(os.environ.get("NYRPLAY_HARVEST_FRESH_HOURS", "6"))
SEARCH_RESULT_LIMIT = int(os.environ.get("NYRPLAY_SEARCH_LIMIT", "40"))
STREAM_CACHE_HOURS = float(os.environ.get("NYRPLAY_STREAM_CACHE_HOURS", "3"))
AUDIO_CACHE_MAX_BYTES = int(os.environ.get("NYRPLAY_AUDIO_CACHE_MAX_MB", "1500")) * 1024 * 1024


def _platform_base_data_root() -> Path:
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming"))
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support"
    return Path(os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share"))


def _platform_data_dir() -> Path:
    override = os.environ.get("NYRPLAY_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser()
    return _platform_base_data_root() / APP_IDENTIFIER


def legacy_appdata_dir() -> Path:
    """Return the pre-Tauri legacy data directory without creating or modifying it."""
    return _platform_base_data_root() / LEGACY_APP_DIR_NAME


DATA_DIR = _platform_data_dir()
DATA_DIR.mkdir(parents=True, exist_ok=True)
AUDIO_CACHE_DIR = DATA_DIR / "audio_cache"
AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "nyrplay.db"
UPDATE_MANIFEST_PATH = Path(
    os.environ.get("NYRPLAY_UPDATE_MANIFEST", "").strip()
    or str(DATA_DIR / "update-manifest.json")
)
BUNDLED_UPDATE_MANIFEST = Path(__file__).resolve().parent.parent / "updates" / "manifest.json"
LOG_PATH = DATA_DIR / "bridge.log"


def allowed_origin(origin: str | None) -> str | None:
    """Return the CORS origin to echo back, or None when it is not trusted.

    Requests without an Origin header are native app / curl traffic and are
    accepted without CORS headers.
    """
    if not origin:
        return None
    if origin in APP_ORIGINS:
        return origin
    # Tauri on Windows may use a random localhost port during development.
    if origin.startswith("http://localhost:") or origin.startswith("http://127.0.0.1:"):
        return origin
    return None
