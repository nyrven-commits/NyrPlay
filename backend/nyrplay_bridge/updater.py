"""Update manifest handling for the NyrPlay update screen."""

from __future__ import annotations

import json
import time
import urllib.request
from pathlib import Path
from typing import Any

from . import config


def _parse_version(value: str) -> tuple[int, ...]:
    parts: list[int] = []
    for chunk in (value or "0").split("."):
        digits = "".join(ch for ch in chunk if ch.isdigit())
        parts.append(int(digits or 0))
    return tuple(parts)


def compare_versions(left: str, right: str) -> int:
    a, b = _parse_version(left), _parse_version(right)
    length = max(len(a), len(b))
    a += (0,) * (length - len(a))
    b += (0,) * (length - len(b))
    return (a > b) - (a < b)


class UpdaterService:
    def __init__(self, app_version: str):
        self.app_version = app_version

    def _read_manifest(self) -> tuple[dict[str, Any] | None, str]:
        candidates: list[Path] = []
        if config.UPDATE_MANIFEST_PATH:
            candidates.append(config.UPDATE_MANIFEST_PATH)
        candidates.append(config.BUNDLED_UPDATE_MANIFEST)
        for path in candidates:
            try:
                if path.exists():
                    return json.loads(path.read_text(encoding="utf-8")), f"local:{path.name}"
            except Exception:
                continue
        remote = __import__("os").environ.get("NYRPLAY_UPDATE_MANIFEST_URL", "").strip()
        if remote:
            try:
                request = urllib.request.Request(remote, headers={"User-Agent": "NyrPlay-Updater"})
                with urllib.request.urlopen(request, timeout=8) as response:
                    return json.loads(response.read().decode("utf-8")), "remote"
            except Exception as exc:
                return None, f"error:{exc}"
        return None, "missing"

    def check(self, current: str | None = None) -> dict[str, Any]:
        current_version = current or self.app_version
        manifest, source = self._read_manifest()
        if not manifest:
            return {
                "current": current_version,
                "latest": current_version,
                "updateAvailable": False,
                "notes": [],
                "source": source,
                "checkedAt": int(time.time()),
            }
        latest = str(manifest.get("version") or current_version)
        platforms = manifest.get("platforms") or {}
        return {
            "current": current_version,
            "latest": latest,
            "updateAvailable": compare_versions(latest, current_version) > 0,
            "mandatory": bool(manifest.get("mandatory")),
            "notes": manifest.get("notes") or [],
            "publishedAt": manifest.get("publishedAt"),
            "platforms": platforms,
            "releaseUrl": manifest.get("releaseUrl") or "",
            "source": source,
            "checkedAt": int(time.time()),
        }
