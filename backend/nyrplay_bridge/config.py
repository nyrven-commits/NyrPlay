"""Runtime configuration for the NyrPlay local bridge.

The bridge is a loopback-only HTTP service. It owns the music database,
the recommendation model and all YouTube Music traffic, so the React/Tauri
shell never talks to YouTube directly.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

APP_NAME = "NyrPlay"
APP_VERSION = os.environ.get("NYRPLAY_VERSION", "0.1.0")
BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = int(os.environ.get("NYRPLAY_BRIDGE_PORT", "8797"))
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


def _platform_data_dir() -> Path:
    override = os.environ.get("NYRPLAY_DATA_DIR")
    if override:
        return Path(override).expanduser()
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / APP_NAME
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_NAME
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / APP_NAME


DATA_DIR = _platform_data_dir()
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "library.db"
UPDATE_MANIFEST_PATH = Path(
    os.environ.get("NYRPLAY_UPDATE_MANIFEST", str(DATA_DIR / "update-manifest.json"))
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
