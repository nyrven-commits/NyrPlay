"""Tests for strict music filtering and category classification."""

from __future__ import annotations

import unittest

from nyrplay_bridge import track_filter


class TrackFilterTests(unittest.TestCase):
    def test_rejects_unidentified_or_generic_artists(self) -> None:
        bad_cases = [
            {
                "videoId": "vid123456",
                "title": "Some Song",
                "artists": [{"name": "Unknown Artist", "id": "UC123"}],
                "duration_seconds": 200,
            },
            {
                "videoId": "vid123457",
                "title": "Some Song",
                "artists": [{"name": "Various Artists", "id": "UC124"}],
                "duration_seconds": 200,
            },
            {
                "videoId": "vid123458",
                "title": "Random Upload Without Channel ID",
                "artists": [{"name": "Random Person"}],  # Missing id
                "duration_seconds": 200,
            },
            {
                "videoId": "vid123459",
                "title": "Cool Song",
                "artists": [{"name": "Lyrics Channel Official", "id": "UC125"}],
                "duration_seconds": 200,
            },
        ]
        for item in bad_cases:
            self.assertIsNone(track_filter.validate_and_classify_track(item))

    def test_rejects_noise_edits_and_bad_durations(self) -> None:
        bad_titles = [
            "Flatline (Slowed + Reverb)",
            "Flatline Sped Up Version",
            "Flatline Karaoke Instrumental",
            "Flatline Nightcore Mix",
            "Flatline 10 Hours Loop",
            "Flatline Piano Cover by Fan",
            "flatline edit",
            "Flatline (TikTok Edit)",
        ]
        for title in bad_titles:
            self.assertIsNone(
                track_filter.validate_and_classify_track(
                    {
                        "videoId": "vid999999",
                        "title": title,
                        "artists": [{"name": "Justin Bieber", "id": "UC_jb"}],
                        "duration_seconds": 195,
                    }
                )
            )
        # Official radio edit should remain allowed.
        radio_edit = track_filter.validate_and_classify_track(
            {
                "videoId": "vid_radio_1",
                "title": "Flatline (Radio Edit)",
                "artists": [{"name": "Justin Bieber", "id": "UC_jb"}],
                "duration_seconds": 195,
            }
        )
        self.assertIsNotNone(radio_edit)
        # Too short (<45s) or too long (>600s)
        self.assertIsNone(
            track_filter.validate_and_classify_track(
                {
                    "videoId": "vidshort1",
                    "title": "Snippet",
                    "artists": [{"name": "Tulus", "id": "UC_tulus"}],
                    "duration_seconds": 22,
                }
            )
        )
        self.assertIsNone(
            track_filter.validate_and_classify_track(
                {
                    "videoId": "vidlong1",
                    "title": "Full Set",
                    "artists": [{"name": "Tulus", "id": "UC_tulus"}],
                    "duration_seconds": 1900,
                }
            )
        )

    def test_classifies_official_viral_indo_and_viral_barat(self) -> None:
        indo_item = {
            "videoId": "vid_indo_1",
            "title": "Hati-Hati di Jalan",
            "artists": [{"name": "Tulus", "id": "UC_tulus"}],
            "duration_seconds": 242,
        }
        indo = track_filter.validate_and_classify_track(indo_item, chart_country="ID")
        self.assertIsNotNone(indo)
        self.assertEqual(track_filter.CATEGORY_VIRAL_INDO, indo["category"])
        self.assertIn(track_filter.CATEGORY_OFFICIAL, indo["categories"])

        barat_item = {
            "videoId": "vid_us_1",
            "title": "Flatline",
            "artists": [{"name": "Justin Bieber", "id": "UC_jb"}],
            "duration_seconds": 212,
        }
        barat = track_filter.validate_and_classify_track(barat_item, chart_country="US")
        self.assertIsNotNone(barat)
        self.assertEqual(track_filter.CATEGORY_VIRAL_BARAT, barat["category"])
        self.assertTrue(track_filter.matches_category(barat["categories"], "Musik Viral Barat"))
        self.assertFalse(track_filter.matches_category(barat["categories"], "Musik Viral Indo"))
        self.assertTrue(track_filter.matches_category(barat["categories"], "Official Musik"))

    def test_parses_view_counts_and_blocks_spam_suggestions(self) -> None:
        self.assertEqual(113_000_000, track_filter.parse_view_count("113M"))
        self.assertEqual(1_200_000, track_filter.parse_view_count("1.2M"))
        self.assertEqual(136_000, track_filter.parse_view_count("136K"))
        self.assertEqual(56, track_filter.parse_view_count("56"))
        self.assertEqual(1_500_000_000, track_filter.parse_view_count("1.5B"))

        self.assertTrue(track_filter.is_clean_suggestion("flatline"))
        self.assertTrue(track_filter.is_clean_suggestion("flatline justin bieber"))
        self.assertTrue(track_filter.is_clean_suggestion("flatline exo"))
        self.assertFalse(track_filter.is_clean_suggestion("flatline slowed"))
        self.assertFalse(track_filter.is_clean_suggestion("flatline edit"))
        self.assertFalse(track_filter.is_clean_suggestion("flatline karaoke"))

    def test_curate_spotify_search_blocks_obscure_homonyms_and_expands_with_same_and_similar_artists(self) -> None:
        raw_records = [
            {"id": "jb_flatline", "title": "Flatline", "artist": "Justin Bieber", "artistId": "UC_jb", "views": 113_000_000, "durationSec": 220},
            {"id": "e80_flatline", "title": "Flatline", "artist": "Element Eighty", "artistId": "UC_e80", "views": 136_000, "durationSec": 210},
            {"id": "gus_flatline", "title": "Flatline", "artist": "Gus Dapperton", "artistId": "UC_gus", "views": 29_000, "durationSec": 252},
            {"id": "mr_flatline", "title": "Flatline", "artist": "Mike Rish", "artistId": "UC_mr", "views": 14_000, "durationSec": 230},
            {"id": "tce_flatline", "title": "Flatline", "artist": "Through Closed Eyes", "artistId": "UC_tce", "views": 56, "durationSec": 195},
        ]
        related_records = [
            {"id": "jb_confident", "title": "Confident (feat. Chance The Rapper)", "artist": "Justin Bieber", "artistId": "UC_jb", "durationSec": 249},
            {"id": "wk_one", "title": "One Of The Girls", "artist": "The Weeknd, JENNIE", "artistId": "UC_wk", "durationSec": 244},
            {"id": "rih_kiss", "title": "Kiss It Better", "artist": "Rihanna", "artistId": "UC_rih", "durationSec": 253},
            {"id": "jb_allthat", "title": "All That Matters", "artist": "Justin Bieber", "artistId": "UC_jb", "durationSec": 191},
        ]

        curated = track_filter.curate_spotify_search_results("flatline", raw_records, related_records, limit=10)
        ids = [r["id"] for r in curated]
        self.assertEqual("jb_flatline", ids[0])
        self.assertEqual("jb_confident", ids[1])
        for blocked_id in ("e80_flatline", "gus_flatline", "mr_flatline", "tce_flatline"):
            self.assertNotIn(blocked_id, ids)
        self.assertIn("wk_one", ids)
        self.assertIn("rih_kiss", ids)

        # If the user explicitly names another artist (e.g. "flatline gus dapperton"), allow it!
        explicit = track_filter.curate_spotify_search_results(
            "flatline gus dapperton",
            raw_records,
            [],
            limit=5,
        )
        self.assertTrue(any(r["id"] == "gus_flatline" for r in explicit))

    def test_curate_search_artists_blocks_obscure_homonyms_and_puts_canonical_first(self) -> None:
        raw_artists = [
            {"browseId": "UC_fl1", "artist": "Flatline", "subscribers": "1.2K"},
            {"browseId": "UC_jb", "artist": "Justin Bieber", "subscribers": "74M"},
            {"browseId": "UC_fl2", "artist": "Flatline Nizzy", "subscribers": "420"},
            {"browseId": "UC_fl3", "artist": "Flatline Franko", "subscribers": "150"},
        ]
        curated_tracks = [
            {"id": "jb_flatline", "title": "Flatline", "artist": "Justin Bieber", "artistId": "UC_jb", "views": 113_000_000},
            {"id": "wk_one", "title": "One Of The Girls", "artist": "The Weeknd, JENNIE", "artistId": "UC_wk", "views": 95_000_000},
        ]
        artists = track_filter.curate_search_artists("flatline", raw_artists, curated_tracks, limit=6)
        names = [a["name"] for a in artists]
        self.assertEqual("Justin Bieber", names[0])
        self.assertIn("The Weeknd", names)
        for bad in ("Flatline", "Flatline Nizzy", "Flatline Franko"):
            self.assertNotIn(bad, names)


if __name__ == "__main__":
    unittest.main()
