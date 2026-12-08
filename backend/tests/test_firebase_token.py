"""Unit tests for Firebase ID token verification using PyJWT and cryptography."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm
from jwt.exceptions import PyJWKClientConnectionError

from nyrplay_bridge.firebase_token import (
    MAX_TOKEN_AGE_SECONDS,
    FirebaseTokenError,
    FirebaseTokenVerifier,
    FirebaseUser,
    configured_firebase_project_id,
    extract_bearer_token,
    is_valid_project_id,
)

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


_DEFAULT_KEY = object()


class FirebaseTokenVerifierTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.priv_1, cls.pub_1 = _generate_rsa_keypair()
        cls.priv_2, cls.pub_2 = _generate_rsa_keypair()
        cls.untrusted_priv, _ = _generate_rsa_keypair()
        cls.jwk_1 = _public_jwk(cls.pub_1, "kid-1")
        cls.jwk_2 = _public_jwk(cls.pub_2, "kid-2")

    def _sign_token(
        self,
        *,
        private_key=_DEFAULT_KEY,
        kid: str | None = "kid-1",
        alg: str = "RS256",
        claims_override: dict | None = None,
        omit_claims: tuple[str, ...] = (),
    ) -> str:
        now = int(time.time())
        payload: dict = {
            "iss": ISSUER,
            "aud": PROJECT_ID,
            "sub": "firebase-uid-123",
            "iat": now - 10,
            "exp": now + 3590,
            "email": "Listener@Example.com",
            "email_verified": True,
        }
        if claims_override:
            payload.update(claims_override)
        for key in omit_claims:
            payload.pop(key, None)
        headers = {"kid": kid} if kid is not None else {}
        key_to_use = self.priv_1 if private_key is _DEFAULT_KEY else private_key
        return jwt.encode(
            payload,
            key_to_use,
            algorithm=alg,
            headers=headers,
        )

    def _verifier_with_jwks(
        self,
        jwks_sequence: list[dict | Exception],
        *,
        project_id: str | None = PROJECT_ID,
        cooldown_duration: float = 0.0,
    ) -> tuple[FirebaseTokenVerifier, list[int]]:
        calls: list[int] = []
        verifier = FirebaseTokenVerifier(
            project_id=project_id,
            cooldown_duration=cooldown_duration,
        )

        def fake_fetch():
            idx = len(calls)
            calls.append(idx)
            item = jwks_sequence[min(idx, len(jwks_sequence) - 1)]
            if isinstance(item, Exception):
                raise item
            if verifier._jwk_client.jwk_set_cache is not None:
                verifier._jwk_client.jwk_set_cache.put(item)
            return item

        verifier._jwk_client.fetch_data = fake_fetch  # type: ignore[method-assign]
        return verifier, calls

    def test_valid_rs256_token_returns_firebase_user(self) -> None:
        verifier, calls = self._verifier_with_jwks([{"keys": [self.jwk_1]}])
        token = self._sign_token()

        user = verifier.verify(token)

        self.assertEqual(
            FirebaseUser(
                uid="firebase-uid-123",
                email="listener@example.com",
                email_verified=True,
            ),
            user,
        )
        self.assertEqual(1, len(calls))

    def test_extract_bearer_token_and_missing_token_fail_closed(self) -> None:
        self.assertEqual("abc.def.ghi", extract_bearer_token("Bearer abc.def.ghi"))
        self.assertEqual("abc.def.ghi", extract_bearer_token("bearer   abc.def.ghi  "))

        for bad_header in (None, "", "Bearer   ", "Basic dXNlcjpwYXNz", "abc.def.ghi"):
            with self.assertRaises(FirebaseTokenError) as caught:
                extract_bearer_token(bad_header)
            self.assertEqual(401, caught.exception.status)
            self.assertEqual("missing_token", caught.exception.kind)

        verifier, _ = self._verifier_with_jwks([{"keys": [self.jwk_1]}])
        for empty_tok in (None, "", "   "):
            with self.assertRaises(FirebaseTokenError) as caught:
                verifier.verify(empty_tok)
            self.assertEqual(401, caught.exception.status)
            self.assertEqual("missing_token", caught.exception.kind)

    def test_expired_token_is_rejected(self) -> None:
        verifier, _ = self._verifier_with_jwks([{"keys": [self.jwk_1]}])
        now = int(time.time())
        token = self._sign_token(claims_override={"iat": now - 4000, "exp": now - 120})

        with self.assertRaises(FirebaseTokenError) as caught:
            verifier.verify(token)
        self.assertEqual(401, caught.exception.status)
        self.assertEqual("expired_token", caught.exception.kind)
        self.assertNotIn(token, str(caught.exception))

    def test_future_or_stale_iat_is_rejected(self) -> None:
        verifier, _ = self._verifier_with_jwks([{"keys": [self.jwk_1]}])
        now = int(time.time())

        future_token = self._sign_token(
            claims_override={"iat": now + 180, "exp": now + 3700}
        )
        with self.assertRaises(FirebaseTokenError) as caught_future:
            verifier.verify(future_token)
        self.assertEqual(401, caught_future.exception.status)
        self.assertEqual("invalid_token", caught_future.exception.kind)

        stale_token = self._sign_token(
            claims_override={
                "iat": now - (MAX_TOKEN_AGE_SECONDS + 180),
                "exp": now + 600,
            }
        )
        with self.assertRaises(FirebaseTokenError) as caught_stale:
            verifier.verify(stale_token)
        self.assertEqual(401, caught_stale.exception.status)
        self.assertEqual("expired_token", caught_stale.exception.kind)

    def test_wrong_issuer_audience_and_subject_are_rejected(self) -> None:
        verifier, _ = self._verifier_with_jwks([{"keys": [self.jwk_1]}])

        for claims_override, omit in [
            ({"iss": "https://securetoken.google.com/evil-project"}, ()),
            ({"aud": "evil-project"}, ()),
            ({"sub": ""}, ()),
            ({"sub": "   "}, ()),
            ({}, ("sub",)),
            ({}, ("iat",)),
            ({}, ("exp",)),
        ]:
            token = self._sign_token(claims_override=claims_override, omit_claims=omit)
            with self.assertRaises(FirebaseTokenError) as caught:
                verifier.verify(token)
            self.assertEqual(401, caught.exception.status)
            self.assertEqual("invalid_token", caught.exception.kind)
            self.assertNotIn(token, str(caught.exception))

    def test_invalid_signature_is_rejected(self) -> None:
        verifier, _ = self._verifier_with_jwks([{"keys": [self.jwk_1]}])
        forged = self._sign_token(private_key=self.untrusted_priv, kid="kid-1")

        with self.assertRaises(FirebaseTokenError) as caught:
            verifier.verify(forged)
        self.assertEqual(401, caught.exception.status)
        self.assertEqual("invalid_token", caught.exception.kind)
        self.assertNotIn(forged, str(caught.exception))

    def test_algorithm_confusion_is_rejected(self) -> None:
        verifier, calls = self._verifier_with_jwks([{"keys": [self.jwk_1]}])
        none_token = self._sign_token(private_key=None, alg="none", kid="kid-1")
        hs256_token = self._sign_token(
            private_key="shared-secret-key-at-least-32-bytes!", alg="HS256", kid="kid-1"
        )

        for bad_tok in (none_token, hs256_token, "not-a-jwt"):
            with self.assertRaises(FirebaseTokenError) as caught:
                verifier.verify(bad_tok)
            self.assertEqual(401, caught.exception.status)
            self.assertEqual("invalid_token", caught.exception.kind)
            self.assertNotIn(bad_tok, str(caught.exception))

        # Header check stops alg != RS256 before fetching JWKS.
        self.assertEqual([], calls)

    def test_jwks_caching_and_key_rotation_refresh(self) -> None:
        verifier, calls = self._verifier_with_jwks(
            [
                {"keys": [self.jwk_1]},
                {"keys": [self.jwk_1, self.jwk_2]},
            ],
            cooldown_duration=0.0,
        )

        token_1a = self._sign_token(private_key=self.priv_1, kid="kid-1")
        token_1b = self._sign_token(private_key=self.priv_1, kid="kid-1")
        token_2 = self._sign_token(private_key=self.priv_2, kid="kid-2")
        token_unknown = self._sign_token(private_key=self.priv_2, kid="kid-3")

        self.assertEqual("firebase-uid-123", verifier.verify(token_1a).uid)
        self.assertEqual("firebase-uid-123", verifier.verify(token_1b).uid)
        self.assertEqual(1, len(calls))

        # New kid triggers JWKS refresh and succeeds once rotated key is present.
        self.assertEqual("firebase-uid-123", verifier.verify(token_2).uid)
        self.assertEqual(2, len(calls))

        # Unknown kid still absent after refresh fails closed with 401.
        with self.assertRaises(FirebaseTokenError) as caught:
            verifier.verify(token_unknown)
        self.assertEqual(401, caught.exception.status)
        self.assertEqual("invalid_token", caught.exception.kind)

    def test_jwks_network_failure_fails_closed_with_503(self) -> None:
        verifier_conn, _ = self._verifier_with_jwks(
            [PyJWKClientConnectionError("network error")]
        )
        verifier_timeout, _ = self._verifier_with_jwks(
            [urllib.error.URLError(TimeoutError("timed out"))]
        )
        token = self._sign_token()

        for verifier in (verifier_conn, verifier_timeout):
            with self.assertRaises(FirebaseTokenError) as caught:
                verifier.verify(token)
            self.assertEqual(503, caught.exception.status)
            self.assertEqual("jwks_unavailable", caught.exception.kind)

    def test_https_jwks_url_required(self) -> None:
        with self.assertRaises(ValueError):
            FirebaseTokenVerifier(project_id=PROJECT_ID, jwks_url="http://evil.example/jwks")

    def test_project_id_validation_env_precedence_and_frozen_guard(self) -> None:
        self.assertTrue(is_valid_project_id("nyrplay-prod-1"))
        self.assertFalse(is_valid_project_id(""))
        self.assertFalse(is_valid_project_id("bad/project"))

        unconfigured, _ = self._verifier_with_jwks(
            [{"keys": [self.jwk_1]}], project_id=""
        )
        with self.assertRaises(FirebaseTokenError) as caught:
            unconfigured.verify(self._sign_token())
        self.assertEqual(503, caught.exception.status)
        self.assertEqual("not_configured", caught.exception.kind)

        with tempfile.TemporaryDirectory(prefix="nyrplay-fb-env-") as tmp:
            root = Path(tmp)
            env_local = root / ".env.local"
            env_file = root / ".env"
            env_file.write_text('VITE_FIREBASE_PROJECT_ID="from-env"\n', encoding="utf-8")
            env_local.write_text('FIREBASE_PROJECT_ID="from-env-local"\n', encoding="utf-8")

            with patch.dict(os.environ, {}, clear=True):
                self.assertEqual(
                    "from-env-local",
                    configured_firebase_project_id([env_local, env_file]),
                )

            with patch.dict(
                os.environ,
                {"VITE_FIREBASE_PROJECT_ID": "from-process-vite"},
                clear=True,
            ):
                self.assertEqual(
                    "from-process-vite",
                    configured_firebase_project_id([env_local, env_file]),
                )

            with patch.dict(
                os.environ,
                {
                    "FIREBASE_PROJECT_ID": "from-process-fb",
                    "VITE_FIREBASE_PROJECT_ID": "from-process-vite",
                },
                clear=True,
            ):
                self.assertEqual(
                    "from-process-fb",
                    configured_firebase_project_id([env_local, env_file]),
                )

            # Frozen PyInstaller binaries must never probe repo-root / %TEMP% .env files.
            with (
                patch.dict(os.environ, {}, clear=True),
                patch.object(sys, "frozen", True, create=True),
            ):
                self.assertEqual("", configured_firebase_project_id())

            # Packaged bridge-build.json metadata acts as fallback when present in _MEIPASS.
            meipass_dir = root / "meipass"
            (meipass_dir / "nyrplay_bridge").mkdir(parents=True, exist_ok=True)
            (meipass_dir / "nyrplay_bridge" / "bridge-build.json").write_text(
                json.dumps({"firebaseProjectId": "nyrplay-prod-id", "buildId": "pkg-abcdef"}),
                encoding="utf-8",
            )
            with (
                patch.dict(os.environ, {}, clear=True),
                patch.object(sys, "frozen", True, create=True),
                patch.object(sys, "_MEIPASS", str(meipass_dir), create=True),
            ):
                self.assertEqual("nyrplay-prod-id", configured_firebase_project_id())

            with (
                patch.dict(os.environ, {"FIREBASE_PROJECT_ID": "nyrplay-override-id"}, clear=True),
                patch.object(sys, "frozen", True, create=True),
                patch.object(sys, "_MEIPASS", str(meipass_dir), create=True),
            ):
                self.assertEqual("nyrplay-override-id", configured_firebase_project_id())

    def test_email_verified_requires_strict_boolean_true(self) -> None:
        verifier, _ = self._verifier_with_jwks([{"keys": [self.jwk_1]}])

        for value, omit in [
            ("true", ()),
            (1, ()),
            (False, ()),
            (None, ("email_verified",)),
        ]:
            overrides = {} if omit else {"email_verified": value}
            token = self._sign_token(claims_override=overrides, omit_claims=omit)
            user = verifier.verify(token)
            self.assertFalse(user.email_verified)


if __name__ == "__main__":
    unittest.main()
