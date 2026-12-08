"""Tests for strict per-account recommendation isolation, cloud sync, and silent AI."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from nyrplay_bridge.ai_recommender import SilentAIAdvisor
from nyrplay_bridge.db import Database
from nyrplay_bridge.intelligence import RecommendationEngine


class PerAccountIntelligenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-intel-test-")
        self.db = Database(Path(self._tmp.name) / "nyrplay.db")
        self.advisor = SilentAIAdvisor()
        self.engine = RecommendationEngine(self.db, ai_advisor=self.advisor)

        sample_tracks = [
            {
                "id": "trk_indo_1",
                "videoId": "trk_indo_1",
                "title": "Hati Hati di Jalan",
                "artist": "Tulus",
                "artistId": "UC_tulus",
                "genre": "Indonesian Pop",
                "category": "Musik Viral Indo",
            },
            {
                "id": "trk_indo_2",
                "videoId": "trk_indo_2",
                "title": "Monokrom",
                "artist": "Tulus",
                "artistId": "UC_tulus",
                "genre": "Indonesian Pop",
                "category": "Musik Viral Indo",
            },
            {
                "id": "trk_barat_1",
                "videoId": "trk_barat_1",
                "title": "Blinding Lights",
                "artist": "The Weeknd",
                "artistId": "UC_weeknd",
                "genre": "Synthwave",
                "category": "Musik Viral Barat",
            },
            {
                "id": "trk_barat_2",
                "videoId": "trk_barat_2",
                "title": "Starboy",
                "artist": "The Weeknd",
                "artistId": "UC_weeknd",
                "genre": "Synthwave",
                "category": "Musik Viral Barat",
            },
        ]
        for tr in sample_tracks:
            self.db.upsert_track(tr)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_account_one_and_account_two_tastes_stay_strictly_isolated(self) -> None:
        # Account 1 listens to Indonesian Pop (Tulus)
        self.engine.record("trk_indo_1", "like", account_id="uid_account_1")
        self.engine.record("trk_indo_1", "complete", account_id="uid_account_1")

        # Account 2 listens to Synthwave (The Weeknd) and skips Tulus
        self.engine.record("trk_barat_1", "like", account_id="uid_account_2")
        self.engine.record("trk_barat_1", "complete", account_id="uid_account_2")
        self.engine.record(
            "trk_indo_1",
            "skip",
            position_sec=8,
            duration_sec=220,
            account_id="uid_account_2",
        )

        with mock.patch.object(self.advisor, "schedule_background_rerank"):
            rec_1 = self.engine.recommend(limit=4, account_id="uid_account_1")
            rec_2 = self.engine.recommend(limit=4, account_id="uid_account_2")

        top_1 = rec_1[0]["trackId"]
        top_2 = rec_2[0]["trackId"]
        self.assertIn(top_1, ("trk_indo_1", "trk_indo_2"))
        self.assertIn(top_2, ("trk_barat_1", "trk_barat_2"))

        ins_1 = self.engine.insights(account_id="uid_account_1")
        ins_2 = self.engine.insights(account_id="uid_account_2")
        self.assertEqual("personalized", ins_1["recommendationMode"])
        self.assertEqual(2, ins_1["interactionCount"])
        self.assertEqual(3, ins_2["interactionCount"])

    def test_cloud_taste_sync_hydrates_new_device_without_local_history(self) -> None:
        self.engine.sync_cloud_taste(
            "uid_device_b",
            {
                "topArtists": ["The Weeknd"],
                "topGenres": ["Synthwave"],
                "artistWeights": {"The Weeknd": 4.5},
                "genreWeights": {"Synthwave": 3.2},
                "vibe": "Late Night Synth",
            },
        )
        with mock.patch.object(self.advisor, "schedule_background_rerank"):
            recs = self.engine.recommend(limit=4, account_id="uid_device_b")
        self.assertTrue(any(r["trackId"].startswith("trk_barat_") for r in recs[:2]))

    def test_silent_ai_failover_between_gemini_and_nvidia_never_raises(self) -> None:
        candidates = [
            {"id": "trk_indo_1", "title": "Hati Hati di Jalan", "artist": "Tulus", "genre": "Pop", "category": "Musik Viral Indo"},
            {"id": "trk_barat_1", "title": "Blinding Lights", "artist": "The Weeknd", "genre": "Synthwave", "category": "Musik Viral Barat"},
        ]
        # Primary Gemini fails, fallback Nvidia succeeds
        with mock.patch("nyrplay_bridge.ai_recommender._credential", return_value="dummy-key"):
            with mock.patch.object(self.advisor, "_call_gemini", side_effect=RuntimeError("timeout")):
                with mock.patch.object(
                    self.advisor,
                    "_call_nvidia",
                    return_value={
                        "rankedIds": ["trk_barat_1", "hallucinated_id", "trk_indo_1"],
                        "inferredMoods": ["energetic"],
                        "inferredGenres": ["synthwave"],
                    },
                ):
                    result = self.advisor.rerank_and_enrich("uid_1", {}, candidates, limit=4)
        self.assertIsNotNone(result)
        self.assertEqual(["trk_barat_1", "trk_indo_1"], result["rankedIds"])

        # Both providers fail -> silently returns None without raising
        with mock.patch("nyrplay_bridge.ai_recommender._credential", return_value="dummy-key"):
            with mock.patch.object(self.advisor, "_call_gemini", side_effect=RuntimeError("down")):
                with mock.patch.object(self.advisor, "_call_nvidia", side_effect=RuntimeError("down")):
                    failed = self.advisor.rerank_and_enrich("uid_2", {}, candidates, limit=4)
        self.assertIsNone(failed)

    def test_30s_skip_rule_collaborative_signal_and_artist_diversity_cap(self) -> None:
        extra_tracks = [
            {
                "id": "trk_pop_3",
                "videoId": "trk_pop_3",
                "title": "Confident",
                "artist": "Justin Bieber",
                "artistId": "UC_jb",
                "genre": "Pop",
                "category": "Official Musik",
            },
            {
                "id": "trk_pop_4",
                "videoId": "trk_pop_4",
                "title": "Attention",
                "artist": "Charlie Puth",
                "artistId": "UC_cp",
                "genre": "Pop",
                "category": "Official Musik",
            },
            {
                "id": "trk_pop_5",
                "videoId": "trk_pop_5",
                "title": "Hey Daddy",
                "artist": "Usher",
                "artistId": "UC_usher",
                "genre": "R&B",
                "category": "Official Musik",
            },
            {
                "id": "trk_pop_6",
                "videoId": "trk_pop_6",
                "title": "Kiss It Better",
                "artist": "Rihanna",
                "artistId": "UC_rih",
                "genre": "R&B",
                "category": "Official Musik",
            },
        ]
        for tr in extra_tracks:
            self.db.upsert_track(tr)

        # Early skip (< 30s) penalizes Justin Bieber strongly for uid_30s
        skip_rec = self.engine.record(
            "trk_pop_3", "skip", position_sec=12, duration_sec=200, account_id="uid_30s"
        )
        self.assertGreaterEqual(skip_rec["weight"], 1.5)

        # Recommend with collaborative seed boosting Attention (Charlie Puth) and Hey Daddy (Usher)
        with mock.patch.object(self.advisor, "schedule_background_rerank"):
            recs = self.engine.recommend(
                limit=5,
                account_id="uid_30s",
                collab_ids={"trk_pop_4", "trk_pop_5"},
            )
        rec_ids = [r["trackId"] for r in recs]
        self.assertIn("trk_pop_4", rec_ids)
        self.assertNotIn("trk_pop_3", rec_ids)
        # Strict artist diversity cap = 1 when 5+ unique artists are in the pool
        all_rows = {row["id"]: row for row in self.db.list_tracks(limit=20)}
        chosen_artists = [all_rows[tid]["artist"] for tid in rec_ids if tid in all_rows]
        self.assertEqual(5, len(chosen_artists))
        self.assertEqual(len(chosen_artists), len(set(chosen_artists)))


if __name__ == "__main__":
    unittest.main()
