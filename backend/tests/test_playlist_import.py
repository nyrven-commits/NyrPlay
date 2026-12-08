"""Unit tests for lossless YouTube Music & Spotify playlist import."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from nyrplay_bridge.db import Database
from nyrplay_bridge.intelligence import RecommendationEngine
from nyrplay_bridge.ytmusic_service import YTMusicService


class PlaylistImportTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-import-test-")
        self.db_path = Path(self._tmp.name) / "nyrplay.db"
        self.db = Database(self.db_path)
        self.engine = RecommendationEngine(self.db)
        self.service = YTMusicService(self.db, self.engine)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_spotify_url_detection_and_id_extraction(self) -> None:
        url = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123"
        self.assertTrue(self.service.is_spotify_playlist_url(url))
        self.assertEqual(
            self.service.extract_spotify_playlist_id(url),
            "37i9dQZF1DXcBWIGoYBM5M",
        )
        self.assertEqual(
            self.service.extract_spotify_playlist_id("spotify:playlist:1234567890ABCD"),
            "1234567890ABCD",
        )
        self.assertFalse(
            self.service.is_spotify_playlist_url("https://music.youtube.com/playlist?list=PL1234567890")
        )

    def test_parse_spotify_embed_html_preserves_metadata_and_empty_cover(self) -> None:
        next_data = {
            "props": {
                "pageProps": {
                    "state": {
                        "data": {
                            "entity": {
                                "name": "Late Night Coding Mix",
                                "subtitle": "Nyrven",
                                "trackList": [
                                    {"title": "About You", "subtitle": "The 1975", "duration": 326000},
                                    {"title": "Multo", "subtitle": "Cup of Joe", "duration": 238000},
                                ],
                            }
                        }
                    }
                }
            }
        }
        html_doc = f'<html><head><script id="__NEXT_DATA__" type="application/json">{json.dumps(next_data)}</script></head></html>'
        parsed = self.service.parse_spotify_embed_playlist(html_doc, "sp1234567890")
        self.assertEqual(parsed["title"], "Late Night Coding Mix")
        self.assertEqual(parsed["author"], "Nyrven")
        self.assertEqual(parsed["cover"], "")
        self.assertEqual([t["title"] for t in parsed["tracks"]], ["About You", "Multo"])

    def test_spotify_candidate_scoring_prefers_exact_match_over_remix(self) -> None:
        original = {
            "videoId": "orig1111111",
            "title": "About You",
            "artists": [{"name": "The 1975"}],
            "duration_seconds": 326,
            "resultType": "song",
        }
        slowed_remix = {
            "videoId": "remx2222222",
            "title": "About You (Slowed + Reverb)",
            "artists": [{"name": "The 1975"}],
            "duration_seconds": 380,
            "resultType": "song",
        }
        s_orig = self.service._score_spotify_candidate("About You", "The 1975", 326000, original)
        s_remix = self.service._score_spotify_candidate("About You", "The 1975", 326000, slowed_remix)
        self.assertGreater(s_orig, s_remix)

    def test_preserve_exact_id_prevents_dedupe_swap_and_keeps_all_ytm_playlist_tracks(self) -> None:
        # Pre-seed a track with the same normalized title & artist but different videoId
        self.db.upsert_track(
            {
                "id": "old_vid_000",
                "videoId": "old_vid_000",
                "title": "Intro Track",
                "artist": "Indie Artist",
                "durationSec": 210,
                "cover": "",
            }
        )

        fake_playlist = {
            "title": "My Exact YTM Playlist",
            "author": {"name": "Nyrven"},
            "thumbnails": [],
            "tracks": [
                {
                    "videoId": "new_vid_111",
                    "title": "Intro Track",
                    "artists": [{"name": "Indie Artist", "id": None}],
                    "duration_seconds": 210,
                },
                {
                    "videoId": "inst_vid_222",
                    "title": "Interlude (Instrumental)",
                    "artists": [{"name": "Indie Artist", "id": None}],
                    "duration_seconds": 38,
                },
            ],
        }

        fake_yt = mock.MagicMock()
        fake_yt.get_playlist.return_value = fake_playlist
        with mock.patch.object(self.service, "_yt", return_value=fake_yt):
            out = self.service.import_playlist("https://music.youtube.com/playlist?list=PLexact1234567890")

        self.assertEqual(out["playlist"]["title"], "My Exact YTM Playlist")
        self.assertEqual(out["playlist"]["cover"], "")
        self.assertEqual([t["id"] for t in out["tracks"]], ["new_vid_111", "inst_vid_222"])
        self.assertEqual(len(out["tracks"]), 2)


if __name__ == "__main__":
    unittest.main()
