"""SQLite user profile synchronization and restoration for Firebase identities."""

from __future__ import annotations

import sqlite3
import time
import urllib.parse
from typing import Any, Callable

from .auth_service import VALID_OTP_PURPOSES, OtpProofStore, _verify_password
from .db import Database
from .firebase_token import FirebaseTokenVerifier

MAX_DISPLAY_NAME_LEN = 120
MAX_AVATAR_URL_LEN = 2048


class ProfileError(Exception):
    """Domain error returned for invalid or unauthorized profile requests."""

    def __init__(
        self,
        message: str,
        status: int = 400,
        code: str = "profile_error",
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.extra = extra or {}


def _profile_dto(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "firebaseUid": row["firebase_uid"],
        "email": row["email"],
        "displayName": row["display_name"],
        "avatarUrl": row["avatar_url"],
        "emailVerified": bool(row["email_verified"]),
        "legacyAccountId": row["legacy_account_id"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "lastSeenAt": row["last_seen_at"],
    }


def _validate_display_name(raw: Any) -> str:
    if not isinstance(raw, str):
        raise ProfileError("displayName must be a string.", 400, "invalid_display_name")
    cleaned = raw.strip()
    if len(cleaned) > MAX_DISPLAY_NAME_LEN or any(ord(ch) < 32 for ch in cleaned):
        raise ProfileError("displayName is invalid or too long.", 400, "invalid_display_name")
    return cleaned


def _validate_avatar_url(raw: Any) -> str | None:
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise ProfileError("avatarUrl must be a string or null.", 400, "invalid_avatar_url")
    cleaned = raw.strip()
    if not cleaned:
        return None
    if len(cleaned) > MAX_AVATAR_URL_LEN or any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise ProfileError("avatarUrl is invalid or too long.", 400, "invalid_avatar_url")
    parsed = urllib.parse.urlsplit(cleaned)
    if parsed.scheme.lower() not in ("https", "http") or not parsed.netloc:
        raise ProfileError("avatarUrl must be a valid http(s) URL.", 400, "invalid_avatar_url")
    return cleaned


class ProfileService:
    """Manages Firebase-linked user_profiles rows in SQLite."""

    def __init__(
        self,
        db: Database,
        *,
        token_verifier: FirebaseTokenVerifier,
        proof_store: OtpProofStore,
        wall_clock: Callable[[], float] | None = None,
    ) -> None:
        self.db = db
        self.token_verifier = token_verifier
        self.proof_store = proof_store
        self._wall_clock = wall_clock or time.time

    def sync_profile(self, raw_bearer_token: str, body: dict[str, Any]) -> dict[str, Any]:
        """Verify Firebase ID token + OTP proof and atomically upsert user_profiles."""
        user = self.token_verifier.verify(raw_bearer_token)
        if not user.email:
            raise ProfileError(
                "Firebase ID token must contain an email address.",
                400,
                "missing_email",
            )

        otp_proof = body.get("otpProof")
        if not isinstance(otp_proof, str) or not otp_proof.strip():
            raise ProfileError("Missing OTP verification proof.", 400, "missing_proof")

        purpose = body.get("purpose")
        if not isinstance(purpose, str) or purpose not in VALID_OTP_PURPOSES:
            raise ProfileError("Purpose must be 'register' or 'login'.", 400, "invalid_purpose")

        if "firebaseUid" in body and body.get("firebaseUid") is not None:
            raw_uid = body.get("firebaseUid")
            if not isinstance(raw_uid, str) or raw_uid.strip() != user.uid:
                raise ProfileError(
                    "Authenticated Firebase UID does not match request.",
                    403,
                    "uid_mismatch",
                )

        if "email" in body and body.get("email") is not None:
            raw_email = body.get("email")
            if not isinstance(raw_email, str) or raw_email.strip().lower() != user.email:
                raise ProfileError(
                    "Authenticated email does not match request.",
                    403,
                    "email_mismatch",
                )

        has_display_name = "displayName" in body and body.get("displayName") is not None
        validated_display_name = (
            _validate_display_name(body.get("displayName")) if has_display_name else ""
        )

        has_avatar_url = "avatarUrl" in body
        validated_avatar_url = (
            _validate_avatar_url(body.get("avatarUrl")) if has_avatar_url else None
        )

        digest = self.proof_store.reserve(
            otp_proof,
            email=user.email,
            purpose=purpose,
            firebase_uid=user.uid,
        )
        try:
            with self.db._write_lock, self.db._connect() as conn:
                conn.execute("BEGIN IMMEDIATE")
                try:
                    existing = conn.execute(
                        "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                        "legacy_account_id, created_at, updated_at, last_seen_at "
                        "FROM user_profiles WHERE firebase_uid=?",
                        (user.uid,),
                    ).fetchone()
                    now = int(self._wall_clock())
                    final_display_name = (
                        validated_display_name
                        if has_display_name
                        else (existing["display_name"] if existing is not None else "")
                    )
                    final_avatar_url = (
                        validated_avatar_url
                        if has_avatar_url
                        else (existing["avatar_url"] if existing is not None else None)
                    )
                    self._upsert_profile_row(
                        conn,
                        firebase_uid=user.uid,
                        email=user.email,
                        display_name=final_display_name,
                        avatar_url=final_avatar_url,
                        email_verified=1 if user.email_verified else 0,
                        now=now,
                    )
                    saved = conn.execute(
                        "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                        "legacy_account_id, created_at, updated_at, last_seen_at "
                        "FROM user_profiles WHERE firebase_uid=?",
                        (user.uid,),
                    ).fetchone()
                    has_unlinked_legacy = self._has_unlinked_legacy_account(
                        conn,
                        email=user.email,
                        legacy_account_id=saved["legacy_account_id"],
                    )
                    conn.commit()
                except Exception:
                    if conn.in_transaction:
                        conn.rollback()
                    raise
        except Exception:
            self.proof_store.release(digest)
            raise

        self.proof_store.commit(digest)
        return {
            "ok": True,
            "created": existing is None,
            "hasUnlinkedLegacyAccount": has_unlinked_legacy,
            "profile": _profile_dto(saved),
        }

    def update_profile_metadata(self, raw_bearer_token: str, body: dict[str, Any]) -> dict[str, Any]:
        """Update cached displayName and/or avatarUrl on the local SQLite profile."""
        user = self.token_verifier.verify(raw_bearer_token)
        if not user.email:
            raise ProfileError(
                "Firebase ID token must contain an email address.",
                400,
                "missing_email",
            )
        has_display_name = "displayName" in body and body.get("displayName") is not None
        validated_display_name = (
            _validate_display_name(body.get("displayName")) if has_display_name else ""
        )
        has_avatar_url = "avatarUrl" in body
        validated_avatar_url = (
            _validate_avatar_url(body.get("avatarUrl")) if has_avatar_url else None
        )
        now = int(self._wall_clock())
        with self.db._write_lock, self.db._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                existing = conn.execute(
                    "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                    "legacy_account_id, created_at, updated_at, last_seen_at "
                    "FROM user_profiles WHERE firebase_uid=?",
                    (user.uid,),
                ).fetchone()
                final_display_name = (
                    validated_display_name
                    if has_display_name
                    else (existing["display_name"] if existing is not None else "")
                )
                final_avatar_url = (
                    validated_avatar_url
                    if has_avatar_url
                    else (existing["avatar_url"] if existing is not None else None)
                )
                self._upsert_profile_row(
                    conn,
                    firebase_uid=user.uid,
                    email=user.email,
                    display_name=final_display_name,
                    avatar_url=final_avatar_url,
                    email_verified=1 if user.email_verified else 0,
                    now=now,
                )
                saved = conn.execute(
                    "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                    "legacy_account_id, created_at, updated_at, last_seen_at "
                    "FROM user_profiles WHERE firebase_uid=?",
                    (user.uid,),
                ).fetchone()
                conn.commit()
            except Exception:
                if conn.in_transaction:
                    conn.rollback()
                raise
        return {
            "ok": True,
            "profile": _profile_dto(saved),
        }

    @staticmethod
    def _has_unlinked_legacy_account(
        conn: sqlite3.Connection,
        *,
        email: str | None,
        legacy_account_id: str | None,
    ) -> bool:
        if legacy_account_id is not None or not email:
            return False
        acct = conn.execute(
            "SELECT id FROM accounts WHERE email=?",
            (email,),
        ).fetchone()
        if acct is None:
            return False
        claimed = conn.execute(
            "SELECT 1 FROM user_profiles WHERE legacy_account_id=?",
            (acct["id"],),
        ).fetchone()
        return claimed is None

    def _upsert_profile_row(
        self,
        conn: sqlite3.Connection,
        *,
        firebase_uid: str,
        email: str,
        display_name: str,
        avatar_url: str | None,
        email_verified: int,
        now: int,
    ) -> None:
        conn.execute(
            "INSERT INTO user_profiles("
            "  firebase_uid, email, display_name, avatar_url, "
            "  email_verified, created_at, updated_at, last_seen_at"
            ") VALUES(?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(firebase_uid) DO UPDATE SET "
            "  email = excluded.email, "
            "  display_name = excluded.display_name, "
            "  avatar_url = excluded.avatar_url, "
            "  email_verified = excluded.email_verified, "
            "  updated_at = excluded.updated_at, "
            "  last_seen_at = excluded.last_seen_at",
            (
                firebase_uid,
                email,
                display_name,
                avatar_url,
                email_verified,
                now,
                now,
                now,
            ),
        )

    def get_current_profile(
        self,
        raw_bearer_token: str,
        *,
        expected_uid: str | None = None,
    ) -> dict[str, Any]:
        """Restore the local SQLite profile for a verified Firebase ID token."""
        user = self.token_verifier.verify(raw_bearer_token)
        if expected_uid is not None and expected_uid.strip() and expected_uid.strip() != user.uid:
            raise ProfileError(
                "Authenticated Firebase UID does not match requested UID.",
                403,
                "uid_mismatch",
            )
        with self.db._connect() as conn:
            row = conn.execute(
                "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                "legacy_account_id, created_at, updated_at, last_seen_at "
                "FROM user_profiles WHERE firebase_uid=?",
                (user.uid,),
            ).fetchone()
            if row is None:
                raise ProfileError(
                    "User profile not found.",
                    404,
                    "profile_not_found",
                    extra={"authenticated": True, "profileExists": False},
                )
            has_unlinked_legacy = self._has_unlinked_legacy_account(
                conn,
                email=user.email,
                legacy_account_id=row["legacy_account_id"],
            )
        return {
            "ok": True,
            "authenticated": True,
            "profileExists": True,
            "hasUnlinkedLegacyAccount": has_unlinked_legacy,
            "profile": _profile_dto(row),
        }

    def link_legacy_account(self, raw_bearer_token: str, body: dict[str, Any]) -> dict[str, Any]:
        """Explicitly associate an authenticated Firebase profile with a verified legacy local account.

        Requires matching Firebase token email AND verified PBKDF2 password ownership of
        the legacy `accounts` row. Never deletes or alters legacy `accounts` or `sessions`.
        """
        user = self.token_verifier.verify(raw_bearer_token)
        if not user.email:
            raise ProfileError(
                "Firebase ID token must contain an email address.",
                400,
                "missing_email",
            )

        legacy_password = body.get("legacyPassword")
        if not isinstance(legacy_password, str) or not legacy_password:
            raise ProfileError(
                "Enter your legacy local account password to link it.",
                400,
                "missing_legacy_password",
            )

        with self.db._write_lock, self.db._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                profile_row = conn.execute(
                    "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                    "legacy_account_id, created_at, updated_at, last_seen_at "
                    "FROM user_profiles WHERE firebase_uid=?",
                    (user.uid,),
                ).fetchone()
                if profile_row is None:
                    raise ProfileError("User profile not found.", 404, "profile_not_found")

                acct_row = conn.execute(
                    "SELECT id, email, password_hash FROM accounts WHERE email=?",
                    (user.email,),
                ).fetchone()
                if acct_row is None:
                    raise ProfileError(
                        "No legacy local account found for this email.",
                        404,
                        "legacy_account_not_found",
                    )

                if profile_row["legacy_account_id"] == acct_row["id"]:
                    conn.commit()
                    return {
                        "ok": True,
                        "alreadyLinked": True,
                        "profile": _profile_dto(profile_row),
                    }

                if profile_row["legacy_account_id"] is not None:
                    raise ProfileError(
                        "Profile is already linked to a legacy account.",
                        409,
                        "profile_already_linked",
                    )

                if not _verify_password(legacy_password, acct_row["password_hash"]):
                    raise ProfileError(
                        "Legacy account password is incorrect.",
                        401,
                        "invalid_legacy_password",
                    )

                claimed = conn.execute(
                    "SELECT firebase_uid FROM user_profiles WHERE legacy_account_id=?",
                    (acct_row["id"],),
                ).fetchone()
                if claimed is not None:
                    raise ProfileError(
                        "Legacy account is already linked to another Firebase user.",
                        409,
                        "legacy_account_already_linked",
                    )

                now = int(self._wall_clock())
                conn.execute(
                    "UPDATE user_profiles SET legacy_account_id=?, updated_at=? WHERE firebase_uid=?",
                    (acct_row["id"], now, user.uid),
                )
                saved = conn.execute(
                    "SELECT firebase_uid, email, display_name, avatar_url, email_verified, "
                    "legacy_account_id, created_at, updated_at, last_seen_at "
                    "FROM user_profiles WHERE firebase_uid=?",
                    (user.uid,),
                ).fetchone()
                conn.commit()
            except Exception:
                if conn.in_transaction:
                    conn.rollback()
                raise

        return {
            "ok": True,
            "alreadyLinked": False,
            "profile": _profile_dto(saved),
        }
