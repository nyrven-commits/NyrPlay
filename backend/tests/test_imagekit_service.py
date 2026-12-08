"""Unit tests for ImageKit avatar overwrite & old-file cleanup."""

from __future__ import annotations

import base64
import json
import os
import unittest
from unittest.mock import patch

from nyrplay_bridge.imagekit_service import ImageKitError, ImageKitService, PROFILE_FOLDER


class _FakeHttpResponse:
    def __init__(self, payload: bytes) -> None:
        self._payload = payload

    def read(self) -> bytes:
        return self._payload

    def __enter__(self) -> "_FakeHttpResponse":
        return self

    def __exit__(self, *_args: object) -> None:
        return None


class ImageKitServiceTests(unittest.TestCase):
    def test_upload_overwrites_per_uid_and_deletes_old_file_only_after_success(self) -> None:
        calls: list[tuple[str, str, bytes]] = []

        def fake_urlopen(request, timeout: int = 30):  # noqa: ANN001, ARG001
            method = request.get_method()
            body = request.data or b""
            calls.append((method, request.full_url, body))
            if method == "POST":
                return _FakeHttpResponse(
                    json.dumps(
                        {
                            "url": "https://ik.imagekit.io/nyrplay/NyrPlay/Photo_Profile/avatar_uid_1.png",
                            "fileId": "new_file_456",
                            "width": 128,
                            "height": 128,
                        }
                    ).encode("utf-8")
                )
            return _FakeHttpResponse(b"")

        sample_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")
        svc = ImageKitService()
        with (
            patch.dict(
                os.environ,
                {"IMAGEKIT_PUBLIC_KEY": "pub_test", "IMAGEKIT_PRIVATE_KEY": "priv_test"},
                clear=False,
            ),
            patch("nyrplay_bridge.imagekit_service.urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            res = svc.upload_avatar(
                f"data:image/png;base64,{sample_b64}",
                "photo.png",
                owner_uid="uid-1",
                old_file_id="old_file_123",
            )

        self.assertTrue(res["url"].startswith("https://ik.imagekit.io/nyrplay/"))
        self.assertIn("?v=", res["url"])
        self.assertEqual("new_file_456", res["fileId"])
        self.assertEqual(2, len(calls))
        # First call must be POST upload with deterministic filename and overwriteFile=true.
        post_method, post_url, post_body = calls[0]
        self.assertEqual("POST", post_method)
        self.assertIn("/files/upload", post_url)
        self.assertIn(f"{PROFILE_FOLDER}\r\n".encode(), post_body)
        self.assertIn(b"avatar_uid-1.png", post_body)
        self.assertIn(b'name="useUniqueFileName"\r\n\r\nfalse\r\n', post_body)
        self.assertIn(b'name="overwriteFile"\r\n\r\ntrue\r\n', post_body)
        # Second call deletes previous fileId.
        del_method, del_url, _ = calls[1]
        self.assertEqual("DELETE", del_method)
        self.assertTrue(del_url.endswith("/v1/files/old_file_123"))

    def test_failed_upload_never_deletes_old_file_and_blocks_crlf_mime(self) -> None:
        calls: list[str] = []

        def fail_upload(request, timeout: int = 30):  # noqa: ANN001, ARG001
            calls.append(request.get_method())
            raise RuntimeError("network error")

        sample_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")
        svc = ImageKitService()
        with (
            patch.dict(
                os.environ,
                {"IMAGEKIT_PUBLIC_KEY": "pub_test", "IMAGEKIT_PRIVATE_KEY": "priv_test"},
                clear=False,
            ),
            patch("nyrplay_bridge.imagekit_service.urllib.request.urlopen", side_effect=fail_upload),
        ):
            with self.assertRaises(ImageKitError):
                svc.upload_avatar(
                    f"data:image/png;base64,{sample_b64}",
                    "photo.png",
                    owner_uid="uid-1",
                    old_file_id="old_file_123",
                )
            with self.assertRaises(ImageKitError):
                svc.upload_avatar(
                    f"data:image/png\r\nX-Injected: bad;base64,{sample_b64}",
                    "photo.png",
                    owner_uid="uid-1",
                )

        # DELETE was never called because upload failed.
        self.assertEqual(["POST"], calls)


if __name__ == "__main__":
    unittest.main()
