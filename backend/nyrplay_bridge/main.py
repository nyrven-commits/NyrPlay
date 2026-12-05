"""Loopback HTTP bridge for NyrPlay.

Run directly (``python -m nyrplay_bridge.main``) or as the PyInstaller
sidecar bundled by Tauri. It serves JSON APIs, resolves audio streams and
proxies media with byte-range support.
"""

from __future__ import annotations

import json
import os
import re
import signal
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from . import config, text
from .auth_service import AuthError, AuthService
from .db import Database
from .imagekit_service import ImageKitError, ImageKitService
from .intelligence import RecommendationEngine
from .updater import UpdaterService
from .ytmusic_service import YTMusicService, track_dto

START_TIME = time.time()
MEDIA_CHUNK = 64 * 1024
ALLOWED_METHODS = "GET, POST, DELETE, OPTIONS"


def log(message: str) -> None:
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}"
    try:
        with open(config.LOG_PATH, "a", encoding="utf-8") as handle:
            handle.write(line + "\n")
    except Exception:
        pass
    if os.environ.get("NYRPLAY_QUIET") != "1":
        print(line, flush=True)


class Services:
    def __init__(self) -> None:
        self.db = Database(config.DB_PATH)
        self.engine = RecommendationEngine(self.db)
        self.auth = AuthService(self.db, config.APP_VERSION)
        self.music = YTMusicService(self.db, self.engine)
        self.updater = UpdaterService(config.APP_VERSION)
        self.imagekit = ImageKitService()


class BridgeServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address) -> None:  # noqa: ANN001
        error = sys.exc_info()[1]
        if isinstance(error, (ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    server_version = "NyrPlayBridge/" + config.APP_VERSION
    protocol_version = "HTTP/1.1"

    @property
    def services(self) -> Services:
        return self.server.services  # type: ignore[attr-defined]

    # ------------------------------------------------------------------ plumbing
    def log_message(self, fmt: str, *args: Any) -> None:
        log(f"{self.address_string()} {fmt % args}")

    def _origin_ok(self) -> bool:
        origin = self.headers.get("Origin")
        if not origin:
            return True
        return config.allowed_origin(origin) is not None

    def _cors(self) -> None:
        origin = self.headers.get("Origin")
        allowed = config.allowed_origin(origin)
        if allowed:
            self.send_header("Access-Control-Allow-Origin", allowed)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", ALLOWED_METHODS)
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization, X-NyrPlay-Token, Range, If-Range",
        )
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
        self.send_header("Access-Control-Max-Age", "86400")

    def _json(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _error(self, message: str, status: int = 400) -> None:
        self._json({"error": message}, status)

    def _body(self, max_bytes: int = 2_000_000) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > max_bytes:
            raise ValueError("Request body too large")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise ValueError("Invalid JSON body") from exc
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object")
        return data

    def _token(self) -> str | None:
        header = self.headers.get("Authorization") or ""
        if header.lower().startswith("bearer "):
            return header[7:].strip()
        return self.headers.get("X-NyrPlay-Token")

    def _account_id(self) -> str:
        account = self.services.auth.authenticate(self._token())
        return account["id"] if account else "local"

    def do_OPTIONS(self) -> None:  # noqa: N802
        if not self._origin_ok():
            self._error("Origin not allowed", 403)
            return
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self) -> None:  # noqa: N802
        self._dispatch("HEAD")

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch("POST")

    def do_DELETE(self) -> None:  # noqa: N802
        self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        if not self._origin_ok():
            self._error("Origin not allowed", 403)
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if path.startswith("/api/stream/"):
                if method in ("GET", "HEAD"):
                    self._stream(path.rsplit("/", 1)[-1])
                    return
                self._error("Method not allowed", 405)
                return
            if method == "GET":
                self._route_get(path, query)
            elif method == "POST":
                self._route_post(path)
            elif method == "DELETE":
                self._route_delete(path)
            else:
                self._error("Method not allowed", 405)
        except AuthError as exc:
            self._error(str(exc), exc.status)
        except ValueError as exc:
            self._error(str(exc), 400)
        except urllib.error.HTTPError as exc:
            self._error(f"Upstream media error ({exc.code})", 502)
        except BrokenPipeError:
            pass
        except ConnectionResetError:
            pass
        except Exception as exc:  # noqa: BLE001
            log("ERROR " + "".join(traceback.format_exception_only(type(exc), exc)).strip())
            log(traceback.format_exc())
            self._error(f"Bridge error: {exc}", 500)

    # --------------------------------------------------------------------- GET
    def _route_get(self, path: str, query: dict[str, list[str]]) -> None:
        s = self.services
        one = lambda key, default=None: (query.get(key) or [default])[0]  # noqa: E731

        if path == "/api/health":
            self._json(
                {
                    "ok": True,
                    "app": "NyrPlay",
                    "version": config.APP_VERSION,
                    "uptimeSec": round(time.time() - START_TIME, 1),
                    "stats": s.db.stats(),
                    "providers": s.music.health(),
                    "dataDir": str(config.DATA_DIR),
                }
            )
            return

        if path == "/api/setup/status":
            self._json(s.auth.status(self._token()))
            return

        if path == "/api/tracks":
            limit = max(1, min(2000, int(one("limit", "500") or 500)))
            order = one("order", "added") or "added"
            artist_id = one("artistId") or None
            rows = s.db.list_tracks(limit=limit, order=order, artist_id=artist_id)
            self._json(
                {
                    "tracks": [track_dto(row) for row in rows],
                    "total": s.db.count_tracks(),
                    "stats": s.db.stats(),
                }
            )
            return

        if path == "/api/search":
            search_query = (one("q", "") or "").strip()
            limit = max(1, min(80, int(one("limit", "40") or 40)))
            expand = (one("expand", "1") or "1") not in ("0", "false", "no")
            self._json(s.music.search(search_query, limit=limit, expand=expand))
            return

        if path == "/api/discover":
            country = (one("country", "ID") or "ID").upper()
            self._json(s.music.discover(country=country, limit=30))
            return

        if path == "/api/hits":
            country = (one("country", "ID") or "ID").upper()
            limit = max(1, min(40, int(one("limit", "18") or 18)))
            self._json(s.music.hits(country=country, limit=limit))
            return

        if path == "/api/recommendations":
            limit = max(1, min(60, int(one("limit", "12") or 12)))
            exclude = [value for value in (one("exclude", "") or "").split(",") if value]
            ranked = s.engine.recommend(limit=limit, exclude_ids=exclude)
            rows = s.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=limit)
            by_id = {row["id"]: row for row in rows}
            tracks = []
            for item in ranked:
                row = by_id.get(item["trackId"])
                if row:
                    dto = track_dto(row)
                    dto["score"] = item["score"]
                    dto["reasons"] = item["reasons"]
                    tracks.append(dto)
            self._json({"tracks": tracks, "count": len(tracks)})
            return

        if path == "/api/insights":
            self._json(s.engine.insights())
            return

        if path == "/api/artists":
            limit = max(1, min(500, int(one("limit", "100") or 100)))
            self._json({"artists": s.db.list_artists(limit=limit)})
            return

        if path.startswith("/api/artist/"):
            artist_id = path.split("/")[-1]
            ensure = (one("ensure", "1") or "1") not in ("0", "false", "no")
            payload = s.music.artist_payload(artist_id, ensure=ensure)
            if not payload:
                self._error("Artist not found", 404)
                return
            self._json(payload)
            return

        if path == "/api/albums":
            limit = max(1, min(1000, int(one("limit", "300") or 300)))
            self._json({"albums": s.db.list_albums(limit=limit)})
            return

        if path.startswith("/api/album/"):
            album_id = path.split("/")[-1]
            payload = s.music.album_payload(album_id)
            if not payload:
                self._error("Album not found", 404)
                return
            self._json(payload)
            return

        if path.startswith("/api/lyrics/"):
            video_id = path.split("/")[-1]
            self._json(s.music.lyrics(video_id))
            return

        if path.startswith("/api/jobs/"):
            job_id = path.split("/")[-1]
            job = s.music.harvest_job(job_id)
            if not job:
                self._error("Job not found", 404)
                return
            self._json(job)
            return

        if path.startswith("/api/stream-url/"):
            video_id = path.split("/")[-1]
            resolved = s.music.resolve_stream(video_id)
            self._json(resolved)
            return

        if path == "/api/update/check":
            current = one("current") or config.APP_VERSION
            self._json(s.updater.check(current))
            return

        self._error("Not found", 404)

    # -------------------------------------------------------------------- POST
    def _route_post(self, path: str) -> None:
        s = self.services
        body = self._body(8_000_000 if path == "/api/profile/avatar" else 2_000_000)

        if path == "/api/setup/register":
            result = s.auth.register(
                str(body.get("name") or ""),
                str(body.get("email") or ""),
                str(body.get("password") or ""),
            )
            result["status"] = s.auth.status(result["token"])
            self._json(result)
            return

        if path == "/api/setup/login":
            result = s.auth.login(
                str(body.get("email") or ""), str(body.get("password") or "")
            )
            result["status"] = s.auth.status(result["token"])
            self._json(result)
            return

        if path == "/api/setup/logout":
            s.auth.logout(self._token())
            self._json({"ok": True})
            return

        if path == "/api/setup/complete":
            self._json({"ok": True, "status": s.auth.complete_setup(self._token())})
            return

        if path == "/api/profile/avatar":
            try:
                result = s.imagekit.upload_avatar(
                    str(body.get("image") or ""),
                    str(body.get("fileName") or "avatar.png"),
                )
            except ImageKitError as error:
                self._error(str(error), 400)
                return
            self._json(result)
            return

        if path == "/api/harvest":
            artist_id = str(body.get("artistId") or "")
            if not artist_id:
                raise ValueError("artistId is required")
            force = bool(body.get("force", False))
            self._json(s.music.start_harvest(artist_id, force=force))
            return

        if path == "/api/import-playlist":
            url = str(body.get("url") or body.get("playlistId") or "")
            if not url:
                raise ValueError("A YouTube Music playlist URL or ID is required")
            self._json(s.music.import_playlist(url))
            return

        if path == "/api/feedback":
            track_id = str(body.get("trackId") or "")
            kind = str(body.get("kind") or "")
            if not track_id or not kind:
                raise ValueError("trackId and kind are required")
            result = s.engine.record(
                track_id,
                kind,
                query=str(body.get("query") or ""),
                position_sec=float(body.get("positionSec") or 0),
                duration_sec=float(body.get("durationSec") or 0),
                weight=float(body.get("weight") or 1.0),
                account_id=self._account_id(),
            )
            result["insights"] = s.engine.insights()
            self._json(result)
            return

        if path == "/api/update/dismiss":
            s.db.set_meta("update_dismissed_version", str(body.get("version") or ""))
            self._json({"ok": True})
            return

        self._error("Not found", 404)

    # ------------------------------------------------------------------ DELETE
    def _route_delete(self, path: str) -> None:
        if path.startswith("/api/tracks/"):
            track_id = path.split("/")[-1]
            self.services.db.delete_track(track_id)
            self.services.engine.invalidate()
            self._json({"ok": True, "trackId": track_id})
            return
        self._error("Not found", 404)

    # ------------------------------------------------------------------- media
    def _stream(self, video_id: str) -> None:
        s = self.services
        video_id = urllib.parse.unquote(video_id)
        resolved = s.music.resolve_stream(video_id)
        upstream_url = resolved["url"]
        headers = {
            "User-Agent": self.headers.get("User-Agent")
            or "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://music.youtube.com/",
            "Origin": "https://music.youtube.com",
            "Accept": "*/*",
        }
        range_header = self.headers.get("Range")
        if range_header:
            headers["Range"] = range_header
        if_range = self.headers.get("If-Range")
        if if_range:
            headers["If-Range"] = if_range

        request = urllib.request.Request(upstream_url, headers=headers)
        try:
            upstream = urllib.request.urlopen(request, timeout=30)
        except urllib.error.HTTPError as exc:
            # Expired googlevideo URL: drop cache and retry once.
            if exc.code in (403, 410):
                with s.db._write_lock, s.db._connect() as conn:
                    conn.execute("DELETE FROM stream_cache WHERE video_id=?", (video_id,))
                    conn.commit()
                resolved = s.music.resolve_stream(video_id)
                request = urllib.request.Request(resolved["url"], headers=headers)
                upstream = urllib.request.urlopen(request, timeout=30)
            else:
                raise

        status = getattr(upstream, "status", 200)
        self.send_response(status)
        content_type = upstream.headers.get("Content-Type") or resolved.get("mime") or "audio/mp4"
        self.send_header("Content-Type", content_type)
        for header in ("Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag"):
            value = upstream.headers.get(header)
            if value:
                self.send_header(header, value)
        if not upstream.headers.get("Accept-Ranges"):
            self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()

        if self.command == "HEAD":
            upstream.close()
            return
        try:
            while True:
                chunk = upstream.read(MEDIA_CHUNK)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            upstream.close()


def main() -> None:
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    services = Services()
    server = BridgeServer((config.BRIDGE_HOST, config.BRIDGE_PORT), Handler)
    server.services = services  # type: ignore[attr-defined]

    def shutdown(_signum, _frame):
        log("Bridge shutting down")
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, shutdown)
        except Exception:
            pass

    info = {
        "port": config.BRIDGE_PORT,
        "pid": os.getpid(),
        "version": config.APP_VERSION,
        "startedAt": int(time.time()),
        "dataDir": str(config.DATA_DIR),
    }
    try:
        (config.DATA_DIR / "bridge.json").write_text(json.dumps(info), encoding="utf-8")
    except Exception:
        pass

    log(f"NyrPlay bridge ready on http://{config.BRIDGE_HOST}:{config.BRIDGE_PORT}")
    log(f"Data directory: {config.DATA_DIR}")
    try:
        server.serve_forever(poll_interval=0.4)
    finally:
        server.server_close()
        log("Bridge stopped")


if __name__ == "__main__":
    main()
