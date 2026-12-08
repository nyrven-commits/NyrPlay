"""Local authentication and backend-enforced OTP checks. Run with `python -m unittest`."""

from __future__ import annotations

import json
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace

from nyrplay_bridge.auth_service import AuthError, AuthService
from nyrplay_bridge.db import Database
from nyrplay_bridge.intelligence import RecommendationEngine
from nyrplay_bridge.main import BridgeServer, Handler
from nyrplay_bridge.otp_service import OtpError


class FakeOtpVerifier:
    def __init__(self, handler=None) -> None:
        self.calls: list[tuple[str, str, str]] = []
        self._lock = threading.Lock()
        self._handler = handler

    def verify(self, email: str, purpose: str, code: str) -> bool:
        with self._lock:
            self.calls.append((email, purpose, code))
        if self._handler is not None:
            return self._handler(email, purpose, code)
        if code == "000000":
            raise OtpError("Incorrect code. Try again.", 400, kind="verification_failed")
        if code == "999999":
            raise OtpError("Code expired. Request a new one.", 400, kind="verification_failed")
        return True


class AuthServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-auth-test-")
        self.root = Path(self._tmp.name)
        self.db = Database(self.root / "nyrplay.db")
        self.otp = FakeOtpVerifier()
        self.auth = AuthService(self.db, "test", otp_verifier=self.otp)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _register(self, email: str = "legacy@example.com", otp_code: str = "123456") -> dict:
        return self.auth.register("Legacy Listener", email, "correct-horse-battery", otp_code)

    def _session_count(self) -> int:
        with self.db._connect() as conn:
            return conn.execute("SELECT COUNT(*) c FROM sessions").fetchone()["c"]

    def _account_count(self) -> int:
        with self.db._connect() as conn:
            return conn.execute("SELECT COUNT(*) c FROM accounts").fetchone()["c"]

    def _password_hash(self, email: str) -> str:
        with self.db._connect() as conn:
            row = conn.execute(
                "SELECT password_hash FROM accounts WHERE email=?", (email,)
            ).fetchone()
        return row["password_hash"]

    def test_register_creates_local_account_and_session_after_otp(self) -> None:
        result = self._register()

        self.assertTrue(result["token"])
        self.assertEqual("legacy@example.com", result["account"]["email"])
        self.assertEqual(1, self._session_count())
        self.assertEqual([("legacy@example.com", "register", "123456")], self.otp.calls)
        with self.db._connect() as conn:
            owner = conn.execute(
                "SELECT value FROM meta WHERE key='owner_account_id'"
            ).fetchone()
            completed = conn.execute(
                "SELECT value FROM meta WHERE key='setup_completed_at'"
            ).fetchone()
        self.assertEqual(result["account"]["id"], owner["value"])
        self.assertTrue(completed["value"])

    def test_register_rejects_invalid_otp_without_creating_account_or_session(self) -> None:
        with self.assertRaises(OtpError) as caught:
            self._register(otp_code="000000")

        self.assertEqual(400, caught.exception.status)
        self.assertEqual(0, self._account_count())
        self.assertEqual(0, self._session_count())

    def test_register_rejects_expired_otp_without_creating_account_or_session(self) -> None:
        with self.assertRaises(OtpError) as caught:
            self._register(otp_code="999999")

        self.assertEqual(400, caught.exception.status)
        self.assertIn("expired", str(caught.exception).lower())
        self.assertEqual(0, self._account_count())
        self.assertEqual(0, self._session_count())

    def test_register_rejects_malformed_otp_before_calling_verifier(self) -> None:
        with self.assertRaises(AuthError) as caught:
            self._register(otp_code="12ab")

        self.assertEqual(400, caught.exception.status)
        self.assertEqual([], self.otp.calls)
        self.assertEqual(0, self._account_count())

    def test_existing_local_account_without_firebase_identity_can_still_login(self) -> None:
        # Phase 3C.1.3: an account that only exists in SQLite must remain usable
        # locally while it has no Firebase identity.
        self._register()
        self.otp.calls.clear()

        checked = self.auth.check_credentials(
            "legacy@example.com", "correct-horse-battery", purpose="login"
        )
        self.assertTrue(checked["registered"])
        self.assertEqual("legacy@example.com", checked["account"]["email"])

        signed_in = self.auth.login("legacy@example.com", "correct-horse-battery", "654321")
        self.assertTrue(signed_in["token"])
        self.assertEqual([("legacy@example.com", "login", "654321")], self.otp.calls)

    def test_incorrect_local_password_is_rejected_before_otp(self) -> None:
        self._register()
        self.otp.calls.clear()
        sessions_before = self._session_count()

        with self.assertRaises(AuthError) as caught:
            self.auth.check_credentials(
                "legacy@example.com", "wrong-password", purpose="login"
            )

        self.assertEqual(401, caught.exception.status)
        self.assertEqual(sessions_before, self._session_count())
        self.assertEqual([], self.otp.calls)

    def test_login_wrong_password_does_not_call_otp_verification(self) -> None:
        created = self._register()
        self.otp.calls.clear()
        sessions_before = self._session_count()

        with self.assertRaises(AuthError) as caught:
            self.auth.login("legacy@example.com", "wrong-password", "123456")

        self.assertEqual(401, caught.exception.status)
        self.assertEqual([], self.otp.calls)
        self.assertEqual(sessions_before, self._session_count())
        self.assertIsNotNone(self.auth.authenticate(created["token"]))

    def test_login_wrong_otp_does_not_create_session_or_revoke_existing_session(self) -> None:
        created = self._register()
        self.otp.calls.clear()
        sessions_before = self._session_count()

        with self.assertRaises(OtpError) as caught:
            self.auth.login("legacy@example.com", "correct-horse-battery", "000000")

        self.assertEqual(400, caught.exception.status)
        self.assertEqual(sessions_before, self._session_count())
        self.assertIsNotNone(self.auth.authenticate(created["token"]))

    def test_check_credentials_does_not_create_a_session_or_change_the_password(self) -> None:
        self._register()
        sessions_before = self._session_count()
        hash_before = self._password_hash("legacy@example.com")

        self.auth.check_credentials(
            "legacy@example.com", "correct-horse-battery", purpose="login"
        )

        self.assertEqual(sessions_before, self._session_count())
        self.assertEqual(hash_before, self._password_hash("legacy@example.com"))

    def test_register_purpose_rejects_an_existing_local_email(self) -> None:
        # This 409 is why a legacy account cannot register a second local row to
        # obtain a Firebase identity; the UI must offer explicit migration.
        self._register()

        with self.assertRaises(AuthError) as caught:
            self.auth.check_credentials(
                "legacy@example.com", "correct-horse-battery", purpose="register"
            )

        self.assertEqual(409, caught.exception.status)
        self.assertIn("already registered", str(caught.exception))

    def test_duplicate_local_registration_is_rejected_without_consuming_otp(self) -> None:
        self._register()
        self.otp.calls.clear()

        with self.assertRaises(AuthError) as caught:
            self._register(otp_code="654321")

        self.assertEqual(409, caught.exception.status)
        self.assertEqual([], self.otp.calls)
        self.assertEqual(1, self._account_count())

    def test_duplicate_registration_does_not_replace_the_existing_session_or_owner(self) -> None:
        created = self._register()
        sessions_before = self._session_count()
        with self.db._connect() as conn:
            owner_before = conn.execute(
                "SELECT value FROM meta WHERE key='owner_account_id'"
            ).fetchone()["value"]

        with self.assertRaises(AuthError):
            self._register()

        with self.db._connect() as conn:
            owner_after = conn.execute(
                "SELECT value FROM meta WHERE key='owner_account_id'"
            ).fetchone()["value"]
        self.assertEqual(created["account"]["id"], owner_before)
        self.assertEqual(owner_before, owner_after)
        self.assertEqual(sessions_before, self._session_count())

    def test_login_rejects_unknown_email_without_consuming_otp(self) -> None:
        with self.assertRaises(AuthError) as caught:
            self.auth.login("missing@example.com", "correct-horse-battery", "123456")

        self.assertEqual(401, caught.exception.status)
        self.assertEqual(0, self._session_count())
        self.assertEqual([], self.otp.calls)

    def test_login_keeps_the_original_account_row(self) -> None:
        created = self._register()
        hash_before = self._password_hash("legacy@example.com")

        signed_in = self.auth.login("legacy@example.com", "correct-horse-battery", "654321")

        self.assertEqual(created["account"]["id"], signed_in["account"]["id"])
        self.assertEqual(hash_before, self._password_hash("legacy@example.com"))

    def test_concurrent_registration_is_serialized_per_email(self) -> None:
        active = 0
        max_active = 0
        state_lock = threading.Lock()
        barrier = threading.Barrier(2)

        def slow_verify(email: str, purpose: str, code: str) -> bool:
            nonlocal active, max_active
            with state_lock:
                active += 1
                max_active = max(max_active, active)
            time.sleep(0.05)
            with state_lock:
                active -= 1
            return True

        self.otp._handler = slow_verify
        results: list[dict] = []
        errors: list[Exception] = []

        def worker(code: str) -> None:
            barrier.wait()
            try:
                results.append(self._register(email="race@example.com", otp_code=code))
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)

        t1 = threading.Thread(target=worker, args=("111111",))
        t2 = threading.Thread(target=worker, args=("222222",))
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        self.assertEqual(1, max_active)
        self.assertEqual(1, len(results))
        self.assertEqual(1, len(errors))
        self.assertIsInstance(errors[0], AuthError)
        self.assertEqual(409, errors[0].status)
        # Second waiter sees existing account after acquiring lock and does not consume OTP.
        self.assertEqual(1, len(self.otp.calls))
        self.assertEqual(1, self._account_count())

    def test_concurrent_login_is_serialized_per_email(self) -> None:
        self._register()
        self.otp.calls.clear()
        active = 0
        max_active = 0
        state_lock = threading.Lock()
        barrier = threading.Barrier(2)

        def slow_verify(email: str, purpose: str, code: str) -> bool:
            nonlocal active, max_active
            with state_lock:
                active += 1
                max_active = max(max_active, active)
            time.sleep(0.05)
            with state_lock:
                active -= 1
            return True

        self.otp._handler = slow_verify
        results: list[dict] = []
        errors: list[Exception] = []

        def worker(code: str) -> None:
            barrier.wait()
            try:
                results.append(
                    self.auth.login("legacy@example.com", "correct-horse-battery", code)
                )
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)

        t1 = threading.Thread(target=worker, args=("111111",))
        t2 = threading.Thread(target=worker, args=("222222",))
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        self.assertEqual(1, max_active)
        self.assertEqual([], errors)
        self.assertEqual(2, len(results))
        self.assertEqual(3, self._session_count())


class BridgeAuthHttpTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-http-auth-test-")
        self.root = Path(self._tmp.name)
        self.db = Database(self.root / "nyrplay.db")
        self.otp = FakeOtpVerifier()
        self.auth = AuthService(self.db, "test", otp_verifier=self.otp)
        self.server = BridgeServer(("127.0.0.1", 0), Handler)
        self.server.services = SimpleNamespace(  # type: ignore[attr-defined]
            db=self.db,
            engine=RecommendationEngine(self.db),
            auth=self.auth,
            bridge_secret="",
            legacy_auth_enabled=True,
            music=SimpleNamespace(health=lambda: {}),
            updater=SimpleNamespace(check=lambda _v: {}),
            imagekit=SimpleNamespace(),
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_address[1]

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self._tmp.cleanup()

    def _post(self, path: str, body: dict) -> tuple[int, dict]:
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=json.dumps(body).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def test_register_endpoint_rejects_missing_otp_even_with_otp_verified_flag(self) -> None:
        status, data = self._post(
            "/api/setup/register",
            {
                "name": "Listener",
                "email": "listener@example.com",
                "password": "correct-horse-battery",
                "otpVerified": True,
            },
        )
        self.assertEqual(400, status)
        self.assertIn("6-digit", data["error"])
        self.assertEqual([], self.otp.calls)

    def test_login_endpoint_rejects_missing_otp_even_with_otp_verified_flag(self) -> None:
        self.auth.register("Listener", "listener@example.com", "correct-horse-battery", "123456")
        self.otp.calls.clear()

        status, data = self._post(
            "/api/setup/login",
            {
                "email": "listener@example.com",
                "password": "correct-horse-battery",
                "otpVerified": True,
            },
        )
        self.assertEqual(400, status)
        self.assertIn("6-digit", data["error"])
        self.assertEqual([], self.otp.calls)

    def test_endpoints_hardcode_otp_purpose_and_ignore_client_purpose(self) -> None:
        reg_status, reg_data = self._post(
            "/api/setup/register",
            {
                "name": "Listener",
                "email": "listener@example.com",
                "password": "correct-horse-battery",
                "otpCode": "123456",
                "purpose": "login",
            },
        )
        self.assertEqual(200, reg_status)
        self.assertTrue(reg_data["token"])

        login_status, login_data = self._post(
            "/api/setup/login",
            {
                "email": "listener@example.com",
                "password": "correct-horse-battery",
                "otpCode": "654321",
                "purpose": "register",
            },
        )
        self.assertEqual(200, login_status)
        self.assertTrue(login_data["token"])
        self.assertEqual(
            [
                ("listener@example.com", "register", "123456"),
                ("listener@example.com", "login", "654321"),
            ],
            self.otp.calls,
        )

    def test_endpoints_map_otp_service_errors_to_safe_http_statuses(self) -> None:
        def raise_timeout(_email: str, _purpose: str, _code: str) -> bool:
            raise OtpError("The verification service timed out. Try again.", 504, kind="upstream_timeout")

        self.otp._handler = raise_timeout
        status, data = self._post(
            "/api/setup/register",
            {
                "name": "Listener",
                "email": "timeout@example.com",
                "password": "correct-horse-battery",
                "otpCode": "123456",
            },
        )
        self.assertEqual(504, status)
        self.assertEqual({"error": "The verification service timed out. Try again."}, data)

    def test_legacy_setup_endpoints_return_410_when_disabled_by_default(self) -> None:
        self.server.services.legacy_auth_enabled = False
        for path in ("/api/setup/check", "/api/setup/register", "/api/setup/login", "/api/setup/complete"):
            status, data = self._post(path, {"email": "a@example.com", "password": "secret", "otpCode": "123456"})
            self.assertEqual(410, status)
            self.assertEqual("legacy_auth_disabled", data["code"])


if __name__ == "__main__":
    unittest.main()
