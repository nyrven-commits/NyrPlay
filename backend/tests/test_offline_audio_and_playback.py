"""Tests for played-only local SQLite persistence, offline audio HTTP Range serving, and playback URL resolution."""

from __future__ import annotations

import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from nyrplay_bridge import config
from nyrplay_bridge.db import Database
from nyrplay_bridge.intelligence import RecommendationEngine
from nyrplay_bridge.main import BridgeServer, Handler, Services
from nyrplay_bridge.ytmusic_service import YTMusicService


class OfflineAudioAndPlaybackTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-offline-test-")
        self.root = Path(self._tmp.name)
        self.orig_data = config.DATA_DIR
        self.orig_db = config.DB_PATH
        self.orig_audio = config.AUDIO_CACHE_DIR
        self.orig_require_secret = config.REQUIRE_BRIDGE_SECRET
        self.orig_secret = config.BRIDGE_SECRET

        config.DATA_DIR = self.root
        config.DB_PATH = self.root / "nyrplay.db"
        config.AUDIO_CACHE_DIR = self.root / "audio_cache"
        config.AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        config.REQUIRE_BRIDGE_SECRET = False
        config.BRIDGE_SECRET = ""

    def tearDown(self) -> None:
        config.DATA_DIR = self.orig_data
        config.DB_PATH = self.orig_db
        config.AUDIO_CACHE_DIR = self.orig_audio
        config.REQUIRE_BRIDGE_SECRET = self.orig_require_secret
        config.BRIDGE_SECRET = self.orig_secret
        self._tmp.cleanup()

    def test_search_persists_only_filtered_tracks_without_duplicates_and_played_tracks_remain_isolated(self) -> None:
        db = Database(config.DB_PATH)
        engine = RecommendationEngine(db)
        ytm = YTMusicService(db, engine)

        fake_songs = [
            {
                "videoId": "vid_play_1",
                "title": "Flatline",
                "artists": [{"name": "Justin Bieber", "id": "UC_jb"}],
                "duration_seconds": 210,
                "views": "113M",
                "album": {"name": "Journals", "id": "alb_j1"},
            },
            {
                "videoId": "vid_spam_1",
                "title": "flatline edit",
                "artists": [{"name": "Random Uploader", "id": "UC_rand"}],
                "duration_seconds": 180,
                "views": "12K",
            },
            {
                "videoId": "vid_homonym_1",
                "title": "Flatline",
                "artists": [{"name": "Gus Dapperton", "id": "UC_gus"}],
                "duration_seconds": 252,
                "views": "29K",
            },
        ]
        with mock.patch.object(ytm, "_safe_search", side_effect=[fake_songs, [], [], []]):
            with mock.patch.object(ytm, "_related_radio_records", return_value=[]):
                search_res = ytm.search("Flatline", limit=10, expand=False, category="all", account_id="uid_1")

        self.assertEqual(1, len(search_res["tracks"]))
        self.assertEqual("vid_play_1", search_res["tracks"][0]["id"])
        self.assertEqual(1, search_res["newInSearch"])
        self.assertEqual(1, db.count_tracks())
        self.assertEqual(0, db.count_played_tracks("uid_1"))

        # Second search finds existing track -> does not duplicate/overwrite, still returns it!
        with mock.patch.object(ytm, "_safe_search", side_effect=[fake_songs, [], [], []]):
            with mock.patch.object(ytm, "_related_radio_records", return_value=[]):
                second_res = ytm.search("Flatline", limit=10, expand=False, category="all", account_id="uid_1")

        self.assertEqual(1, len(second_res["tracks"]))
        self.assertEqual("vid_play_1", second_res["tracks"][0]["id"])
        self.assertEqual(0, second_res["newInSearch"])
        self.assertEqual(1, db.count_tracks())

        with mock.patch.object(ytm, "ensure_offline_audio_async"):
            played = ytm.record_played_track("uid_1", search_res["tracks"][0])

        self.assertEqual("vid_play_1", played["id"])
        self.assertEqual(1, db.count_tracks())
        self.assertEqual(1, db.count_played_tracks("uid_1"))
        self.assertEqual(0, db.count_played_tracks("uid_2"))

    def test_hits_enforces_strict_one_track_per_artist_cap(self) -> None:
        db = Database(config.DB_PATH)
        engine = RecommendationEngine(db)
        ytm = YTMusicService(db, engine)

        fake_apple_feed = [
            {"name": f"Album Track {i}", "artistName": "Don Toliver", "releaseDate": "2026-01-01", "genres": [{"name": "Hip-Hop"}]}
            for i in range(1, 10)
        ] + [
            {"name": "Choosin Texas", "artistName": "Ella Langley", "releaseDate": "2026-01-01", "genres": [{"name": "Country"}]},
            {"name": "Blinding Lights", "artistName": "The Weeknd", "releaseDate": "2024-01-01", "genres": [{"name": "Pop"}]},
            {"name": "Flatline", "artistName": "Justin Bieber", "releaseDate": "2024-01-01", "genres": [{"name": "R&B"}]},
        ]

        def fake_resolve(item: dict) -> dict:
            name = item["name"]
            art = item["artistName"]
            vid = f"vid_{name.replace(' ', '_')}"
            return {
                "videoId": vid,
                "title": name,
                "artists": [{"name": art, "id": f"UC_{art.replace(' ', '_')}"}],
                "duration_seconds": 200,
                "year": "2026",
                "genre": "Pop",
            }

        with mock.patch.object(ytm, "_apple_chart", return_value=fake_apple_feed):
            with mock.patch.object(ytm, "_resolve_chart_song", side_effect=fake_resolve):
                tracks = ytm._hits_from_apple("US", limit=4)

        artists = [t["artist"] for t in tracks]
        self.assertEqual(4, len(tracks))
        self.assertEqual(1, artists.count("Don Toliver"))
        self.assertEqual(len(artists), len(set(artists)))

    def test_stream_prefers_non_hls_progressive_m4a_and_preserves_headers(self) -> None:
        db = Database(config.DB_PATH)
        engine = RecommendationEngine(db)
        ytm = YTMusicService(db, engine)

        fake_info = {
            "url": "https://manifest.googlevideo.com/playlist.m3u8",
            "ext": "mp4",
            "protocol": "m3u8_native",
            "formats": [
                {
                    "url": "https://manifest.googlevideo.com/playlist.m3u8",
                    "ext": "mp4",
                    "acodec": "mp4a.40.2",
                    "abr": 128,
                    "protocol": "m3u8_native",
                },
                {
                    "url": "https://rr1.googlevideo.com/direct-audio.m4a",
                    "ext": "m4a",
                    "acodec": "mp4a.40.2",
                    "abr": 160,
                    "protocol": "https",
                    "http_headers": {"User-Agent": "TestPlayer/1.0"},
                },
            ],
        }
        fake_ydl = mock.MagicMock()
        fake_ydl.__enter__.return_value.extract_info.return_value = fake_info

        with mock.patch("nyrplay_bridge.ytmusic_service.yt_dlp.YoutubeDL", return_value=fake_ydl):
            resolved = ytm.resolve_stream("vid_direct_1")

        self.assertEqual("https://rr1.googlevideo.com/direct-audio.m4a", resolved["url"])
        self.assertEqual("audio/mp4", resolved["mime"])
        self.assertEqual("TestPlayer/1.0", resolved["headers"]["User-Agent"])

    def test_offline_audio_cache_serves_http_206_range_without_network(self) -> None:
        services = Services()
        cached_file = config.AUDIO_CACHE_DIR / "vid_cached_1.m4a"
        payload = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        cached_file.write_bytes(payload)
        services.db.save_offline_audio("vid_cached_1", str(cached_file), "audio/mp4", len(payload))

        server = BridgeServer(("127.0.0.1", 0), Handler)
        server.services = services  # type: ignore[attr-defined]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            port = server.server_address[1]
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/api/stream/vid_cached_1", headers={"Range": "bytes=10-19"})
            resp = conn.getresponse()
            body = resp.read()
            self.assertEqual(206, resp.status)
            self.assertEqual(b"ABCDEFGHIJ", body)
            self.assertEqual(f"bytes 10-19/{len(payload)}", resp.getheader("Content-Range"))
            conn.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_stream_prefers_webm_opus_by_default_and_honors_m4a_format_override(self) -> None:
        db = Database(config.DB_PATH)
        engine = RecommendationEngine(db)
        ytm = YTMusicService(db, engine)

        fake_info = {
            "url": "https://rr1.googlevideo.com/direct-audio.m4a",
            "ext": "m4a",
            "protocol": "https",
            "formats": [
                {
                    "url": "https://rr1.googlevideo.com/direct-audio.m4a",
                    "ext": "m4a",
                    "acodec": "mp4a.40.2",
                    "vcodec": "none",
                    "abr": 129,
                    "protocol": "https",
                },
                {
                    "url": "https://rr2.googlevideo.com/direct-opus.webm",
                    "ext": "webm",
                    "acodec": "opus",
                    "vcodec": "none",
                    "abr": 140,
                    "protocol": "https",
                },
            ],
        }
        fake_ydl = mock.MagicMock()
        fake_ydl.__enter__.return_value.extract_info.return_value = fake_info

        with mock.patch("nyrplay_bridge.ytmusic_service.yt_dlp.YoutubeDL", return_value=fake_ydl):
            default_res = ytm.resolve_stream("vid_codec_1")
            self.assertEqual("https://rr2.googlevideo.com/direct-opus.webm", default_res["url"])
            self.assertEqual("audio/webm", default_res["mime"])

            m4a_res = ytm.resolve_stream("vid_codec_1", preferred_format="m4a")
            self.assertEqual("https://rr1.googlevideo.com/direct-audio.m4a", m4a_res["url"])
            self.assertEqual("audio/mp4", m4a_res["mime"])

    def test_stream_endpoint_returns_502_when_upstream_resolution_fails(self) -> None:
        services = Services()
        server = BridgeServer(("127.0.0.1", 0), Handler)
        server.services = services  # type: ignore[attr-defined]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            port = server.server_address[1]
            with mock.patch.object(
                services.music,
                "resolve_stream",
                side_effect=RuntimeError("Could not resolve audio stream: upstream down"),
            ):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("GET", "/api/stream/vid_missing")
                resp = conn.getresponse()
                payload = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(502, resp.status)
                self.assertEqual("stream_unavailable", payload.get("code"))
                conn.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
