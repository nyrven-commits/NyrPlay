"""Local-first account setup for the NyrPlay desktop shell."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Callable, Iterator

from . import text
from .otp_service import OtpService

SESSION_DAYS = 30
PBKDF2_ROUNDS = 240_000
OTP_PROOF_TTL_SECONDS = 180
OTP_PROOF_MAX_ENTRIES = 1024
VALID_OTP_PURPOSES = ("register", "login")
_OTP_CODE_RE = re.compile(r"^\d{6}$")


class AuthError(Exception):
    def __init__(self, message: str, status: int = 400, code: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


def _normalize_and_validate_email(email: Any) -> str:
    if not isinstance(email, str):
        raise AuthError("Please enter a valid email address.", 400, code="invalid_email")
    cleaned = email.strip().lower()
    if (
        not cleaned
        or any(ch.isspace() or ord(ch) < 32 for ch in cleaned)
        or cleaned.count("@") != 1
    ):
        raise AuthError("Please enter a valid email address.", 400, code="invalid_email")
    local_part, domain = cleaned.split("@", 1)
    if (
        not local_part
        or not domain
        or "." not in domain
        or domain.startswith(".")
        or domain.endswith(".")
        or not text.normalize(cleaned).replace(" ", "")
    ):
        raise AuthError("Please enter a valid email address.", 400, code="invalid_email")
    return cleaned


@dataclass
class _OtpProofRecord:
    email: str
    purpose: str
    expires_at_mono: float
    expires_at_epoch: int
    bound_uid: str | None = None
    in_flight: bool = False


class OtpProofStore:
    """In-memory, single-use, HMAC-keyed OTP proof registry.

    Proofs exist only in process memory (a bridge restart invalidates all prior
    proofs), are keyed by a per-process HMAC-SHA256 digest rather than stored in
    plaintext, and bind to one email, purpose, and Firebase UID.
    """

    def __init__(
        self,
        ttl_seconds: int = OTP_PROOF_TTL_SECONDS,
        max_entries: int = OTP_PROOF_MAX_ENTRIES,
        clock: Callable[[], float] | None = None,
        wall_clock: Callable[[], float] | None = None,
    ) -> None:
        if not isinstance(ttl_seconds, int) or ttl_seconds < 1 or ttl_seconds > OTP_PROOF_TTL_SECONDS:
            raise ValueError(f"ttl_seconds must be between 1 and {OTP_PROOF_TTL_SECONDS}")
        if not isinstance(max_entries, int) or max_entries < 1:
            raise ValueError("max_entries must be at least 1")
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._clock = clock or time.monotonic
        self._wall_clock = wall_clock or time.time
        self._hmac_key = secrets.token_bytes(32)
        self._lock = threading.Lock()
        self._records: dict[str, _OtpProofRecord] = {}

    def _digest(self, raw_proof: str) -> str:
        return hmac.new(self._hmac_key, raw_proof.encode("utf-8"), hashlib.sha256).hexdigest()

    def _prune_expired_locked(self, now_mono: float) -> None:
        expired = [
            key
            for key, record in self._records.items()
            if not record.in_flight and now_mono > record.expires_at_mono
        ]
        for key in expired:
            self._records.pop(key, None)

    def issue(self, *, email: str, purpose: str) -> dict[str, Any]:
        if purpose not in VALID_OTP_PURPOSES:
            raise AuthError("Invalid verification purpose.", 400, code="invalid_purpose")
        normalized_email = _normalize_and_validate_email(email)
        raw_proof = secrets.token_urlsafe(32)
        digest = self._digest(raw_proof)
        with self._lock:
            now_mono = self._clock()
            now_epoch = int(self._wall_clock())
            self._prune_expired_locked(now_mono)
            if len(self._records) >= self._max_entries:
                evict_key = next(
                    (key for key, record in self._records.items() if not record.in_flight),
                    None,
                )
                if evict_key is None:
                    raise AuthError(
                        "Too many pending verifications. Try again shortly.",
                        503,
                        code="proof_store_full",
                    )
                self._records.pop(evict_key, None)
            expires_at_epoch = now_epoch + self._ttl_seconds
            self._records[digest] = _OtpProofRecord(
                email=normalized_email,
                purpose=purpose,
                expires_at_mono=now_mono + self._ttl_seconds,
                expires_at_epoch=expires_at_epoch,
            )
        return {
            "otpProof": raw_proof,
            "email": normalized_email,
            "purpose": purpose,
            "expiresInSec": self._ttl_seconds,
            "expiresAt": expires_at_epoch,
        }

    def reserve(
        self,
        raw_proof: Any,
        *,
        email: str,
        purpose: str,
        firebase_uid: str,
    ) -> str:
        if not isinstance(raw_proof, str) or not raw_proof.strip():
            raise AuthError("Missing or invalid verification proof.", 401, code="invalid_proof")
        if purpose not in VALID_OTP_PURPOSES:
            raise AuthError("Invalid verification purpose.", 400, code="invalid_purpose")
        normalized_email = _normalize_and_validate_email(email)
        uid = firebase_uid.strip() if isinstance(firebase_uid, str) else ""
        if not uid:
            raise AuthError("Missing Firebase user identifier.", 401, code="invalid_uid")

        digest = self._digest(raw_proof.strip())
        with self._lock:
            now_mono = self._clock()
            record = self._records.get(digest)
            if record is None:
                self._prune_expired_locked(now_mono)
                raise AuthError(
                    "Invalid or already used verification proof.",
                    401,
                    code="invalid_proof",
                )
            if now_mono > record.expires_at_mono:
                if not record.in_flight:
                    self._records.pop(digest, None)
                raise AuthError(
                    "Verification proof has expired. Request a new code.",
                    401,
                    code="expired_proof",
                )
            if record.email != normalized_email:
                raise AuthError(
                    "Verification proof does not match the authenticated email.",
                    403,
                    code="proof_email_mismatch",
                )
            if record.purpose != purpose:
                raise AuthError(
                    "Verification proof purpose does not match.",
                    403,
                    code="proof_purpose_mismatch",
                )
            if record.bound_uid is not None and record.bound_uid != uid:
                raise AuthError(
                    "Verification proof is bound to a different user.",
                    403,
                    code="proof_uid_mismatch",
                )
            if record.in_flight:
                raise AuthError(
                    "Verification proof is already being processed.",
                    409,
                    code="proof_in_use",
                )
            record.bound_uid = uid
            record.in_flight = True
            return digest

    def commit(self, digest: str) -> None:
        with self._lock:
            self._records.pop(digest, None)

    def release(self, digest: str) -> None:
        with self._lock:
            record = self._records.get(digest)
            if record is not None:
                record.in_flight = False
                if self._clock() > record.expires_at_mono:
                    self._records.pop(digest, None)


def _hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${salt.hex()}${digest.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, rounds, salt_hex, digest_hex = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(rounds)
        )
        return hmac.compare_digest(digest.hex(), digest_hex)
    except Exception:
        return False


class AuthService:
    def __init__(
        self,
        db,
        app_version: str,
        otp_verifier: Any | None = None,
        proof_store: OtpProofStore | None = None,
    ):
        self.db = db
        self.app_version = app_version
        self.otp = otp_verifier if otp_verifier is not None else OtpService()
        self.proof_store = proof_store if proof_store is not None else OtpProofStore()
        self._locks_guard = threading.Lock()
        self._email_locks: dict[str, list[Any]] = {}

    def verify_otp_for_proof(self, email: Any, purpose: str, otp_code: Any) -> dict[str, Any]:
        """Verify OTP with Google Apps Script and issue a single-use in-memory proof."""
        if purpose not in VALID_OTP_PURPOSES:
            raise AuthError("Invalid verification purpose.", 500, code="invalid_purpose")
        normalized_email = _normalize_and_validate_email(email)
        if not isinstance(otp_code, str):
            raise AuthError("Enter the 6-digit verification code.", 400, code="invalid_code")
        code = self._validate_otp_code(otp_code)

        with self._email_lock(normalized_email):
            verified = self.otp.verify(normalized_email, purpose, code)
            if verified is not True:
                raise AuthError("Verification failed.", 400, code="verification_failed")
            issued = self.proof_store.issue(email=normalized_email, purpose=purpose)
        return {"ok": True, **issued}

    @contextmanager
    def _email_lock(self, email: str) -> Iterator[None]:
        """Serialize OTP verification and session creation for one email."""
        with self._locks_guard:
            entry = self._email_locks.get(email)
            if entry is None:
                entry = [threading.Lock(), 0]
                self._email_locks[email] = entry
            entry[1] += 1
        lock = entry[0]
        lock.acquire()
        try:
            yield
        finally:
            lock.release()
            with self._locks_guard:
                entry[1] -= 1
                if entry[1] == 0:
                    self._email_locks.pop(email, None)

    @staticmethod
    def _validate_otp_code(code: str) -> str:
        value = (code or "").strip()
        if not _OTP_CODE_RE.fullmatch(value):
            raise AuthError("Enter the 6-digit verification code.")
        return value

    def status(self, token: str | None) -> dict[str, Any]:
        account = self.authenticate(token)
        with self.db._connect() as conn:
            has_account = conn.execute("SELECT COUNT(*) c FROM accounts").fetchone()["c"] > 0
        installed = bool(self.db.get_meta("setup_completed_at"))
        return {
            "installed": installed,
            "hasAccount": has_account,
            "authenticated": account is not None,
            "account": account,
            "appVersion": self.app_version,
            "needsSetup": (not installed) or (not account),
        }

    def register(
        self, name: str, email: str, password: str, otp_code: str
    ) -> dict[str, Any]:
        name = (name or "").strip()
        email = (email or "").strip().lower()
        if len(name) < 2:
            raise AuthError("Please enter your name.")
        if not text.normalize(email).replace(" ", "") or "@" not in email or "." not in email.split("@")[-1]:
            raise AuthError("Please enter a valid email address.")
        if len(password) < 8:
            raise AuthError("Password must be at least 8 characters.")
        code = self._validate_otp_code(otp_code)

        with self._email_lock(email):
            with self.db._connect() as conn:
                existing = conn.execute(
                    "SELECT 1 FROM accounts WHERE email=?", (email,)
                ).fetchone()
            if existing:
                raise AuthError("An account with that email already exists.", 409)

            verified = self.otp.verify(email, "register", code)
            if verified is not True:
                raise AuthError("Verification failed.", 400)

            now = int(time.time())
            account_id = f"acct_{secrets.token_hex(8)}"
            token = secrets.token_urlsafe(40)
            try:
                # Account, setup metadata, and session are one transaction so a
                # failure cannot leave a half-created local account behind.
                with self.db._write_lock, self.db._connect() as conn:
                    conn.execute(
                        "INSERT INTO accounts(id,email,name,password_hash,created_at,last_login_at) "
                        "VALUES(?,?,?,?,?,?)",
                        (account_id, email, name, _hash_password(password), now, now),
                    )
                    conn.execute(
                        "INSERT INTO meta(key,value) VALUES(?,?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        ("setup_completed_at", str(now)),
                    )
                    conn.execute(
                        "INSERT INTO meta(key,value) VALUES(?,?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        ("owner_account_id", account_id),
                    )
                    conn.execute("DELETE FROM sessions WHERE expires_at<?", (now,))
                    conn.execute(
                        "INSERT INTO sessions(token,account_id,created_at,expires_at) VALUES(?,?,?,?)",
                        (token, account_id, now, now + SESSION_DAYS * 86400),
                    )
                    conn.commit()
            except Exception as exc:
                if "UNIQUE" in str(exc).upper():
                    raise AuthError("An account with that email already exists.", 409) from exc
                raise
        return {"token": token, "account": self._public_account(account_id)}

    def check_credentials(self, email: str, password: str, purpose: str = "login") -> dict[str, Any]:
        """Validate credentials before an OTP is sent, without creating a session.

        Login: the email/password pair must match an existing account.
        Register: the email must not already be registered.
        """
        email = (email or "").strip().lower()
        purpose = (purpose or "login").strip().lower()
        if not email:
            raise AuthError("Please enter your email address.")
        with self.db._connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE email=?", (email,)).fetchone()
        if purpose == "register":
            if row:
                raise AuthError("That email is already registered. Sign in instead.", 409)
            return {"ok": True, "purpose": "register", "registered": False}
        if not row or not _verify_password(password or "", row["password_hash"]):
            raise AuthError("Email or password is not registered.", 401)
        return {
            "ok": True,
            "purpose": "login",
            "registered": True,
            "account": self._public_account(row["id"]),
        }

    def login(self, email: str, password: str, otp_code: str) -> dict[str, Any]:
        email = (email or "").strip().lower()
        with self.db._connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE email=?", (email,)).fetchone()
        if not row or not _verify_password(password or "", row["password_hash"]):
            raise AuthError("Email or password is incorrect.", 401)
        code = self._validate_otp_code(otp_code)

        with self._email_lock(email):
            verified = self.otp.verify(email, "login", code)
            if verified is not True:
                raise AuthError("Verification failed.", 400)

            now = int(time.time())
            with self.db._write_lock, self.db._connect() as conn:
                conn.execute("UPDATE accounts SET last_login_at=? WHERE id=?", (now, row["id"]))
                conn.commit()
            self.db.set_meta("setup_completed_at", self.db.get_meta("setup_completed_at") or str(now))
            token = self._create_session(row["id"])
        return {"token": token, "account": self._public_account(row["id"])}

    def logout(self, token: str | None) -> None:
        if not token:
            return
        with self.db._write_lock, self.db._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token=?", (token,))
            conn.commit()

    def complete_setup(self, token: str | None) -> dict[str, Any]:
        account = self.authenticate(token)
        if not account:
            raise AuthError("Sign in before finishing setup.", 401)
        self.db.set_meta("setup_completed_at", str(int(time.time())))
        return self.status(token)

    def authenticate(self, token: str | None) -> dict[str, Any] | None:
        if not token:
            return None
        now = int(time.time())
        with self.db._connect() as conn:
            row = conn.execute(
                "SELECT * FROM sessions WHERE token=? AND expires_at>?", (token, now)
            ).fetchone()
            if not row:
                return None
            account = conn.execute(
                "SELECT * FROM accounts WHERE id=?", (row["account_id"],)
            ).fetchone()
            if not account:
                return None
            return {
                "id": account["id"],
                "name": account["name"],
                "email": account["email"],
                "createdAt": account["created_at"],
            }

    def _public_account(self, account_id: str) -> dict[str, Any]:
        with self.db._connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
        return {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
            "createdAt": row["created_at"],
        }

    def _create_session(self, account_id: str) -> str:
        token = secrets.token_urlsafe(40)
        now = int(time.time())
        with self.db._write_lock, self.db._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE expires_at<?", (now,))
            conn.execute(
                "INSERT INTO sessions(token,account_id,created_at,expires_at) VALUES(?,?,?,?)",
                (token, account_id, now, now + SESSION_DAYS * 86400),
            )
            conn.commit()
        return token
