"""Phase 3A tests: OTP proof lifecycle, Firebase profile sync, and restoration."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

import nyrplay_bridge.config as config_module
import nyrplay_bridge.main as main_module
from nyrplay_bridge.auth_service import AuthError, AuthService, OtpProofStore, _hash_password
from nyrplay_bridge.db import SCHEMA_VERSION, Database
from nyrplay_bridge.firebase_token import FirebaseTokenVerifier
from nyrplay_bridge.intelligence import RecommendationEngine
from nyrplay_bridge.main import BridgeServer, Handler, validate_runtime_security
from nyrplay_bridge.otp_service import OtpError
from nyrplay_bridge.profile_service import ProfileService

PROJECT_ID = "nyrplay-test-project"
ISSUER = f"https://securetoken.google.com/{PROJECT_ID}"


def _generate_rsa_keypair():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return private_key, private_key.public_key()


def _public_jwk(public_key, kid: str) -> dict:
    jwk_dict = json.loads(RSAAlgorithm.to_jwk(public_key))
    jwk_dict["kid"] = kid
    jwk_dict["use"] = "sig"
    jwk_dict["alg"] = "RS256"
    return jwk_dict


class FakeOtpVerifier:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, str]] = []
        self._lock = threading.Lock()
        self.handler = None

    def verify(self, email: str, purpose: str, code: str) -> bool:
        with self._lock:
            self.calls.append((email, purpose, code))
        if self.handler is not None:
            return self.handler(email, purpose, code)
        if code == "000000":
            raise OtpError("Incorrect code. Try again.", 400, kind="verification_failed")
        return True


class MutableClock:
    def __init__(self, initial: float = 1000.0) -> None:
        self.now = initial

    def __call__(self) -> float:
        return self.now


class UnifiedFirebaseAuthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.priv_1, cls.pub_1 = _generate_rsa_keypair()
        cls.untrusted_priv, _ = _generate_rsa_keypair()
        cls.jwk_1 = _public_jwk(cls.pub_1, "kid-1")

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-unified-auth-")
        self.root = Path(self._tmp.name)
        self.db_path = self.root / "nyrplay.db"
        self.db = Database(self.db_path)
        self.mono_clock = MutableClock(1000.0)
        self.wall_clock = MutableClock(1_700_000_000.0)
        self.otp = FakeOtpVerifier()
        self.proof_store = OtpProofStore(
            clock=self.mono_clock,
            wall_clock=self.wall_clock,
        )
        self.auth = AuthService(
            self.db,
            "test",
            otp_verifier=self.otp,
            proof_store=self.proof_store,
        )
        self.verifier = FirebaseTokenVerifier(project_id=PROJECT_ID, cooldown_duration=0.0)
        self._install_mock_jwks([{"keys": [self.jwk_1]}])
        self.profiles = ProfileService(
            self.db,
            token_verifier=self.verifier,
            proof_store=self.proof_store,
            wall_clock=self.wall_clock,
        )
        self.server = BridgeServer(("127.0.0.1", 0), Handler)
        self.server.services = SimpleNamespace(  # type: ignore[attr-defined]
            db=self.db,
            engine=RecommendationEngine(self.db),
            auth=self.auth,
            firebase_tokens=self.verifier,
            profiles=self.profiles,
            bridge_secret="",
            legacy_auth_enabled=False,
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

    def _install_mock_jwks(self, jwks_sequence: list[dict | Exception]) -> None:
        calls: list[int] = []

        def fake_fetch():
            idx = len(calls)
            calls.append(idx)
            item = jwks_sequence[min(idx, len(jwks_sequence) - 1)]
            if isinstance(item, Exception):
                raise item
            if self.verifier._jwk_client.jwk_set_cache is not None:
                self.verifier._jwk_client.jwk_set_cache.put(item)
            return item

        self.verifier._jwk_client.fetch_data = fake_fetch  # type: ignore[method-assign]

    def _sign_token(
        self,
        *,
        uid: str = "firebase-uid-1",
        email: str | None = "listener@example.com",
        email_verified: bool = True,
        expired: bool = False,
        private_key=None,
    ) -> str:
        now = int(time.time())
        payload: dict = {
            "iss": ISSUER,
            "aud": PROJECT_ID,
            "sub": uid,
            "iat": now - (4000 if expired else 15),
            "exp": now - 120 if expired else now + 3585,
            "email_verified": email_verified,
        }
        if email is not None:
            payload["email"] = email
        return jwt.encode(
            payload,
            private_key or self.priv_1,
            algorithm="RS256",
            headers={"kid": "kid-1"},
        )

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: dict | None = None,
        token: str | None = None,
        bridge_secret: str | None = None,
    ) -> tuple[int, dict]:
        headers: dict[str, str] = {}
        data: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        if bridge_secret is not None:
            headers["X-NyrPlay-Bridge-Secret"] = bridge_secret
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=data,
            method=method,
            headers=headers,
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def _post(
        self,
        path: str,
        body: dict,
        *,
        token: str | None = None,
        bridge_secret: str | None = None,
    ) -> tuple[int, dict]:
        return self._request("POST", path, body=body, token=token, bridge_secret=bridge_secret)

    def _get(
        self,
        path: str,
        *,
        token: str | None = None,
        bridge_secret: str | None = None,
    ) -> tuple[int, dict]:
        return self._request("GET", path, token=token, bridge_secret=bridge_secret)

    def _verify_otp_http(
        self,
        purpose: str = "register",
        email: str = "Listener@Example.com",
        otp_code: str = "123456",
        client_purpose: str | None = None,
    ) -> tuple[int, dict]:
        endpoint = (
            "/api/auth/otp/verify-register"
            if purpose == "register"
            else "/api/auth/otp/verify-login"
        )
        payload = {"email": email, "otpCode": otp_code}
        if client_purpose is not None:
            payload["purpose"] = client_purpose
        return self._post(endpoint, payload)

    def _counts(self) -> dict[str, int]:
        with self.db._connect() as conn:
            return {
                "accounts": conn.execute("SELECT COUNT(*) FROM accounts").fetchone()[0],
                "sessions": conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0],
                "user_profiles": conn.execute("SELECT COUNT(*) FROM user_profiles").fetchone()[0],
            }

    # ----------------------------------------------------------------- OTP Proof
    def test_otp_verify_endpoints_issue_hashed_single_use_proof_and_hardcode_purpose(self) -> None:
        status, reg_data = self._verify_otp_http(
            "register",
            email="  Listener@Example.com ",
            otp_code="123456",
            client_purpose="login",
        )
        self.assertEqual(200, status)
        self.assertTrue(reg_data["ok"])
        self.assertEqual("register", reg_data["purpose"])
        self.assertEqual("listener@example.com", reg_data["email"])
        self.assertEqual(180, reg_data["expiresInSec"])
        raw_proof = reg_data["otpProof"]
        self.assertGreaterEqual(len(raw_proof), 32)
        # Stored in-memory key is an HMAC digest, never the plaintext proof.
        self.assertNotIn(raw_proof, self.proof_store._records)
        self.assertEqual(1, len(self.proof_store._records))

        login_status, login_data = self._verify_otp_http(
            "login",
            email="listener@example.com",
            otp_code="654321",
            client_purpose="register",
        )
        self.assertEqual(200, login_status)
        self.assertEqual("login", login_data["purpose"])
        self.assertEqual(
            [
                ("listener@example.com", "register", "123456"),
                ("listener@example.com", "login", "654321"),
            ],
            self.otp.calls,
        )

    def test_otp_verify_fails_closed_when_apps_script_errors_or_returns_non_true(self) -> None:
        self.otp.handler = lambda *_args: False
        status, _ = self._verify_otp_http("register", otp_code="123456")
        self.assertEqual(400, status)
        self.assertEqual(0, len(self.proof_store._records))

        def unavailable(*_args):
            raise OtpError("Could not reach the verification service.", 503, kind="upstream_error")

        self.otp.handler = unavailable
        status, body = self._verify_otp_http("login", otp_code="654321")
        self.assertEqual(503, status)
        self.assertEqual({"error": "Could not reach the verification service."}, body)
        self.assertEqual(0, len(self.proof_store._records))

    def test_proof_validation_rejects_invalid_expired_wrong_email_wrong_purpose(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        proof = proof_resp["otpProof"]
        id_token = self._sign_token(uid="uid-1", email="listener@example.com")

        # Invalid proof string
        s1, d1 = self._post(
            "/api/profile/sync",
            {"otpProof": "forged-proof", "purpose": "register"},
            token=id_token,
        )
        self.assertEqual(401, s1)
        self.assertEqual("invalid_proof", d1["code"])

        # Wrong email
        wrong_email_token = self._sign_token(uid="uid-1", email="other@example.com")
        s2, d2 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=wrong_email_token,
        )
        self.assertEqual(403, s2)
        self.assertEqual("proof_email_mismatch", d2["code"])

        # Wrong purpose
        s3, d3 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "login"},
            token=id_token,
        )
        self.assertEqual(403, s3)
        self.assertEqual("proof_purpose_mismatch", d3["code"])

        # Expired proof (> 180s)
        self.mono_clock.now += 181.0
        s4, d4 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=id_token,
        )
        self.assertEqual(401, s4)
        self.assertEqual("expired_proof", d4["code"])
        self.assertEqual(0, self._counts()["user_profiles"])

    def test_proof_is_single_use_and_cannot_be_replayed(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        proof = proof_resp["otpProof"]
        id_token = self._sign_token(uid="uid-1", email="listener@example.com")

        s1, d1 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register", "displayName": "Nyrven"},
            token=id_token,
        )
        self.assertEqual(200, s1)
        self.assertTrue(d1["created"])

        s2, d2 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register", "displayName": "Replay"},
            token=id_token,
        )
        self.assertEqual(401, s2)
        self.assertEqual("invalid_proof", d2["code"])

    def test_concurrent_proof_consumption_allows_only_one_winner(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        proof = proof_resp["otpProof"]
        id_token = self._sign_token(uid="uid-race", email="listener@example.com")

        orig_upsert = self.profiles._upsert_profile_row
        entered = threading.Event()
        release = threading.Event()

        def slow_upsert(*args, **kwargs):
            entered.set()
            release.wait(timeout=3.0)
            return orig_upsert(*args, **kwargs)

        outcomes: list[tuple[int, dict]] = []

        def worker_1() -> None:
            outcomes.append(
                self._post(
                    "/api/profile/sync",
                    {"otpProof": proof, "purpose": "register", "displayName": "First"},
                    token=id_token,
                )
            )

        def worker_2() -> None:
            entered.wait(timeout=3.0)
            outcomes.append(
                self._post(
                    "/api/profile/sync",
                    {"otpProof": proof, "purpose": "register", "displayName": "Second"},
                    token=id_token,
                )
            )

        with patch.object(self.profiles, "_upsert_profile_row", side_effect=slow_upsert):
            t1 = threading.Thread(target=worker_1)
            t2 = threading.Thread(target=worker_2)
            t1.start()
            t2.start()
            entered.wait(timeout=3.0)
            time.sleep(0.05)
            release.set()
            t1.join(timeout=5)
            t2.join(timeout=5)

        statuses = sorted(code for code, _ in outcomes)
        self.assertEqual(2, len(statuses))
        self.assertEqual(200, statuses[0])
        self.assertIn(statuses[1], (401, 409))
        self.assertEqual(1, self._counts()["user_profiles"])

    def test_bridge_restart_invalidates_prior_in_memory_proofs(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        old_proof = proof_resp["otpProof"]
        id_token = self._sign_token(uid="uid-1", email="listener@example.com")

        # Simulate bridge restart: fresh AuthService/OtpProofStore/ProfileService on same DB.
        restarted_auth = AuthService(self.db, "test", otp_verifier=self.otp)
        restarted_profiles = ProfileService(
            self.db,
            token_verifier=self.verifier,
            proof_store=restarted_auth.proof_store,
        )
        self.server.services.auth = restarted_auth
        self.server.services.profiles = restarted_profiles

        status, body = self._post(
            "/api/profile/sync",
            {"otpProof": old_proof, "purpose": "register"},
            token=id_token,
        )
        self.assertEqual(401, status)
        self.assertEqual("invalid_proof", body["code"])
        self.assertEqual(0, self._counts()["user_profiles"])

    # --------------------------------------------------- Profile Sync & Upsert
    def test_profile_sync_creates_and_updates_without_touching_legacy_tables(self) -> None:
        _, reg_proof = self._verify_otp_http("register", email="listener@example.com")
        token_v1 = self._sign_token(
            uid="uid-1",
            email="listener@example.com",
            email_verified=False,
        )

        s1, d1 = self._post(
            "/api/profile/sync",
            {
                "otpProof": reg_proof["otpProof"],
                "purpose": "register",
                "displayName": "First Name",
                "avatarUrl": "https://cdn.example.com/a1.png",
            },
            token=token_v1,
        )
        self.assertEqual(200, s1)
        self.assertTrue(d1["ok"])
        self.assertTrue(d1["created"])
        p1 = d1["profile"]
        self.assertEqual("uid-1", p1["firebaseUid"])
        self.assertEqual("listener@example.com", p1["email"])
        self.assertEqual("First Name", p1["displayName"])
        self.assertEqual("https://cdn.example.com/a1.png", p1["avatarUrl"])
        self.assertFalse(p1["emailVerified"])
        self.assertIsNone(p1["legacyAccountId"])
        self.assertEqual({"accounts": 0, "sessions": 0, "user_profiles": 1}, self._counts())

        # Second login sync updates fields while preserving createdAt.
        self.wall_clock.now += 500
        _, login_proof = self._verify_otp_http("login", email="listener@example.com")
        token_v2 = self._sign_token(
            uid="uid-1",
            email="listener@example.com",
            email_verified=True,
        )
        s2, d2 = self._post(
            "/api/profile/sync",
            {
                "otpProof": login_proof["otpProof"],
                "purpose": "login",
                "displayName": "Updated Name",
            },
            token=token_v2,
        )
        self.assertEqual(200, s2)
        self.assertFalse(d2["created"])
        p2 = d2["profile"]
        self.assertEqual("Updated Name", p2["displayName"])
        # Omitting avatarUrl preserves existing value.
        self.assertEqual("https://cdn.example.com/a1.png", p2["avatarUrl"])
        self.assertTrue(p2["emailVerified"])
        self.assertEqual(p1["createdAt"], p2["createdAt"])
        self.assertEqual(p1["createdAt"] + 500, p2["updatedAt"])
        self.assertEqual({"accounts": 0, "sessions": 0, "user_profiles": 1}, self._counts())

    def test_profile_sync_rejects_invalid_or_expired_token_without_consuming_proof(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        proof = proof_resp["otpProof"]

        bad_sig = self._sign_token(
            uid="uid-1",
            email="listener@example.com",
            private_key=self.untrusted_priv,
        )
        s1, d1 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=bad_sig,
        )
        self.assertEqual(401, s1)
        self.assertEqual("invalid_token", d1["code"])

        expired_tok = self._sign_token(uid="uid-1", email="listener@example.com", expired=True)
        s2, d2 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=expired_tok,
        )
        self.assertEqual(401, s2)
        self.assertEqual("expired_token", d2["code"])

        # Proof is still unconsumed and succeeds with a valid token.
        good_tok = self._sign_token(uid="uid-1", email="listener@example.com")
        s3, _ = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=good_tok,
        )
        self.assertEqual(200, s3)

    def test_profile_sync_rejects_body_email_or_uid_mismatch(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        proof = proof_resp["otpProof"]
        tok = self._sign_token(uid="uid-1", email="listener@example.com")

        s1, d1 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register", "firebaseUid": "uid-other"},
            token=tok,
        )
        self.assertEqual(403, s1)
        self.assertEqual("uid_mismatch", d1["code"])

        s2, d2 = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register", "email": "other@example.com"},
            token=tok,
        )
        self.assertEqual(403, s2)
        self.assertEqual("email_mismatch", d2["code"])
        self.assertEqual(0, self._counts()["user_profiles"])

    def test_transaction_rollback_preserves_proof_for_same_uid_retry_and_blocks_other_uid(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        proof = proof_resp["otpProof"]
        uid1_token = self._sign_token(uid="uid-1", email="listener@example.com")
        uid2_token = self._sign_token(uid="uid-2", email="listener@example.com")

        with patch.object(
            self.profiles,
            "_upsert_profile_row",
            side_effect=RuntimeError("simulated sqlite failure"),
        ):
            s_fail, _ = self._post(
                "/api/profile/sync",
                {"otpProof": proof, "purpose": "register", "displayName": "Rolled Back"},
                token=uid1_token,
            )
        self.assertEqual(500, s_fail)
        self.assertEqual(0, self._counts()["user_profiles"])

        # After partial failure on uid-1, a different UID cannot hijack the same proof.
        s_hijack, d_hijack = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=uid2_token,
        )
        self.assertEqual(403, s_hijack)
        self.assertEqual("proof_uid_mismatch", d_hijack["code"])

        # Retry by the same UID succeeds cleanly without re-sending OTP.
        s_retry, d_retry = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register", "displayName": "Recovered"},
            token=uid1_token,
        )
        self.assertEqual(200, s_retry)
        self.assertTrue(d_retry["created"])
        self.assertEqual("Recovered", d_retry["profile"]["displayName"])

        # Now that commit succeeded, proof cannot be reused.
        s_replay, d_replay = self._post(
            "/api/profile/sync",
            {"otpProof": proof, "purpose": "register"},
            token=uid1_token,
        )
        self.assertEqual(401, s_replay)
        self.assertEqual("invalid_proof", d_replay["code"])

    # ----------------------------------------------------- Session Restoration
    def test_profile_me_restores_profile_without_otp_or_sqlite_session(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        tok = self._sign_token(uid="uid-restore", email="listener@example.com")
        self.otp.calls.clear()

        # Before sync -> 404 profile_not_found
        s_missing, d_missing = self._get("/api/profile/me", token=tok)
        self.assertEqual(404, s_missing)
        self.assertEqual("profile_not_found", d_missing["code"])
        self.assertTrue(d_missing["authenticated"])
        self.assertFalse(d_missing["profileExists"])

        # Sync profile
        s_sync, _ = self._post(
            "/api/profile/sync",
            {"otpProof": proof_resp["otpProof"], "purpose": "register", "displayName": "Restored"},
            token=tok,
        )
        self.assertEqual(200, s_sync)

        # Restore profile without OTP and without creating SQLite sessions
        s_ok, d_ok = self._get("/api/profile/me", token=tok)
        self.assertEqual(200, s_ok)
        self.assertTrue(d_ok["ok"])
        self.assertTrue(d_ok["authenticated"])
        self.assertTrue(d_ok["profileExists"])
        self.assertEqual("uid-restore", d_ok["profile"]["firebaseUid"])
        self.assertEqual("Restored", d_ok["profile"]["displayName"])
        self.assertEqual([], self.otp.calls)
        self.assertEqual({"accounts": 0, "sessions": 0, "user_profiles": 1}, self._counts())

    def test_profile_me_rejects_missing_invalid_expired_and_mismatched_tokens(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        uid1_tok = self._sign_token(uid="uid-1", email="listener@example.com")
        self._post(
            "/api/profile/sync",
            {"otpProof": proof_resp["otpProof"], "purpose": "register"},
            token=uid1_tok,
        )

        # Missing Authorization header
        s_no_auth, d_no_auth = self._get("/api/profile/me")
        self.assertEqual(401, s_no_auth)
        self.assertEqual("missing_token", d_no_auth["code"])

        # Invalid signature
        s_bad, d_bad = self._get(
            "/api/profile/me",
            token=self._sign_token(uid="uid-1", private_key=self.untrusted_priv),
        )
        self.assertEqual(401, s_bad)
        self.assertEqual("invalid_token", d_bad["code"])

        # Expired token
        s_exp, d_exp = self._get(
            "/api/profile/me",
            token=self._sign_token(uid="uid-1", expired=True),
        )
        self.assertEqual(401, s_exp)
        self.assertEqual("expired_token", d_exp["code"])

        # Different user's valid token cannot restore uid-1's profile
        uid2_tok = self._sign_token(uid="uid-2", email="other@example.com")
        s_other, d_other = self._get("/api/profile/me", token=uid2_tok)
        self.assertEqual(404, s_other)
        self.assertEqual("profile_not_found", d_other["code"])

        # Explicit firebaseUid mismatch returns 403
        s_mismatch, d_mismatch = self._get("/api/profile/me?firebaseUid=uid-1", token=uid2_tok)
        self.assertEqual(403, s_mismatch)
        self.assertEqual("uid_mismatch", d_mismatch["code"])

    # ------------------------------------------------ Log & Schema Hygiene
    def test_logs_never_contain_otp_proof_or_tokens_and_schema_stays_v2(self) -> None:
        captured_logs: list[str] = []
        otp_code = "482913"
        tok = self._sign_token(uid="uid-log-check", email="listener@example.com")

        with patch.object(main_module, "log", side_effect=captured_logs.append):
            s_otp, proof_resp = self._verify_otp_http(
                "register", email="listener@example.com", otp_code=otp_code
            )
            self.assertEqual(200, s_otp)
            proof = proof_resp["otpProof"]

            s_sync, _ = self._post(
                "/api/profile/sync",
                {"otpProof": proof, "purpose": "register", "displayName": "Clean"},
                token=tok,
            )
            self.assertEqual(200, s_sync)

            s_me, _ = self._get("/api/profile/me", token=tok)
            self.assertEqual(200, s_me)

            # Also trigger error path with bad token
            bad_tok = self._sign_token(uid="uid-log-check", private_key=self.untrusted_priv)
            self._get("/api/profile/me", token=bad_tok)

        joined_logs = "\n".join(captured_logs)
        self.assertNotIn(otp_code, joined_logs)
        self.assertNotIn(proof, joined_logs)
        self.assertNotIn(tok, joined_logs)
        self.assertNotIn(bad_tok, joined_logs)

        with closing(sqlite3.connect(str(self.db_path))) as conn:
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())

    # ------------------------------------ Bridge Secret & Safe Legacy Linking
    def test_bridge_secret_blocks_unauthenticated_requests_and_allows_valid_secret(self) -> None:
        self.server.services.bridge_secret = "per-launch-test-secret-0123456789"
        # /api/health remains exempted for readiness probing
        s_health, d_health = self._get("/api/health")
        self.assertEqual(200, s_health)
        self.assertTrue(d_health["ok"])

        # Missing or wrong secret rejected on auth/profile routes
        s_missing, d_missing = self._post(
            "/api/auth/otp/verify-register",
            {"email": "listener@example.com", "otpCode": "123456"},
        )
        self.assertEqual(401, s_missing)
        self.assertEqual("bridge_auth_required", d_missing["code"])

        s_wrong, d_wrong = self._post(
            "/api/auth/otp/verify-register",
            {"email": "listener@example.com", "otpCode": "123456"},
            bridge_secret="wrong-secret",
        )
        self.assertEqual(401, s_wrong)
        self.assertEqual("bridge_auth_required", d_wrong["code"])

        # Valid secret succeeds
        s_ok, d_ok = self._post(
            "/api/auth/otp/verify-register",
            {"email": "listener@example.com", "otpCode": "123456"},
            bridge_secret="per-launch-test-secret-0123456789",
        )
        self.assertEqual(200, s_ok)
        self.assertTrue(d_ok["ok"])

    def test_legacy_account_linking_requires_pbkdf2_password_and_never_auto_merges(self) -> None:
        # Seed a legacy local account matching the Firebase user's email
        with self.db._write_lock, self.db._connect() as conn:
            conn.execute(
                "INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
                (
                    "legacy_acct_1",
                    "listener@example.com",
                    "Legacy User",
                    _hash_password("legacy-local-pass"),
                    1700000000,
                ),
            )
            conn.commit()

        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        uid1_tok = self._sign_token(uid="uid-1", email="listener@example.com")
        s_sync, d_sync = self._post(
            "/api/profile/sync",
            {"otpProof": proof_resp["otpProof"], "purpose": "register", "displayName": "Firebase User"},
            token=uid1_tok,
        )
        self.assertEqual(200, s_sync)
        # Matching email alone NEVER auto-links legacy_account_id, while flag indicates linkability
        self.assertIsNone(d_sync["profile"]["legacyAccountId"])
        self.assertTrue(d_sync["hasUnlinkedLegacyAccount"])

        s_me_before, d_me_before = self._get("/api/profile/me", token=uid1_tok)
        self.assertEqual(200, s_me_before)
        self.assertTrue(d_me_before["hasUnlinkedLegacyAccount"])

        # Wrong legacy password is rejected cleanly
        s_bad_pwd, d_bad_pwd = self._post(
            "/api/profile/link-legacy",
            {"legacyPassword": "wrong-legacy-password"},
            token=uid1_tok,
        )
        self.assertEqual(401, s_bad_pwd)
        self.assertEqual("invalid_legacy_password", d_bad_pwd["code"])

        # Correct legacy password proves ownership and links legacy_account_id idempotently
        s_link, d_link = self._post(
            "/api/profile/link-legacy",
            {"legacyPassword": "legacy-local-pass"},
            token=uid1_tok,
        )
        self.assertEqual(200, s_link)
        self.assertFalse(d_link["alreadyLinked"])
        self.assertEqual("legacy_acct_1", d_link["profile"]["legacyAccountId"])

        # Repeat link is idempotent
        s_repeat, d_repeat = self._post(
            "/api/profile/link-legacy",
            {"legacyPassword": "legacy-local-pass"},
            token=uid1_tok,
        )
        self.assertEqual(200, s_repeat)
        self.assertTrue(d_repeat["alreadyLinked"])

        # /api/profile/me now reports hasUnlinkedLegacyAccount=False, and accounts row preserved
        s_me_after, d_me_after = self._get("/api/profile/me", token=uid1_tok)
        self.assertEqual(200, s_me_after)
        self.assertFalse(d_me_after["hasUnlinkedLegacyAccount"])
        self.assertEqual("legacy_acct_1", d_me_after["profile"]["legacyAccountId"])
        self.assertEqual(1, self._counts()["accounts"])

    def test_avatar_upload_requires_valid_firebase_id_token(self) -> None:
        _, proof_resp = self._verify_otp_http("register", email="listener@example.com")
        tok = self._sign_token(uid="uid-1", email="listener@example.com")
        self._post(
            "/api/profile/sync",
            {"otpProof": proof_resp["otpProof"], "purpose": "register", "displayName": "Listener"},
            token=tok,
        )
        captured_kwargs: dict[str, str] = {}

        def _fake_upload(_img: str, name: str, *, owner_uid: str = "", old_file_id: str = "") -> dict[str, str]:
            captured_kwargs["owner_uid"] = owner_uid
            captured_kwargs["old_file_id"] = old_file_id
            return {"url": f"https://cdn.example.com/{name}", "fileId": "ik_1"}

        self.server.services.imagekit = SimpleNamespace(upload_avatar=_fake_upload)
        s_missing, d_missing = self._post(
            "/api/profile/avatar",
            {"image": "data:image/png;base64,AAAA", "fileName": "a.png"},
        )
        self.assertEqual(401, s_missing)
        self.assertEqual("missing_token", d_missing["code"])

        s_bad, d_bad = self._post(
            "/api/profile/avatar",
            {"image": "data:image/png;base64,AAAA", "fileName": "a.png"},
            token=self._sign_token(uid="uid-1", private_key=self.untrusted_priv),
        )
        self.assertEqual(401, s_bad)
        self.assertEqual("invalid_token", d_bad["code"])

        s_ok, d_ok = self._post(
            "/api/profile/avatar",
            {"image": "data:image/png;base64,AAAA", "fileName": "a.png", "oldFileId": "old_ik_999"},
            token=tok,
        )
        self.assertEqual(200, s_ok)
        self.assertEqual("https://cdn.example.com/a.png", d_ok["url"])
        self.assertEqual("uid-1", captured_kwargs.get("owner_uid"))
        self.assertEqual("old_ik_999", captured_kwargs.get("old_file_id"))

        # Avatar URL is persisted on user_profiles so restarts preserve it.
        s_me, d_me = self._get("/api/profile/me", token=tok)
        self.assertEqual(200, s_me)
        self.assertEqual("https://cdn.example.com/a.png", d_me["profile"]["avatarUrl"])

        # /api/profile/update updates displayName and avatarUrl using Firebase ID token.
        s_upd, d_upd = self._post(
            "/api/profile/update",
            {
                "displayName": "Nyrven Cloud",
                "avatarUrl": "https://ik.imagekit.io/nyrplay/NyrPlay/Photo_Profile/avatar_uid-1.png",
            },
            token=tok,
        )
        self.assertEqual(200, s_upd)
        self.assertEqual("Nyrven Cloud", d_upd["profile"]["displayName"])
        self.assertEqual(
            "https://ik.imagekit.io/nyrplay/NyrPlay/Photo_Profile/avatar_uid-1.png",
            d_upd["profile"]["avatarUrl"],
        )

        # Unauthenticated /api/profile/update fails closed and unsafe URL scheme is rejected.
        s_upd_no_auth, _ = self._post("/api/profile/update", {"displayName": "Nope"})
        self.assertEqual(401, s_upd_no_auth)
        s_upd_bad_url, _ = self._post(
            "/api/profile/update",
            {"avatarUrl": "javascript:alert(1)"},
            token=tok,
        )
        self.assertEqual(400, s_upd_bad_url)

    def test_packaged_security_requires_secret_and_blocks_stream_path_traversal(self) -> None:
        with self.assertRaises(RuntimeError):
            validate_runtime_security("", require_secret=True)
        validate_runtime_security("strong-runtime-secret", require_secret=True)

        self.server.services.require_bridge_secret = True
        self.server.services.bridge_secret = ""
        s_fail_closed, d_fail_closed = self._get("/api/profile/me", token=self._sign_token())
        self.assertEqual(401, s_fail_closed)
        self.assertEqual("bridge_auth_required", d_fail_closed["code"])

        self.server.services.bridge_secret = "packaged-secret-xyz"
        s_trav, d_trav = self._get("/api/stream/../profile/me", token=self._sign_token())
        self.assertEqual(400, s_trav)
        self.assertEqual("invalid_path", d_trav["code"])

        s_health, d_health = self._get("/api/health")
        self.assertEqual(200, s_health)
        self.assertTrue(d_health["bridgeAuthRequired"])
        self.assertIn("pid", d_health)
        self.assertIn("dataDir", d_health)
        self.assertNotIn("packaged-secret-xyz", json.dumps(d_health))

    def test_canonical_data_dir_matches_tauri_identifier_and_honors_override(self) -> None:
        with patch.dict(os.environ, {"APPDATA": r"C:\Users\Test\AppData\Roaming"}, clear=False):
            os.environ.pop("NYRPLAY_DATA_DIR", None)
            with patch.object(sys, "platform", "win32"):
                self.assertEqual(
                    Path(r"C:\Users\Test\AppData\Roaming\com.nyrven.nyrplay"),
                    config_module._platform_data_dir(),
                )
        with patch.dict(os.environ, {"NYRPLAY_DATA_DIR": r"C:\Temp\IsolatedE2E"}, clear=False):
            self.assertEqual(Path(r"C:\Temp\IsolatedE2E"), config_module._platform_data_dir())

    def test_health_and_build_info_expose_source_identity(self) -> None:
        info = config_module.bridge_build_info()
        self.assertEqual("2.0.0", info["bridgeVersion"])
        self.assertEqual(2, info["schemaVersion"])
        self.assertEqual("development", info["runtimeMode"])
        self.assertTrue(str(info["buildId"]).startswith("src-"))
        self.assertEqual(20, len(str(info["buildId"])))

        s_health, d_health = self._get("/api/health")
        self.assertEqual(200, s_health)
        self.assertEqual("2.0.0", d_health["bridgeVersion"])
        self.assertEqual(2, d_health["schemaVersion"])
        self.assertEqual("development", d_health["runtimeMode"])
        self.assertEqual(info["buildId"], d_health["buildId"])


if __name__ == "__main__":
    unittest.main()
