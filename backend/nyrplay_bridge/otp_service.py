"""Server-side OTP verification for the NyrPlay loopback bridge.

The bridge, not the renderer, is the authority that decides whether an OTP was
verified. Only a live ``{ok: true}`` response from the Google Apps Script
endpoint allows account registration or session creation.

No OTP secret lives here. ``OTP_SECRET`` stays in Apps Script Script
Properties; the desktop only knows the public web-app URL.
"""

from __future__ import annotations

import json
import os
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Sequence

from . import config

OTP_TIMEOUT_SECONDS = 12.0
MAX_RESPONSE_BYTES = 64 * 1024
OTP_URL_ENV_NAMES = ("NYRPLAY_OTP_URL", "VITE_NYRPLAY_OTP_URL")
_CODE_RE = re.compile(r"^\d{6}$")
_OTP_PATH_RE = re.compile(r"^/macros/s/[A-Za-z0-9_-]+/exec$")


class OtpError(Exception):
    """A verification failure that is safe to show to the local client."""

    def __init__(self, message: str, status: int = 400, kind: str = "verification_failed"):
        super().__init__(message)
        self.status = status
        self.kind = kind


def _default_env_candidates() -> list[Path]:
    candidates: list[Path] = []
    explicit = (os.environ.get("NYRPLAY_ENV_FILE") or "").strip()
    if explicit:
        candidates.append(Path(explicit))
    data_dir = (os.environ.get("NYRPLAY_DATA_DIR") or "").strip()
    if data_dir:
        base = Path(data_dir)
        candidates.extend([base / ".env.local", base / ".env"])
    if not getattr(sys, "frozen", False):
        repo_root = Path(__file__).resolve().parents[2]
        candidates.extend([repo_root / ".env.local", repo_root / ".env"])
    return candidates


def _dotenv_otp_url(candidates: Sequence[Path] | None = None) -> str:
    paths = _default_env_candidates() if candidates is None else list(candidates)
    for path in paths:
        if not path.is_file():
            continue
        found: dict[str, str] = {}
        try:
            content = path.read_text(encoding="utf-8-sig")
        except OSError:
            continue
        for raw_line in content.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].lstrip()
            if "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key not in OTP_URL_ENV_NAMES:
                continue
            cleaned = value.strip().strip('"').strip("'").strip()
            if cleaned:
                found[key] = cleaned
        for name in OTP_URL_ENV_NAMES:
            if found.get(name):
                return found[name]
    return ""


def configured_otp_url(env_files: Sequence[Path] | None = None) -> str:
    for name in OTP_URL_ENV_NAMES:
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    from_dotenv = _dotenv_otp_url(env_files)
    if from_dotenv:
        return from_dotenv
    if env_files is None:
        bundled = config.bundled_bridge_metadata().get("otpUrl")
        if isinstance(bundled, str) and bundled.strip():
            return bundled.strip()
    return ""


def is_otp_url(value: str) -> bool:
    parsed = urllib.parse.urlsplit((value or "").strip())
    try:
        port = parsed.port
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and (parsed.hostname or "").lower() == "script.google.com"
        and port in (None, 443)
        and not parsed.username
        and not parsed.password
        and not parsed.query
        and not parsed.fragment
        and _OTP_PATH_RE.fullmatch(parsed.path) is not None
    )


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Allow only the redirect chain Apps Script itself uses."""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        target = urllib.parse.urlsplit(resolved)
        host = (target.hostname or "").lower()
        try:
            port = target.port
        except ValueError as exc:
            raise OtpError(
                "The verification service redirected to an untrusted host.",
                502,
                kind="upstream_error",
            ) from exc
        if (
            target.scheme != "https"
            or port not in (None, 443)
            or target.username
            or target.password
            or not (
                host == "script.google.com"
                or host == "script.googleusercontent.com"
                or host.endswith(".googleusercontent.com")
            )
        ):
            raise OtpError(
                "The verification service redirected to an untrusted host.",
                502,
                kind="upstream_error",
            )
        return super().redirect_request(req, fp, code, msg, headers, resolved)


def _sanitize_upstream_message(raw_message: Any) -> str:
    text = str(raw_message or "")
    cleaned = re.sub(r"[\r\n\x00-\x1f\x7f]+", " ", text).strip()
    return cleaned[:200]


class OtpService:
    """Minimal client for the existing Google Apps Script ``verify`` action."""

    def __init__(
        self,
        url: str | None = None,
        timeout: float = OTP_TIMEOUT_SECONDS,
        opener: Any | None = None,
    ):
        self._explicit_url = url
        self.timeout = timeout
        self._opener = opener or urllib.request.build_opener(_SafeRedirectHandler())

    @property
    def url(self) -> str:
        raw = self._explicit_url if self._explicit_url is not None else configured_otp_url()
        return raw.strip()

    def verify(self, email: str, purpose: str, code: str) -> bool:
        if purpose not in ("login", "register"):
            raise OtpError("Invalid verification purpose.", 500, kind="invalid_purpose")
        target_url = self.url
        if not is_otp_url(target_url):
            raise OtpError(
                "Email verification is not configured on the local bridge.",
                503,
                kind="not_configured",
            )

        value = (code or "").strip()
        if not _CODE_RE.fullmatch(value):
            raise OtpError("Enter the 6-digit verification code.", 400, kind="invalid_code")

        payload = json.dumps(
            {"action": "verify", "email": email, "purpose": purpose, "code": value}
        ).encode("utf-8")
        request = urllib.request.Request(
            target_url,
            data=payload,
            method="POST",
            headers={"Content-Type": "text/plain;charset=UTF-8"},
        )

        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                status = int(getattr(response, "status", 200) or 200)
                raw = response.read(MAX_RESPONSE_BYTES + 1)
        except OtpError:
            raise
        except urllib.error.HTTPError as exc:
            raise OtpError(
                f"Verification failed (HTTP {exc.code}).",
                502,
                kind="upstream_error",
            ) from exc
        except (TimeoutError, socket.timeout) as exc:
            raise OtpError(
                "The verification service timed out. Try again.",
                504,
                kind="upstream_timeout",
            ) from exc
        except urllib.error.URLError as exc:
            if isinstance(exc.reason, (TimeoutError, socket.timeout)):
                raise OtpError(
                    "The verification service timed out. Try again.",
                    504,
                    kind="upstream_timeout",
                ) from exc
            raise OtpError(
                "Could not reach the verification service. Try again.",
                503,
                kind="upstream_error",
            ) from exc
        except OSError as exc:
            raise OtpError(
                "Could not reach the verification service. Try again.",
                503,
                kind="upstream_error",
            ) from exc
        except Exception as exc:  # malformed transport, incomplete read
            raise OtpError(
                "The verification service returned an invalid response.",
                502,
                kind="upstream_error",
            ) from exc

        if status != 200:
            raise OtpError(
                f"Verification failed (HTTP {status}).",
                502,
                kind="upstream_error",
            )
        if len(raw) > MAX_RESPONSE_BYTES:
            raise OtpError(
                "The verification service returned an invalid response.",
                502,
                kind="upstream_error",
            )

        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise OtpError(
                "The verification service returned an invalid response.",
                502,
                kind="upstream_error",
            ) from exc
        if not isinstance(data, dict):
            raise OtpError(
                "The verification service returned an invalid response.",
                502,
                kind="upstream_error",
            )

        if data.get("ok") is not True:
            safe_message = _sanitize_upstream_message(data.get("message"))
            lowered = safe_message.lower()
            if lowered.startswith("otp service error:"):
                raise OtpError(
                    "The verification service encountered an error. Try again.",
                    502,
                    kind="upstream_error",
                )
            if "not configured" in lowered:
                raise OtpError(
                    "Email verification is not configured.",
                    503,
                    kind="not_configured",
                )
            if "busy" in lowered:
                raise OtpError(
                    "Verification service is busy. Try again.",
                    503,
                    kind="upstream_error",
                )
            raise OtpError(
                safe_message or "Verification failed.",
                400,
                kind="verification_failed",
            )
        return True
