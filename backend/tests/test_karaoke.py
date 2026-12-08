import tempfile
import unittest
from pathlib import Path

import numpy as np

from nyrplay_bridge.karaoke_service import (
    KaraokeCancelledError,
    KaraokeService,
    istft_stereo,
    separate_with_mdx_onnx,
    separate_with_stft_soft_mask,
    stft_stereo,
)


class _DummyMusicService:
    def get_offline_audio_file(self, _video_id: str):
        return None


class KaraokeStftTests(unittest.TestCase):
    def test_stft_istft_roundtrip_reconstruction(self) -> None:
        sr = 44100
        t = np.linspace(0, 1.0, sr, endpoint=False, dtype=np.float32)
        left = 0.4 * np.sin(2 * np.pi * 440 * t) + 0.25 * np.sin(2 * np.pi * 110 * t)
        right = 0.4 * np.cos(2 * np.pi * 330 * t) + 0.25 * np.sin(2 * np.pi * 110 * t)
        stereo = np.stack([left, right], axis=0).astype(np.float32)

        spec = stft_stereo(stereo, n_fft=2048, hop=512)
        recon = istft_stereo(spec, n_fft=2048, hop=512, target_len=stereo.shape[1])

        max_err = float(np.max(np.abs(recon[:, 1024:-1024] - stereo[:, 1024:-1024])))
        self.assertLess(max_err, 1e-4)

    def test_stft_soft_mask_attenuates_center_vocals_and_keeps_instruments_and_bass(self) -> None:
        sr = 44100
        t = np.linspace(0, 1.2, int(sr * 1.2), endpoint=False, dtype=np.float32)
        bass = 0.35 * np.sin(2 * np.pi * 80 * t)
        center_vocal = 0.45 * np.sin(2 * np.pi * 1100 * t)
        panned_inst_l = 0.32 * np.sin(2 * np.pi * 523.25 * t)
        panned_inst_r = 0.32 * np.cos(2 * np.pi * 659.25 * t)

        stereo = np.stack(
            [bass + center_vocal + panned_inst_l, bass + center_vocal + panned_inst_r],
            axis=0,
        ).astype(np.float32)

        sep = separate_with_stft_soft_mask(stereo, sr=sr)
        self.assertEqual(sep.shape, stereo.shape)

        # Verify RMS loudness does not collapse compared to original mix
        in_rms = float(np.sqrt(np.mean(stereo ** 2)))
        out_rms = float(np.sqrt(np.mean(sep ** 2)))
        self.assertGreater(out_rms, in_rms * 0.75)

        # Measure energy at 1100 Hz (center vocal) vs 80 Hz (bass) in mid slice
        mid_mono = (sep[0, 8192:-8192] + sep[1, 8192:-8192]) * 0.5
        orig_mid_mono = (stereo[0, 8192:-8192] + stereo[1, 8192:-8192]) * 0.5
        freqs = np.fft.rfftfreq(mid_mono.size, 1.0 / sr)
        orig_fft = np.abs(np.fft.rfft(orig_mid_mono))
        sep_fft = np.abs(np.fft.rfft(mid_mono))

        vocal_idx = int(np.argmin(np.abs(freqs - 1100)))
        bass_idx = int(np.argmin(np.abs(freqs - 80)))
        self.assertLess(sep_fft[vocal_idx], orig_fft[vocal_idx] * 0.35)
        self.assertGreater(sep_fft[bass_idx], orig_fft[bass_idx] * 0.85)

    def test_stft_soft_mask_handles_mono_track_without_silence(self) -> None:
        sr = 44100
        t = np.linspace(0, 1.0, sr, endpoint=False, dtype=np.float32)
        mono = 0.4 * np.sin(2 * np.pi * 120 * t) + 0.35 * np.sin(2 * np.pi * 1000 * t)
        stereo = np.stack([mono, mono], axis=0).astype(np.float32)

        sep = separate_with_stft_soft_mask(stereo, sr=sr)
        out_rms = float(np.sqrt(np.mean(sep ** 2)))
        self.assertGreater(out_rms, 0.2)

    def test_karaoke_service_reports_cached_stem_immediately(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            svc = KaraokeService(_DummyMusicService(), Path(tmp))
            stem = svc.cache_dir / "abc123.webm"
            stem.write_bytes(b"OggS" + b"\x00" * 4096)

            status = svc.get_status("abc123")
            self.assertEqual(status["status"], "ready")
            self.assertEqual(status["progress"], 100)
            self.assertEqual(status["streamUrl"], "/api/karaoke/stream/abc123")

            prep = svc.prepare("abc123")
            self.assertEqual(prep["status"], "ready")
            self.assertIsNotNone(svc.get_cached_stem_path("abc123"))

    def test_karaoke_opt_in_model_lifecycle_blocks_silent_download(self) -> None:
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as tmp:
            svc = KaraokeService(_DummyMusicService(), Path(tmp))

            # Before download: prepare returns model_required and never starts downloading
            status_before = svc.get_model_status()
            self.assertFalse(status_before["installed"])
            self.assertEqual(status_before["status"], "not_installed")

            prep_uninstalled = svc.prepare("xyz999")
            self.assertEqual(prep_uninstalled["status"], "model_required")
            self.assertFalse(prep_uninstalled["modelInstalled"])

            # Create a test model file and verify detection & deletion
            svc.model_path.write_bytes(b"ONNX" + b"\x00" * 2048)
            with patch("nyrplay_bridge.karaoke_service.MIN_MODEL_BYTES", 1024):
                status_installed = svc.get_model_status()
                self.assertTrue(status_installed["installed"])
                self.assertEqual(status_installed["status"], "installed")

            deleted = svc.delete_model()
            self.assertFalse(deleted["installed"])
            self.assertFalse(svc.model_path.exists())

    def test_karaoke_cancellation_stops_active_separation_and_resets_state(self) -> None:
        import threading

        cancel_evt = threading.Event()
        cancel_evt.set()
        fake_session = type(
            "_DummySession",
            (),
            {
                "get_inputs": lambda _self: [
                    type("_Meta", (), {"name": "input", "shape": [1, 4, 3072, 256]})()
                ],
                "run": lambda *_a, **_kw: (_ for _ in ()).throw(AssertionError("should not run when cancelled")),
            },
        )()
        audio = np.zeros((2, 44100), dtype=np.float32)
        with self.assertRaises(KaraokeCancelledError):
            separate_with_mdx_onnx(audio, fake_session, cancel_event=cancel_evt)

        with tempfile.TemporaryDirectory() as tmp:
            svc = KaraokeService(_DummyMusicService(), Path(tmp))
            evt = threading.Event()
            svc._active_cancel = evt
            svc._active_video_id = "vid1"
            svc._jobs["vid1"] = {"videoId": "vid1", "status": "processing", "progress": 25}

            res = svc.cancel("vid1")
            self.assertTrue(res["ok"])
            self.assertEqual(res["cancelled"], "vid1")
            self.assertTrue(evt.is_set())
            self.assertEqual(svc._jobs["vid1"]["status"], "idle")
            self.assertIsNone(svc._active_video_id)
            svc.cancel_all()

    def test_karaoke_library_max_one_busy_guard_and_delete_stem(self) -> None:
        import threading
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as tmp:
            svc = KaraokeService(_DummyMusicService(), Path(tmp))
            stem_a = svc.cache_dir / "trackA.webm"
            stem_a.write_bytes(b"OggS" + b"\x00" * 4096)

            lib = svc.list_processed_tracks()
            self.assertEqual(lib["readyIds"], ["trackA"])
            self.assertEqual(len(lib["items"]), 1)

            # Enforce strict max-1 processing: second song returns 'busy' instead of stacking
            svc.model_path.write_bytes(b"ONNX" + b"\x00" * 2048)
            with patch("nyrplay_bridge.karaoke_service.MIN_MODEL_BYTES", 1024):
                svc._active_video_id = "trackB"
                svc._active_cancel = threading.Event()
                res = svc.prepare("trackC")
                self.assertEqual(res["status"], "busy")
                self.assertEqual(res["activeVideoId"], "trackB")

            del_res = svc.delete_stem("trackA")
            self.assertTrue(del_res["ok"])
            self.assertEqual(del_res["readyIds"], [])
            self.assertFalse(stem_a.exists())


if __name__ == "__main__":
    unittest.main()
