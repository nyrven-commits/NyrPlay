"""Firebase ID token verification for the NyrPlay loopback bridge.

Verifies Firebase RS256 ID tokens against Google's official JWKS endpoint using
``PyJWT`` and ``cryptography`` (no custom cryptographic algorithms). Tokens are
never logged or persisted.
"""

from __future__ import annotations

import os
import re
import sys
import time
import urllib.error
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

import jwt
from jwt import PyJWKClient
from jwt.exceptions import (
    DecodeError,
    ExpiredSignatureError,
    InvalidTokenError,
    PyJWKClientConnectionError,
    PyJWKClientError,
    PyJWKError,
)

from . import config

FIREBASE_JWKS_URL = (
    "https://www.googleapis.com/service_accounts/v1/jwk/"
    "securetoken@system.gserviceaccount.com"
)
JWKS_TIMEOUT_SECONDS = 10.0
JWKS_CACHE_TTL_SECONDS = 3600
JWKS_COOLDOWN_SECONDS = 30.0
CLOCK_SKEW_LEEWAY_SECONDS = 60
MAX_TOKEN_AGE_SECONDS = 3600
PROJECT_ID_ENV_NAMES = ("FIREBASE_PROJECT_ID", "VITE_FIREBASE_PROJECT_ID")
_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{1,62}$")
_BEARER_RE = re.compile(r"^Bearer\s+(.+)$", re.IGNORECASE)


@dataclass(frozen=True)
class FirebaseUser:
    """Verified Firebase user identity extracted from a valid RS256 ID token."""

    uid: str
    email: str | None
    email_verified: bool


class FirebaseTokenError(Exception):
    """Sanitized Firebase token verification failure (never contains raw tokens)."""

    def __init__(
        self,
        message: str,
        status: int = 401,
        kind: str = "invalid_token",
    ) -> None:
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


def _dotenv_project_id(candidates: Sequence[Path] | None = None) -> str:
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
            if key not in PROJECT_ID_ENV_NAMES:
                continue
            cleaned = value.strip().strip('"').strip("'").strip()
            if cleaned:
                found[key] = cleaned
        for name in PROJECT_ID_ENV_NAMES:
            if found.get(name):
                return found[name]
    return ""


def configured_firebase_project_id(env_files: Sequence[Path] | None = None) -> str:
    for name in PROJECT_ID_ENV_NAMES:
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    from_dotenv = _dotenv_project_id(env_files)
    if from_dotenv:
        return from_dotenv
    if env_files is None:
        bundled = config.bundled_bridge_metadata().get("firebaseProjectId")
        if isinstance(bundled, str) and bundled.strip():
            return bundled.strip()
    return ""


def is_valid_project_id(value: str) -> bool:
    return _PROJECT_ID_RE.fullmatch((value or "").strip()) is not None


def extract_bearer_token(authorization_header: str | None) -> str:
    header = (authorization_header or "").strip()
    match = _BEARER_RE.match(header)
    token = match.group(1).strip() if match else ""
    if not token:
        raise FirebaseTokenError(
            "Missing Firebase ID token.",
            status=401,
            kind="missing_token",
        )
    return token


class FirebaseTokenVerifier:
    """Verifies Firebase Auth RS256 ID tokens against Google's JWKS endpoint."""

    def __init__(
        self,
        project_id: str | None = None,
        jwks_url: str = FIREBASE_JWKS_URL,
        timeout: float = JWKS_TIMEOUT_SECONDS,
        cache_ttl: float = JWKS_CACHE_TTL_SECONDS,
        cooldown_duration: float = JWKS_COOLDOWN_SECONDS,
        jwk_client: Any | None = None,
    ) -> None:
        self._explicit_project_id = project_id
        self.jwks_url = (jwks_url or "").strip()
        if not self.jwks_url.startswith("https://"):
            raise ValueError("Firebase JWKS URL must use HTTPS.")
        self.timeout = timeout
        self._jwk_client = jwk_client or PyJWKClient(
            self.jwks_url,
            cache_jwk_set=True,
            lifespan=cache_ttl,
            cache_keys=True,
            timeout=timeout,
            cooldown_duration=cooldown_duration,
        )

    @property
    def project_id(self) -> str:
        raw = (
            self._explicit_project_id
            if self._explicit_project_id is not None
            else configured_firebase_project_id()
        )
        return raw.strip()

    def verify(self, token: str | None) -> FirebaseUser:
        raw_token = token.strip() if isinstance(token, str) else ""
        if not raw_token:
            raise FirebaseTokenError(
                "Missing Firebase ID token.",
                status=401,
                kind="missing_token",
            )

        project_id = self.project_id
        if not is_valid_project_id(project_id):
            raise FirebaseTokenError(
                "Firebase project is not configured on the local bridge.",
                status=503,
                kind="not_configured",
            )

        try:
            header = jwt.get_unverified_header(raw_token)
        except InvalidTokenError as exc:
            raise FirebaseTokenError(
                "Invalid Firebase ID token.",
                status=401,
                kind="invalid_token",
            ) from exc

        alg = header.get("alg")
        kid = header.get("kid")
        if alg != "RS256" or not isinstance(kid, str) or not kid.strip():
            raise FirebaseTokenError(
                "Invalid Firebase ID token header.",
                status=401,
                kind="invalid_token",
            )

        try:
            signing_key = self._jwk_client.get_signing_key_from_jwt(raw_token)
        except PyJWKClientConnectionError as exc:
            raise FirebaseTokenError(
                "Could not reach Firebase key verification service.",
                status=503,
                kind="jwks_unavailable",
            ) from exc
        except (TimeoutError, urllib.error.URLError, OSError) as exc:
            raise FirebaseTokenError(
                "Could not reach Firebase key verification service.",
                status=503,
                kind="jwks_unavailable",
            ) from exc
        except (PyJWKClientError, PyJWKError, DecodeError, InvalidTokenError) as exc:
            raise FirebaseTokenError(
                "Invalid or unrecognized Firebase ID token signing key.",
                status=401,
                kind="invalid_token",
            ) from exc

        expected_issuer = f"https://securetoken.google.com/{project_id}"
        try:
            payload = jwt.decode(
                raw_token,
                signing_key.key,
                algorithms=["RS256"],
                audience=project_id,
                issuer=expected_issuer,
                leeway=CLOCK_SKEW_LEEWAY_SECONDS,
                options={
                    "require": ["iss", "aud", "sub", "exp", "iat"],
                    "verify_signature": True,
                    "verify_exp": True,
                    "verify_iat": True,
                    "verify_iss": True,
                    "verify_aud": True,
                },
            )
        except ExpiredSignatureError as exc:
            raise FirebaseTokenError(
                "Firebase ID token has expired.",
                status=401,
                kind="expired_token",
            ) from exc
        except InvalidTokenError as exc:
            raise FirebaseTokenError(
                "Invalid Firebase ID token.",
                status=401,
                kind="invalid_token",
            ) from exc

        if not isinstance(payload, dict):
            raise FirebaseTokenError(
                "Invalid Firebase ID token payload.",
                status=401,
                kind="invalid_token",
            )

        sub = payload.get("sub")
        uid = sub.strip() if isinstance(sub, str) else ""
        if not uid or len(uid) > 128:
            raise FirebaseTokenError(
                "Firebase ID token has no valid subject.",
                status=401,
                kind="invalid_token",
            )

        iat = payload.get("iat")
        exp = payload.get("exp")
        if (
            isinstance(iat, bool)
            or isinstance(exp, bool)
            or not isinstance(iat, (int, float))
            or not isinstance(exp, (int, float))
        ):
            raise FirebaseTokenError(
                "Invalid Firebase ID token timestamps.",
                status=401,
                kind="invalid_token",
            )

        now = time.time()
        if iat > now + CLOCK_SKEW_LEEWAY_SECONDS:
            raise FirebaseTokenError(
                "Invalid Firebase ID token issued-at timestamp.",
                status=401,
                kind="invalid_token",
            )
        if now - iat > MAX_TOKEN_AGE_SECONDS + CLOCK_SKEW_LEEWAY_SECONDS:
            raise FirebaseTokenError(
                "Firebase ID token is too old.",
                status=401,
                kind="expired_token",
            )
        if exp <= now - CLOCK_SKEW_LEEWAY_SECONDS:
            raise FirebaseTokenError(
                "Firebase ID token has expired.",
                status=401,
                kind="expired_token",
            )

        raw_email = payload.get("email")
        email = (
            raw_email.strip().lower()
            if isinstance(raw_email, str) and raw_email.strip()
            else None
        )
        email_verified = payload.get("email_verified") is True

        return FirebaseUser(uid=uid, email=email, email_verified=email_verified)
