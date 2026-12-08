"""Unit tests for the NyrPlay Python Bridge OTP verification service."""

from __future__ import annotations

import json
import os
import socket
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

from nyrplay_bridge.otp_service import (
    MAX_RESPONSE_BYTES,
    OtpError,
    OtpService,
    _SafeRedirectHandler,
    configured_otp_url,
    is_otp_url,
)

VALID_URL = "https://script.google.com/macros/s/AKfycbTestDeployment123/exec"


class _FakeResponse:
    def __init__(self, body: bytes, status: int = 200) -> None:
        self._body = body
        self.status = status

    def read(self, limit: int = -1) -> bytes:
        if limit >= 0:
            return self._body[:limit]
        return self._body

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        return None


class _FakeOpener:
    def __init__(self, responder) -> None:
        self._responder = responder
        self.requests: list[tuple[urllib.request.Request, float]] = []

    def open(self, request: urllib.request.Request, timeout: float = 0.0):
        self.requests.append((request, timeout))
        return self._responder(request, timeout)


class OtpServiceTests(unittest.TestCase):
    def test_is_otp_url_accepts_only_strict_https_apps_script_exec_urls(self) -> None:
        self.assertTrue(is_otp_url(VALID_URL))
        self.assertFalse(is_otp_url(""))
        self.assertFalse(is_otp_url("http://script.google.com/macros/s/AKfycbTest/exec"))
        self.assertFalse(is_otp_url("https://evil.example/macros/s/AKfycbTest/exec"))
        self.assertFalse(is_otp_url("https://user@script.google.com/macros/s/AKfycbTest/exec"))
        self.assertFalse(is_otp_url("https://script.google.com:8443/macros/s/AKfycbTest/exec"))
        self.assertFalse(is_otp_url("https://script.google.com/macros/s/AKfycbTest/exec?x=1"))
        self.assertFalse(is_otp_url("https://script.google.com/macros/s/AKfycbTest/exec#frag"))
        self.assertFalse(is_otp_url("https://script.google.com/macros/s//exec"))
        self.assertFalse(is_otp_url("https://script.google.com/macros/s/a/b/exec"))

    def test_configured_otp_url_respects_env_and_dotenv_precedence(self) -> None:
        with tempfile.TemporaryDirectory(prefix="nyrplay-otp-env-") as tmp:
            root = Path(tmp)
            env_local = root / ".env.local"
            env_file = root / ".env"
            env_file.write_text(f'VITE_NYRPLAY_OTP_URL="{VALID_URL}"\n', encoding="utf-8")
            env_local.write_text(
                'NYRPLAY_OTP_URL="https://script.google.com/macros/s/LocalWin/exec"\n',
                encoding="utf-8",
            )

            with patch.dict(os.environ, {}, clear=True):
                self.assertEqual(
                    "https://script.google.com/macros/s/LocalWin/exec",
                    configured_otp_url([env_local, env_file]),
                )

            with patch.dict(
                os.environ,
                {"VITE_NYRPLAY_OTP_URL": "https://script.google.com/macros/s/EnvVite/exec"},
                clear=True,
            ):
                self.assertEqual(
                    "https://script.google.com/macros/s/EnvVite/exec",
                    configured_otp_url([env_local, env_file]),
                )

        with patch.dict(
            os.environ,
            {
                "NYRPLAY_OTP_URL": "https://script.google.com/macros/s/EnvBridge/exec",
                "VITE_NYRPLAY_OTP_URL": "https://script.google.com/macros/s/EnvVite/exec",
            },
            clear=True,
        ):
            self.assertEqual(
                "https://script.google.com/macros/s/EnvBridge/exec",
                configured_otp_url([env_local, env_file]),
            )

    def test_configured_otp_url_uses_packaged_metadata_fallback_when_frozen(self) -> None:
        with tempfile.TemporaryDirectory(prefix="nyrplay-otp-pkg-") as tmp:
            meta_dir = Path(tmp) / "nyrplay_bridge"
            meta_dir.mkdir(parents=True, exist_ok=True)
            (meta_dir / "bridge-build.json").write_text(
                json.dumps({"otpUrl": VALID_URL, "buildId": "pkg-1234567890abcdef"}),
                encoding="utf-8",
            )
            with (
                patch.dict(os.environ, {}, clear=True),
                patch.object(sys, "frozen", True, create=True),
                patch.object(sys, "_MEIPASS", tmp, create=True),
            ):
                self.assertEqual(VALID_URL, configured_otp_url())

            # Real process environment still overrides packaged metadata.
            override_url = "https://script.google.com/macros/s/OverrideExec123/exec"
            with (
                patch.dict(os.environ, {"NYRPLAY_OTP_URL": override_url}, clear=True),
                patch.object(sys, "frozen", True, create=True),
                patch.object(sys, "_MEIPASS", tmp, create=True),
            ):
                self.assertEqual(override_url, configured_otp_url())

    def test_verify_succeeds_only_on_explicit_boolean_ok_true(self) -> None:
        opener = _FakeOpener(lambda _req, _t: _FakeResponse(b'{"ok": true, "message": "Code verified."}'))
        service = OtpService(url=VALID_URL, opener=opener)

        self.assertTrue(service.verify("user@example.com", "register", "123456"))
        req, timeout = opener.requests[0]
        self.assertEqual(12.0, timeout)
        self.assertEqual("POST", req.get_method())
        sent = json.loads(req.data.decode("utf-8"))
        self.assertEqual(
            {"action": "verify", "email": "user@example.com", "purpose": "register", "code": "123456"},
            sent,
        )

        for ambiguous in (b'{"ok": "true"}', b'{"ok": 1}', b'{}'):
            bad_opener = _FakeOpener(lambda _req, _t, body=ambiguous: _FakeResponse(body))
            bad_service = OtpService(url=VALID_URL, opener=bad_opener)
            with self.assertRaises(OtpError) as caught:
                bad_service.verify("user@example.com", "login", "123456")
            self.assertEqual(400, caught.exception.status)

    def test_verify_validates_purpose_configuration_and_code_format(self) -> None:
        opener = _FakeOpener(lambda _req, _t: _FakeResponse(b'{"ok": true}'))
        service = OtpService(url=VALID_URL, opener=opener)

        with self.assertRaises(OtpError) as bad_purpose:
            service.verify("user@example.com", "reset", "123456")
        self.assertEqual(500, bad_purpose.exception.status)
        self.assertEqual("invalid_purpose", bad_purpose.exception.kind)

        with self.assertRaises(OtpError) as bad_code:
            service.verify("user@example.com", "login", "12345")
        self.assertEqual(400, bad_code.exception.status)
        self.assertEqual("invalid_code", bad_code.exception.kind)

        unconfigured = OtpService(url="", opener=opener)
        with self.assertRaises(OtpError) as no_url:
            unconfigured.verify("user@example.com", "login", "123456")
        self.assertEqual(503, no_url.exception.status)
        self.assertEqual("not_configured", no_url.exception.kind)
        self.assertEqual([], opener.requests)

    def test_verify_handles_timeout_and_network_errors(self) -> None:
        def raise_timeout(_req, _t):
            raise TimeoutError("timed out")

        timeout_svc = OtpService(url=VALID_URL, opener=_FakeOpener(raise_timeout))
        with self.assertRaises(OtpError) as caught_timeout:
            timeout_svc.verify("user@example.com", "login", "123456")
        self.assertEqual(504, caught_timeout.exception.status)
        self.assertEqual("upstream_timeout", caught_timeout.exception.kind)

        def raise_url_timeout(_req, _t):
            raise urllib.error.URLError(socket.timeout("timed out"))

        url_timeout_svc = OtpService(url=VALID_URL, opener=_FakeOpener(raise_url_timeout))
        with self.assertRaises(OtpError) as caught_url_timeout:
            url_timeout_svc.verify("user@example.com", "login", "123456")
        self.assertEqual(504, caught_url_timeout.exception.status)
        self.assertEqual("upstream_timeout", caught_url_timeout.exception.kind)

        def raise_network(_req, _t):
            raise urllib.error.URLError("dns failure")

        net_svc = OtpService(url=VALID_URL, opener=_FakeOpener(raise_network))
        with self.assertRaises(OtpError) as caught_net:
            net_svc.verify("user@example.com", "login", "123456")
        self.assertEqual(503, caught_net.exception.status)
        self.assertEqual("upstream_error", caught_net.exception.kind)

    def test_verify_rejects_malformed_oversized_and_sanitizes_internal_errors(self) -> None:
        oversized = _FakeOpener(lambda _req, _t: _FakeResponse(b"x" * (MAX_RESPONSE_BYTES + 1)))
        with self.assertRaises(OtpError) as caught_big:
            OtpService(url=VALID_URL, opener=oversized).verify("u@example.com", "login", "123456")
        self.assertEqual(502, caught_big.exception.status)

        malformed = _FakeOpener(lambda _req, _t: _FakeResponse(b"<html>not json</html>"))
        with self.assertRaises(OtpError) as caught_json:
            OtpService(url=VALID_URL, opener=malformed).verify("u@example.com", "login", "123456")
        self.assertEqual(502, caught_json.exception.status)

        non_dict = _FakeOpener(lambda _req, _t: _FakeResponse(b'["ok"]'))
        with self.assertRaises(OtpError) as caught_type:
            OtpService(url=VALID_URL, opener=non_dict).verify("u@example.com", "login", "123456")
        self.assertEqual(502, caught_type.exception.status)

        http_err = _FakeOpener(
            lambda _req, _t: (_ for _ in ()).throw(
                urllib.error.HTTPError(VALID_URL, 500, "err", {}, None)
            )
        )
        with self.assertRaises(OtpError) as caught_http:
            OtpService(url=VALID_URL, opener=http_err).verify("u@example.com", "login", "123456")
        self.assertEqual(502, caught_http.exception.status)

        leaked_internal = _FakeOpener(
            lambda _req, _t: _FakeResponse(
                b'{"ok": false, "message": "OTP service error: internal stack trace"}'
            )
        )
        with self.assertRaises(OtpError) as caught_internal:
            OtpService(url=VALID_URL, opener=leaked_internal).verify(
                "u@example.com", "login", "123456"
            )
        self.assertEqual(502, caught_internal.exception.status)
        self.assertNotIn("stack trace", str(caught_internal.exception))

    def test_redirect_handler_allows_google_apps_script_and_blocks_untrusted_targets(self) -> None:
        handler = _SafeRedirectHandler()
        req = urllib.request.Request(VALID_URL, data=b"{}", method="POST")

        allowed = handler.redirect_request(
            req,
            None,
            302,
            "Found",
            {},
            "https://script.googleusercontent.com/macros/echo?user_content_key=abc",
        )
        self.assertIsNotNone(allowed)

        for bad_target in (
            "http://script.googleusercontent.com/macros/echo",
            "https://evil.example.com/steal",
            "https://user@script.googleusercontent.com/macros/echo",
            "https://script.googleusercontent.com:8443/macros/echo",
        ):
            with self.assertRaises(OtpError) as caught:
                handler.redirect_request(req, None, 302, "Found", {}, bad_target)
            self.assertEqual(502, caught.exception.status)


if __name__ == "__main__":
    unittest.main()
