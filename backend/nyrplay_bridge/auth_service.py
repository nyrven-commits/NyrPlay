"""Local-first account setup for the NyrPlay desktop shell."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from typing import Any

from . import text

SESSION_DAYS = 30
PBKDF2_ROUNDS = 240_000


class AuthError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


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
    def __init__(self, db, app_version: str):
        self.db = db
        self.app_version = app_version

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

    def register(self, name: str, email: str, password: str) -> dict[str, Any]:
        name = (name or "").strip()
        email = (email or "").strip().lower()
        if len(name) < 2:
            raise AuthError("Please enter your name.")
        if not text.normalize(email).replace(" ", "") or "@" not in email or "." not in email.split("@")[-1]:
            raise AuthError("Please enter a valid email address.")
        if len(password) < 8:
            raise AuthError("Password must be at least 8 characters.")
        now = int(time.time())
        account_id = f"acct_{secrets.token_hex(8)}"
        try:
            with self.db._write_lock, self.db._connect() as conn:
                conn.execute(
                    "INSERT INTO accounts(id,email,name,password_hash,created_at,last_login_at) "
                    "VALUES(?,?,?,?,?,?)",
                    (account_id, email, name, _hash_password(password), now, now),
                )
                conn.commit()
        except Exception as exc:
            if "UNIQUE" in str(exc).upper():
                raise AuthError("An account with that email already exists.", 409) from exc
            raise
        self.db.set_meta("setup_completed_at", str(now))
        self.db.set_meta("owner_account_id", account_id)
        token = self._create_session(account_id)
        return {"token": token, "account": self._public_account(account_id)}

    def login(self, email: str, password: str) -> dict[str, Any]:
        email = (email or "").strip().lower()
        with self.db._connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE email=?", (email,)).fetchone()
        if not row or not _verify_password(password or "", row["password_hash"]):
            raise AuthError("Email or password is incorrect.", 401)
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
