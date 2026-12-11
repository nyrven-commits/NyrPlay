"""Loopback HTTP bridge for NyrPlay.

Run directly (``python -m nyrplay_bridge.main``) or as the PyInstaller
sidecar bundled by Tauri. It serves JSON APIs, resolves audio streams and
proxies media with byte-range support.
"""

from __future__ import annotations

import hmac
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
from pathlib import Path
from typing import Any

from . import config, text
from .ai_recommender import SilentAIAdvisor
from .auth_service import AuthError, AuthService
from .db import Database
from .firebase_token import FirebaseTokenError, FirebaseTokenVerifier, extract_bearer_token
from .imagekit_service import ImageKitError, ImageKitService
from .intelligence import RecommendationEngine
from .karaoke_service import KaraokeService
from .otp_service import OtpError
from .profile_service import ProfileError, ProfileService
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


def validate_runtime_security(
    bridge_secret: str | None = None,
    *,
    require_secret: bool | None = None,
) -> None:
    """Fail closed when packaged builds start without a runtime bridge secret."""
    enforced = config.REQUIRE_BRIDGE_SECRET if require_secret is None else require_secret
    if enforced and not (bridge_secret or "").strip():
        log("FATAL NYRPLAY_BRIDGE_SECRET is required when running packaged bridge")
        raise RuntimeError("NYRPLAY_BRIDGE_SECRET is required in packaged mode.")


class Services:
    def __init__(self) -> None:
        self.bridge_secret: str = config.BRIDGE_SECRET
        self.require_bridge_secret: bool = config.REQUIRE_BRIDGE_SECRET
        validate_runtime_security(
            self.bridge_secret,
            require_secret=self.require_bridge_secret,
        )
        self.db = Database(config.DB_PATH)
        self.ai_advisor = SilentAIAdvisor()
        self.engine = RecommendationEngine(self.db, ai_advisor=self.ai_advisor)
        self.auth = AuthService(self.db, config.APP_VERSION)
        self.firebase_tokens = FirebaseTokenVerifier()
        self.profiles = ProfileService(
            self.db,
            token_verifier=self.firebase_tokens,
            proof_store=self.auth.proof_store,
        )
        self.legacy_auth_enabled: bool = config.LEGACY_AUTH_ENABLED
        self.music = YTMusicService(self.db, self.engine)
        self.karaoke = KaraokeService(self.music, config.DATA_DIR)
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
            "Content-Type, Authorization, X-NyrPlay-Token, X-NyrPlay-Bridge-Secret, X-NyrPlay-Uid, Range, If-Range",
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

    def _error(
        self,
        message: str,
        status: int = 400,
        *,
        code: str | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        payload: dict[str, Any] = {"error": message}
        if code is not None:
            payload["code"] = code
        if extra:
            payload.update(extra)
        self._json(payload, status)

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

    @staticmethod
    def _require_otp_code(body: dict[str, Any]) -> str:
        raw = body.get("otpCode")
        if not isinstance(raw, str):
            raise AuthError("Enter the 6-digit verification code.", 400)
        return AuthService._validate_otp_code(raw)

    def _token(self) -> str | None:
        header = self.headers.get("Authorization") or ""
        if header.lower().startswith("bearer "):
            return header[7:].strip()
        return self.headers.get("X-NyrPlay-Token")

    def _account_id(self) -> str:
        header = (self.headers.get("Authorization") or "").strip()
        if header.lower().startswith("bearer "):
            bearer = header[7:].strip()
            if bearer:
                try:
                    return self.services.firebase_tokens.verify(bearer).uid
                except FirebaseTokenError:
                    pass
        uid_hint = (self.headers.get("X-NyrPlay-Uid") or "").strip()
        if uid_hint:
            with self.services.db._connect() as conn:
                row = conn.execute(
                    "SELECT firebase_uid FROM user_profiles WHERE firebase_uid=?",
                    (uid_hint,),
                ).fetchone()
            if row and row["firebase_uid"]:
                return str(row["firebase_uid"])
        account = self.services.auth.authenticate(self._token())
        return account["id"] if account else "local"

    @staticmethod
    def _has_dot_segments(path: str) -> bool:
        decoded = urllib.parse.unquote(path)
        return ".." in decoded.split("/")

    def _bridge_secret_ok(self, path: str) -> bool:
        if self._has_dot_segments(path):
            return False
        required = bool(getattr(self.services, "require_bridge_secret", False))
        expected = getattr(self.services, "bridge_secret", "") or ""
        if path == "/api/health" or path.startswith("/api/stream/") or path.startswith("/api/karaoke/stream/"):
            return True
        if not expected:
            return not required
        provided = (self.headers.get("X-NyrPlay-Bridge-Secret") or "").strip()
        return bool(provided) and hmac.compare_digest(provided, expected)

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
        if self._has_dot_segments(path):
            self._error("Invalid request path.", 400, code="invalid_path")
            return
        if not self._bridge_secret_ok(path):
            self._error("Bridge authentication required.", 401, code="bridge_auth_required")
            return
        try:
            if path.startswith("/api/stream/"):
                if method in ("GET", "HEAD"):
                    self._stream(path.rsplit("/", 1)[-1], query)
                    return
                self._error("Method not allowed", 405)
                return
            if path.startswith("/api/karaoke/stream/"):
                if method in ("GET", "HEAD"):
                    self._karaoke_stream(path.rsplit("/", 1)[-1])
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
            self._error(str(exc), exc.status, code=exc.code)
        except FirebaseTokenError as exc:
            self._error(str(exc), exc.status, code=exc.kind)
        except ProfileError as exc:
            self._error(str(exc), exc.status, code=exc.code, extra=exc.extra)
        except OtpError as exc:
            self._error(str(exc), exc.status)
        except ValueError as exc:
            self._error(str(exc), 400)
        except urllib.error.HTTPError as exc:
            self._error(f"Upstream media error ({exc.code})", 502)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as exc:  # noqa: BLE001
            log(f"ERROR {type(exc).__name__}: {str(exc)[:220]}")
            self._error("Internal bridge error.", 500, code="internal_error")

    # --------------------------------------------------------------------- GET
    def _route_get(self, path: str, query: dict[str, list[str]]) -> None:
        s = self.services
        one = lambda key, default=None: (query.get(key) or [default])[0]  # noqa: E731

        if path == "/api/health":
            build_info = config.bridge_build_info()
            self._json(
                {
                    "ok": True,
                    "app": "NyrPlay",
                    "version": config.APP_VERSION,
                    "bridgeVersion": build_info["bridgeVersion"],
                    "buildId": build_info["buildId"],
                    "runtimeMode": build_info["runtimeMode"],
                    "schemaVersion": build_info["schemaVersion"],
                    "pid": os.getpid(),
                    "uptimeSec": round(time.time() - START_TIME, 1),
                    "stats": s.db.stats(),
                    "providers": s.music.health(),
                    "dataDir": str(config.DATA_DIR),
                    "bridgeAuthRequired": bool(
                        getattr(s, "bridge_secret", "") or getattr(s, "require_bridge_secret", False)
                    ),
                }
            )
            return

        if path == "/api/setup/status":
            status_payload = s.auth.status(self._token())
            with s.db._connect() as conn:
                has_fb = conn.execute("SELECT COUNT(*) FROM user_profiles").fetchone()[0] > 0
            status_payload["hasFirebaseProfile"] = has_fb
            status_payload["legacyAuthEnabled"] = bool(getattr(s, "legacy_auth_enabled", False))
            self._json(status_payload)
            return

        if path == "/api/profile/me":
            raw_token = extract_bearer_token(self.headers.get("Authorization"))
            expected_uid = one("firebaseUid")
            self._json(s.profiles.get_current_profile(raw_token, expected_uid=expected_uid))
            return

        if path == "/api/tracks":
            limit = max(1, min(2000, int(one("limit", "500") or 500)))
            order = one("order", "added") or "added"
            artist_id = one("artistId") or None
            ids_raw = (one("ids", "") or "").strip()
            played_only = (one("playedOnly", "0") or "0").lower() in ("1", "true", "yes")
            acct = self._account_id()
            if ids_raw:
                id_list = [part.strip() for part in ids_raw.split(",") if part.strip()]
                rows = s.db.list_tracks(ids=id_list, limit=max(limit, len(id_list)))
                total = len(rows)
            elif played_only:
                rows = s.db.list_played_tracks(
                    account_id=acct,
                    limit=limit,
                    order="recent" if order == "added" else order,
                    artist_id=artist_id,
                )
                total = s.db.count_played_tracks(acct)
            else:
                rows = s.db.list_tracks(limit=limit, order=order, artist_id=artist_id)
                total = s.db.count_tracks()
            offline_ids = s.db.list_offline_audio_ids()
            self._json(
                {
                    "tracks": [track_dto(row, offline_cached=row["id"] in offline_ids) for row in rows],
                    "total": total,
                    "stats": s.db.stats(),
                }
            )
            return

        if path == "/api/search/suggest":
            search_query = (one("q", "") or "").strip()
            category = one("category", "all") or "all"
            limit = max(1, min(10, int(one("limit", "5") or 5)))
            self._json(s.music.suggest(search_query, category=category, limit=limit))
            return

        if path == "/api/search":
            search_query = (one("q", "") or "").strip()
            limit = max(1, min(80, int(one("limit", "40") or 40)))
            expand = (one("expand", "0") or "0").lower() in ("1", "true", "yes")
            category = one("category", "all") or "all"
            self._json(
                s.music.search(
                    search_query,
                    limit=limit,
                    expand=expand,
                    category=category,
                    account_id=self._account_id(),
                )
            )
            return

        if path == "/api/discover":
            country = (one("country", "ID") or "ID").upper()
            self._json(s.music.discover(country=country, limit=30, account_id=self._account_id()))
            return

        if path == "/api/hits":
            country = (one("country", "ID") or "ID").upper()
            limit = max(1, min(40, int(one("limit", "18") or 18)))
            self._json(s.music.hits(country=country, limit=limit))
            return

        if path == "/api/recommendations":
            limit = max(1, min(60, int(one("limit", "12") or 12)))
            exclude = [value for value in (one("exclude", "") or "").split(",") if value]
            acct = self._account_id()
            ephemeral = s.music.ephemeral_catalog_tracks(80)
            ranked = s.engine.recommend(
                limit=limit,
                exclude_ids=exclude,
                account_id=acct,
                extra_docs=ephemeral,
            )
            rows = s.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=limit)
            by_id = {row["id"]: row for row in rows}
            for raw in ephemeral:
                if raw["id"] not in by_id:
                    by_id[raw["id"]] = raw
            offline_ids = s.db.list_offline_audio_ids()
            tracks = []
            for item in ranked:
                row = by_id.get(item["trackId"])
                if row:
                    dto = track_dto(row, offline_cached=row["id"] in offline_ids)
                    dto["score"] = item["score"]
                    dto["reasons"] = item["reasons"]
                    tracks.append(dto)
            self._json({"tracks": tracks, "count": len(tracks)})
            return

        if path == "/api/insights":
            self._json(s.engine.insights(account_id=self._account_id()))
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

        if path == "/api/karaoke/model":
            self._json(s.karaoke.get_model_status())
            return

        if path == "/api/karaoke/library":
            self._json(s.karaoke.list_processed_tracks())
            return

        if path.startswith("/api/karaoke/status/"):
            video_id = urllib.parse.unquote(path.split("/")[-1])
            self._json(s.karaoke.get_status(video_id))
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

        if path == "/api/setup/check":
            if not getattr(s, "legacy_auth_enabled", False):
                self._error(
                    "Legacy local authentication is disabled. Sign in with Firebase.",
                    410,
                    code="legacy_auth_disabled",
                )
                return
            self._json(
                s.auth.check_credentials(
                    str(body.get("email") or ""),
                    str(body.get("password") or ""),
                    str(body.get("purpose") or "login"),
                )
            )
            return

        if path == "/api/setup/register":
            if not getattr(s, "legacy_auth_enabled", False):
                self._error(
                    "Legacy local authentication is disabled. Sign in with Firebase.",
                    410,
                    code="legacy_auth_disabled",
                )
                return
            otp_code = self._require_otp_code(body)
            result = s.auth.register(
                str(body.get("name") or ""),
                str(body.get("email") or ""),
                str(body.get("password") or ""),
                otp_code,
            )
            result["status"] = s.auth.status(result["token"])
            self._json(result)
            return

        if path == "/api/setup/login":
            if not getattr(s, "legacy_auth_enabled", False):
                self._error(
                    "Legacy local authentication is disabled. Sign in with Firebase.",
                    410,
                    code="legacy_auth_disabled",
                )
                return
            otp_code = self._require_otp_code(body)
            result = s.auth.login(
                str(body.get("email") or ""),
                str(body.get("password") or ""),
                otp_code,
            )
            result["status"] = s.auth.status(result["token"])
            self._json(result)
            return

        if path == "/api/setup/logout":
            s.auth.logout(self._token())
            self._json({"ok": True})
            return

        if path == "/api/setup/complete":
            if not getattr(s, "legacy_auth_enabled", False):
                self._error(
                    "Legacy local authentication is disabled. Sign in with Firebase.",
                    410,
                    code="legacy_auth_disabled",
                )
                return
            self._json({"ok": True, "status": s.auth.complete_setup(self._token())})
            return

        if path == "/api/auth/otp/verify-register":
            otp_code = self._require_otp_code(body)
            self._json(s.auth.verify_otp_for_proof(body.get("email"), "register", otp_code))
            return

        if path == "/api/auth/otp/verify-login":
            otp_code = self._require_otp_code(body)
            self._json(s.auth.verify_otp_for_proof(body.get("email"), "login", otp_code))
            return

        if path == "/api/profile/sync":
            raw_token = extract_bearer_token(self.headers.get("Authorization"))
            self._json(s.profiles.sync_profile(raw_token, body))
            return

        if path == "/api/profile/update":
            raw_token = extract_bearer_token(self.headers.get("Authorization"))
            self._json(s.profiles.update_profile_metadata(raw_token, body))
            return

        if path == "/api/profile/link-legacy":
            raw_token = extract_bearer_token(self.headers.get("Authorization"))
            self._json(s.profiles.link_legacy_account(raw_token, body))
            return

        if path == "/api/profile/avatar":
            raw_token = extract_bearer_token(self.headers.get("Authorization"))
            user = s.firebase_tokens.verify(raw_token)
            try:
                result = s.imagekit.upload_avatar(
                    str(body.get("image") or ""),
                    str(body.get("fileName") or "avatar.png"),
                    owner_uid=user.uid,
                    old_file_id=str(body.get("oldFileId") or ""),
                )
            except ImageKitError as error:
                self._error(str(error), 400)
                return
            avatar_url = str(result.get("url") or "").strip()
            if avatar_url:
                with s.db._write_lock, s.db._connect() as conn:
                    conn.execute(
                        "UPDATE user_profiles SET avatar_url=?, updated_at=? WHERE firebase_uid=?",
                        (avatar_url, int(time.time()), user.uid),
                    )
                    conn.commit()
            self._json(result)
            return

        if path == "/api/harvest":
            artist_id = str(body.get("artistId") or "")
            if not artist_id:
                raise ValueError("artistId is required")
            force = bool(body.get("force", False))
            self._json(s.music.start_harvest(artist_id, force=force))
            return

        if path == "/api/shuffle/seed":
            title = str(body.get("title") or "").strip()
            if not title:
                raise ValueError("title is required")
            seed = {
                "id": str(body.get("trackId") or "").strip(),
                "videoId": str(body.get("trackId") or "").strip(),
                "title": title,
                "artist": str(body.get("artist") or "").strip(),
                "category": str(body.get("category") or "").strip(),
            }
            max_add = max(1, min(12, int(body.get("maxAdd") or 8)))
            added = s.music.expand_related_for_seed(seed, max_add=max_add)
            self._json({"ok": True, "added": added, "count": len(added)})
            return

        if path == "/api/karaoke/model/download":
            self._json(s.karaoke.start_model_download())
            return

        if path == "/api/karaoke/cancel":
            raw_vid = str(body.get("videoId") or "")
            self._json(s.karaoke.cancel(raw_vid or None))
            return

        if path.startswith("/api/karaoke/prepare/"):
            video_id = urllib.parse.unquote(path.split("/")[-1])
            self._json(s.karaoke.prepare(video_id))
            return

        if path == "/api/import-playlist":
            url = str(body.get("url") or body.get("playlistId") or "").strip()
            if not url:
                raise ValueError("URL playlist Spotify atau YouTube Music wajib diisi.")
            self._json(s.music.import_playlist(url))
            return

        if path == "/api/tracks/played":
            raw_track = body.get("track") if isinstance(body.get("track"), dict) else body
            if not isinstance(raw_track, dict) or not (raw_track.get("id") or raw_track.get("videoId")):
                raise ValueError("track payload with id is required")
            account_id = self._account_id()
            dto = s.music.record_played_track(account_id, raw_track)
            # Cache audio for offline playback once a track has been played at least 3 times.
            track_id = str(dto.get("id") or "")
            if track_id and s.db.get_played_count(account_id, track_id) >= 3:
                s.music.ensure_offline_audio_async(track_id)
            self._json({"ok": True, "track": dto})
            return

        if path == "/api/taste/sync":
            taste = body.get("taste") if isinstance(body.get("taste"), dict) else body
            if not isinstance(taste, dict):
                raise ValueError("taste object is required")
            self._json(s.engine.sync_cloud_taste(self._account_id(), taste))
            return

        if path == "/api/feedback":
            track_id = str(body.get("trackId") or "")
            kind = str(body.get("kind") or "")
            if not track_id or not kind:
                raise ValueError("trackId and kind are required")
            acct = self._account_id()
            result = s.engine.record(
                track_id,
                kind,
                query=str(body.get("query") or ""),
                position_sec=float(body.get("positionSec") or 0),
                duration_sec=float(body.get("durationSec") or 0),
                weight=float(body.get("weight") or 1.0),
                account_id=acct,
            )
            result["insights"] = s.engine.insights(account_id=acct)
            self._json(result)
            return

        if path == "/api/update/dismiss":
            s.db.set_meta("update_dismissed_version", str(body.get("version") or ""))
            self._json({"ok": True})
            return

        self._error("Not found", 404)

    # ------------------------------------------------------------------ DELETE
    def _route_delete(self, path: str) -> None:
        if path == "/api/karaoke/model":
            self._json(self.services.karaoke.delete_model())
            return
        if path.startswith("/api/karaoke/stem/"):
            video_id = urllib.parse.unquote(path.split("/")[-1])
            self._json(self.services.karaoke.delete_stem(video_id))
            return
        if path.startswith("/api/tracks/"):
            track_id = path.split("/")[-1]
            self.services.db.delete_track(track_id)
            self.services.engine.invalidate()
            self._json({"ok": True, "trackId": track_id})
            return
        self._error("Not found", 404)

    # ------------------------------------------------------------------- media
    def _serve_local_audio(self, file_path: Path, mime: str) -> None:
        size = file_path.stat().st_size
        start = 0
        end = size - 1
        status = 200
        range_header = self.headers.get("Range") or ""
        if range_header.startswith("bytes="):
            spec = range_header[6:].split(",", 1)[0].strip()
            parts = spec.split("-", 1)
            try:
                if parts[0]:
                    start = max(0, int(parts[0]))
                    end = int(parts[1]) if len(parts) > 1 and parts[1] else size - 1
                elif len(parts) > 1 and parts[1]:
                    suffix = int(parts[1])
                    start = max(0, size - suffix)
                    end = size - 1
                end = min(end, size - 1)
                if start <= end:
                    status = 206
                else:
                    start = 0
                    end = size - 1
            except ValueError:
                start = 0
                end = size - 1

        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", mime or "audio/mp4")
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with open(file_path, "rb") as handle:
                handle.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = handle.read(min(MEDIA_CHUNK, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _karaoke_stream(self, video_id: str) -> None:
        s = self.services
        clean_id = urllib.parse.unquote(video_id)
        fp = s.karaoke.get_cached_stem_path(clean_id)
        if fp is None:
            self._error("Instrumental stem is not ready yet.", 404, code="karaoke_not_ready")
            return
        self._serve_local_audio(fp, "audio/webm")

    def _stream(self, video_id: str, query: dict[str, list[str]] | None = None) -> None:
        s = self.services
        video_id = urllib.parse.unquote(video_id)
        refresh_flag = False
        preferred_format = ""
        if query:
            refresh_flag = (query.get("refresh") or ["0"])[0].lower() in ("1", "true", "yes")
            raw_fmt = (query.get("format") or [""])[0].strip().lower()
            if raw_fmt in ("webm", "m4a"):
                preferred_format = raw_fmt

        if not refresh_flag:
            offline = s.music.get_offline_audio_file(video_id)
            if offline and offline.get("file_path"):
                fp = Path(str(offline["file_path"]))
                off_mime = str(offline.get("mime") or "audio/webm")
                if fp.is_file() and s.music._mime_matches_preferred(off_mime, preferred_format):
                    self._serve_local_audio(fp, off_mime)
                    return

        try:
            resolved = s.music.resolve_stream(
                video_id,
                force_refresh=refresh_flag,
                preferred_format=preferred_format,
            )
        except RuntimeError as exc:
            log(f"STREAM_ERROR {video_id}: {exc}")
            self._error("Stream audio sementara tidak tersedia.", 502, code="stream_unavailable")
            return

        upstream_url = resolved["url"]
        headers = dict(resolved.get("headers") or {})
        headers.setdefault(
            "User-Agent",
            self.headers.get("User-Agent")
            or "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        )
        headers.setdefault("Accept", "*/*")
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
            # Expired or blocked googlevideo URL: clear stream cache and re-resolve once.
            if exc.code in (403, 404, 410):
                try:
                    resolved = s.music.resolve_stream(
                        video_id,
                        force_refresh=True,
                        preferred_format=preferred_format,
                    )
                except RuntimeError as inner_exc:
                    log(f"STREAM_ERROR {video_id}: {inner_exc}")
                    self._error("Stream audio sementara tidak tersedia.", 502, code="stream_unavailable")
                    return
                retry_headers = dict(resolved.get("headers") or headers)
                if range_header:
                    retry_headers["Range"] = range_header
                if if_range:
                    retry_headers["If-Range"] = if_range
                request = urllib.request.Request(resolved["url"], headers=retry_headers)
                upstream = urllib.request.urlopen(request, timeout=30)
            else:
                raise

        # Only keep tracks the account has played at least 3 times available offline.
        if s.db.get_played_count(self._account_id(), video_id) >= 3:
            s.music.ensure_offline_audio_async(video_id, preferred_format=preferred_format)

        status = getattr(upstream, "status", 200)
        self.send_response(status)
        content_type = resolved.get("mime") or upstream.headers.get("Content-Type") or "audio/webm"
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
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            upstream.close()


def _is_pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            SYNCHRONIZE = 0x00100000
            WAIT_TIMEOUT = 0x00000102
            handle = kernel32.OpenProcess(SYNCHRONIZE, False, int(pid))
            if not handle:
                return False
            try:
                res = kernel32.WaitForSingleObject(handle, 0)
                return res == WAIT_TIMEOUT
            finally:
                kernel32.CloseHandle(handle)
        except Exception:
            return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except Exception:
        return False


def _start_parent_watchdog(parent_pid: int, server: BridgeServer, services: Services) -> None:
    if parent_pid <= 0:
        return

    def _watch() -> None:
        while _is_pid_alive(parent_pid):
            time.sleep(2.0)
        log(f"Parent process {parent_pid} exited; stopping bridge")
        try:
            services.karaoke.cancel_all()
        except Exception:
            pass
        try:
            server.shutdown()
        except Exception:
            pass
        os._exit(0)

    threading.Thread(target=_watch, daemon=True, name="parent-watchdog").start()


def main() -> None:
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    services = Services()
    server = BridgeServer((config.BRIDGE_HOST, config.BRIDGE_PORT), Handler)
    server.services = services  # type: ignore[attr-defined]

    def shutdown(_signum, _frame):
        log("Bridge shutting down")
        try:
            services.karaoke.cancel_all()
        except Exception:
            pass
        threading.Thread(target=server.shutdown, daemon=True).start()

    raw_parent = (os.environ.get("NYRPLAY_PARENT_PID") or "").strip()
    if raw_parent.isdigit():
        _start_parent_watchdog(int(raw_parent), server, services)

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, shutdown)
        except Exception:
            pass

    build_info = config.bridge_build_info()
    info = {
        "port": config.BRIDGE_PORT,
        "pid": os.getpid(),
        "version": config.APP_VERSION,
        "bridgeVersion": build_info["bridgeVersion"],
        "buildId": build_info["buildId"],
        "runtimeMode": build_info["runtimeMode"],
        "schemaVersion": build_info["schemaVersion"],
        "startedAt": int(time.time()),
        "dataDir": str(config.DATA_DIR),
    }
    try:
        (config.DATA_DIR / "bridge.json").write_text(json.dumps(info), encoding="utf-8")
    except Exception:
        pass

    log(f"NyrPlay bridge ready on http://{config.BRIDGE_HOST}:{config.BRIDGE_PORT}")
    log(f"Data directory: {config.DATA_DIR}")
    legacy_dir = config.legacy_appdata_dir()
    try:
        if (
            legacy_dir.resolve() != config.DATA_DIR.resolve()
            and (legacy_dir / "nyrplay.db").is_file()
        ):
            log(
                f"Notice: separate legacy database directory detected at {legacy_dir}; "
                "not modified or merged automatically."
            )
    except OSError:
        pass
    try:
        server.serve_forever(poll_interval=0.4)
    finally:
        server.server_close()
        log("Bridge stopped")


if __name__ == "__main__":
    main()
