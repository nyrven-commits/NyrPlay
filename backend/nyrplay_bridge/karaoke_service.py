"""AI Source Separation & STFT Spectral Masking service for NyrPlay Karaoke Mode.

Pipeline:
1. Checks cached instrumental stem at ``DATA_DIR/karaoke_cache/<video_id>.webm``.
2. Obtains source audio (local offline cache first, otherwise resolved upstream URL).
3. Decodes stereo float32 PCM (44.1 kHz) via ``ffmpeg``.
4. Separates vocals cleanly from instruments using:
   - **Primary (Deep Learning):** MDX-Net U-Net ONNX (``UVR-MDX-NET-Inst_HQ_3.onnx``)
     downloaded lazily into ``DATA_DIR/models/`` and executed via ``onnxruntime``.
   - **Fallback (Zero-Model STFT):** High-resolution 2048-pt Hann-windowed Overlap-Add
     STFT Time-Frequency Soft-Masking with center-coherence suppression, bass preservation,
     mono-track safety, and RMS loudness compensation.
5. Reconstructs stereo waveform via iSTFT, encodes to Opus/WebM via ``ffmpeg``, and
   atomically saves into ``karaoke_cache``.
"""

from __future__ import annotations

import gc
import os
import shutil
import subprocess
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Callable

try:
    import numpy as np
except Exception:  # pragma: no cover - optional in stripped environments
    np = None  # type: ignore[assignment]

try:
    import onnxruntime as ort
except Exception:  # pragma: no cover - optional in stripped environments
    ort = None  # type: ignore[assignment]

MDX_MODEL_FILENAME = "UVR-MDX-NET-Inst_HQ_3.onnx"
MDX_MODEL_URLS = (
    "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_3.onnx",
    "https://huggingface.co/seanghay/uvr_models/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx",
)
MDX_N_FFT = 6144
MDX_HOP = 1024
MDX_DIM_F = 3072
MDX_DIM_T = 256
MDX_COMPENSATE = 1.035
SAMPLE_RATE = 44100
MIN_MODEL_BYTES = 10_000_000


def find_ffmpeg_executable() -> str | None:
    found = shutil.which("ffmpeg")
    if found:
        return found
    if os.name == "nt":
        winget_root = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
        if winget_root.is_dir():
            for match in winget_root.rglob("ffmpeg.exe"):
                if match.is_file():
                    return str(match)
        for candidate in (
            Path("C:/ffmpeg/bin/ffmpeg.exe"),
            Path("C:/Program Files/ffmpeg/bin/ffmpeg.exe"),
        ):
            if candidate.is_file():
                return str(candidate)
    return None


def stft_stereo(audio: Any, n_fft: int, hop: int) -> Any:
    """Compute complex rfft STFT spectrogram of shape ``(2, n_bins, n_frames)``."""
    if np is None:
        raise RuntimeError("numpy is required for STFT")
    arr = np.asarray(audio, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] != 2:
        raise ValueError("audio must have shape (2, n_samples)")

    n_samples = arr.shape[1]
    pad = n_fft // 2
    padded = np.pad(arr, ((0, 0), (pad, pad + hop)), mode="reflect")
    window = np.hanning(n_fft + 1)[:-1].astype(np.float32)

    n_frames = 1 + (padded.shape[1] - n_fft) // hop
    shape = (2, n_frames, n_fft)
    strides = (padded.strides[0], padded.strides[1] * hop, padded.strides[1])
    frames = np.lib.stride_tricks.as_strided(padded, shape=shape, strides=strides)
    windowed = frames * window[None, None, :]
    spec = np.fft.rfft(windowed, axis=2)
    return np.transpose(spec, (0, 2, 1)).copy()


def istft_stereo(spec: Any, n_fft: int, hop: int, target_len: int) -> Any:
    """Reconstruct stereo float32 waveform ``(2, target_len)`` via Hann COLA iSTFT."""
    if np is None:
        raise RuntimeError("numpy is required for iSTFT")
    spec_t = np.transpose(np.asarray(spec), (0, 2, 1))
    n_frames = spec_t.shape[1]
    window = np.hanning(n_fft + 1)[:-1].astype(np.float32)
    win_sq = window * window

    out_len = (n_frames - 1) * hop + n_fft
    out = np.zeros((2, out_len), dtype=np.float32)
    norm = np.zeros(out_len, dtype=np.float32)
    time_frames = np.fft.irfft(spec_t, n=n_fft, axis=2).astype(np.float32)

    for idx in range(n_frames):
        pos = idx * hop
        out[:, pos : pos + n_fft] += time_frames[:, idx, :] * window[None, :]
        norm[pos : pos + n_fft] += win_sq

    pad = n_fft // 2
    norm = np.maximum(norm, 1e-6)
    out /= norm[None, :]
    trimmed = out[:, pad : pad + target_len]
    if trimmed.shape[1] < target_len:
        trimmed = np.pad(trimmed, ((0, 0), (0, target_len - trimmed.shape[1])))
    return trimmed


def separate_with_stft_soft_mask(audio: Any, sr: int = SAMPLE_RATE) -> Any:
    """Pure NumPy STFT Time-Frequency Soft-Masking separator (instant CPU fallback).

    Preserves sub-bass (<160 Hz), preserves stereo side width, removes center-coherent
    vocals in 160-7200 Hz cleanly, keeps mono tracks rich (non-silent), and matches RMS loudness.
    """
    if np is None:
        raise RuntimeError("numpy is required for STFT separation")
    arr = np.asarray(audio, dtype=np.float32)
    n_samples = arr.shape[1]
    if n_samples < 64:
        return arr.copy()

    n_fft = 2048
    hop = 512
    spec = stft_stereo(arr, n_fft=n_fft, hop=hop)
    left = spec[0]
    right = spec[1]

    freqs = np.fft.rfftfreq(n_fft, d=1.0 / max(8000, sr)).astype(np.float32)
    band_weight = np.zeros_like(freqs)
    rise = (freqs >= 150) & (freqs < 280)
    band_weight[rise] = ((freqs[rise] - 150.0) / 130.0) * 0.88
    core = (freqs >= 280) & (freqs <= 4400)
    band_weight[core] = 1.0
    fall = (freqs > 4400) & (freqs <= 7600)
    band_weight[fall] = 1.0 - 0.72 * ((freqs[fall] - 4400.0) / 3200.0)
    band_weight[freqs > 7600] = 0.2

    diff_energy = float(np.mean((arr[0] - arr[1]) ** 2))
    sum_energy = float(np.mean((arr[0] + arr[1]) ** 2)) + 1e-9
    is_near_mono = (diff_energy / sum_energy) < 0.03

    if is_near_mono:
        formant = np.where((freqs >= 260) & (freqs <= 3400), 0.72, 0.25).astype(np.float32)
        mask = np.clip(1.0 - formant[:, None] * band_weight[:, None], 0.14, 1.0)
    else:
        p_l = left.real ** 2 + left.imag ** 2
        p_r = right.real ** 2 + right.imag ** 2
        cross = left.real * right.real + left.imag * right.imag
        sim = np.clip((2.0 * cross) / (p_l + p_r + 1e-12), 0.0, 1.0)
        center_likelihood = sim ** 3
        mask = np.clip(1.0 - 0.96 * band_weight[:, None] * center_likelihood, 0.04, 1.0)

    masked = np.stack([left * mask, right * mask], axis=0)
    out = istft_stereo(masked, n_fft=n_fft, hop=hop, target_len=n_samples)

    in_rms = float(np.sqrt(np.mean(arr ** 2) + 1e-9))
    out_rms = float(np.sqrt(np.mean(out ** 2) + 1e-9))
    comp = float(np.clip(in_rms / out_rms, 1.0, 1.45))
    return np.clip(out * comp, -0.99, 0.99).astype(np.float32)


def separate_with_mdx_onnx(
    audio: Any,
    session: Any,
    on_progress: Callable[[int], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> Any:
    """Separate instrumental stem using UVR MDX-Net ONNX neural network."""
    if np is None:
        raise RuntimeError("numpy is required for MDX-Net ONNX inference")

    input_meta = session.get_inputs()[0]
    input_name = input_meta.name
    shape = input_meta.shape
    dim_f = int(shape[2]) if len(shape) >= 4 and isinstance(shape[2], int) else MDX_DIM_F
    dim_t = int(shape[3]) if len(shape) >= 4 and isinstance(shape[3], int) else MDX_DIM_T

    n_fft = MDX_N_FFT
    hop = MDX_HOP
    arr = np.asarray(audio, dtype=np.float32)
    n_samples = arr.shape[1]

    chunk_samples = hop * max(1, dim_t - 1)
    step_samples = max(hop * 32, int(chunk_samples * 0.92))
    fade_len = chunk_samples - step_samples

    out = np.zeros((2, n_samples), dtype=np.float32)
    weights = np.zeros(n_samples, dtype=np.float32)

    positions = list(range(0, max(1, n_samples - chunk_samples + step_samples), step_samples))
    if not positions:
        positions = [0]

    for idx, start in enumerate(positions):
        if cancel_event is not None and cancel_event.is_set():
            raise KaraokeCancelledError("Karaoke separation cancelled")
        end = min(n_samples, start + chunk_samples)
        seg = arr[:, start:end]
        actual_len = seg.shape[1]
        if actual_len < chunk_samples:
            seg = np.pad(seg, ((0, 0), (0, chunk_samples - actual_len)))

        spec = stft_stereo(seg, n_fft=n_fft, hop=hop)
        # Keep lower dim_f frequency bins and dim_t time frames expected by MDX-Net
        spec_crop = spec[:, :dim_f, :dim_t]
        if spec_crop.shape[1] < dim_f or spec_crop.shape[2] < dim_t:
            spec_crop = np.pad(
                spec_crop,
                (
                    (0, 0),
                    (0, max(0, dim_f - spec_crop.shape[1])),
                    (0, max(0, dim_t - spec_crop.shape[2])),
                ),
            )

        # Tensor shape: (1, 4, dim_f, dim_t) -> [L.real, L.imag, R.real, R.imag]
        inp = np.stack(
            [spec_crop[0].real, spec_crop[0].imag, spec_crop[1].real, spec_crop[1].imag],
            axis=0,
        )[None, ...].astype(np.float32)

        pred = session.run(None, {input_name: inp})[0][0]
        if cancel_event is not None and cancel_event.is_set():
            raise KaraokeCancelledError("Karaoke separation cancelled")
        est_spec = np.zeros_like(spec)
        est_frames = min(est_spec.shape[2], pred.shape[2])
        est_spec[0, :dim_f, :est_frames] = pred[0, :dim_f, :est_frames] + 1j * pred[1, :dim_f, :est_frames]
        est_spec[1, :dim_f, :est_frames] = pred[2, :dim_f, :est_frames] + 1j * pred[3, :dim_f, :est_frames]

        # Keep very high frequencies smoothly blended
        est_chunk = istft_stereo(est_spec, n_fft=n_fft, hop=hop, target_len=chunk_samples)[:, :actual_len]

        win = np.ones(actual_len, dtype=np.float32)
        if fade_len > 0 and idx > 0:
            ramp_in = min(fade_len, actual_len)
            win[:ramp_in] *= np.linspace(0.0, 1.0, ramp_in, dtype=np.float32)
        if fade_len > 0 and end < n_samples and actual_len > fade_len:
            ramp_out = min(fade_len, actual_len)
            win[-ramp_out:] *= np.linspace(1.0, 0.0, ramp_out, dtype=np.float32)

        out[:, start:end] += est_chunk * win[None, :]
        weights[start:end] += win

        if on_progress is not None:
            pct = 18 + int(72 * ((idx + 1) / len(positions)))
            on_progress(min(90, pct))
        # Yield briefly between chunks so OS scheduler keeps playback & UI smooth
        time.sleep(0.01)

    weights = np.maximum(weights, 1e-6)
    out = (out / weights[None, :]) * MDX_COMPENSATE
    return np.clip(out, -0.99, 0.99).astype(np.float32)


class KaraokeCancelledError(Exception):
    """Raised when an active Karaoke stem separation is superseded or cancelled."""


class KaraokeService:
    """Manages cached AI instrumental stems and background separation jobs."""

    def __init__(self, music_service: Any, data_dir: Path) -> None:
        self.music = music_service
        self.data_dir = Path(data_dir)
        self.cache_dir = self.data_dir / "karaoke_cache"
        self.models_dir = self.data_dir / "models"
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self._jobs: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()
        self._session_lock = threading.Lock()
        self._ort_session: Any | None = None
        self._active_provider: str = "CPUExecutionProvider"
        self._active_cancel: threading.Event | None = None
        self._active_video_id: str | None = None
        self._job_serial: int = 0
        self._idle_timer: threading.Timer | None = None
        self._download_state: dict[str, Any] = {
            "installed": False,
            "status": "not_installed",
            "progress": 0,
            "sizeBytes": 0,
            "downloadedBytes": 0,
            "totalBytes": 0,
            "speedBps": 0,
            "etaSec": 0,
            "modelName": MDX_MODEL_FILENAME,
            "stage": "Model belum diunduh",
        }

    @property
    def model_path(self) -> Path:
        return self.models_dir / MDX_MODEL_FILENAME

    def is_model_installed(self) -> bool:
        mp = self.model_path
        try:
            return mp.is_file() and mp.stat().st_size >= MIN_MODEL_BYTES
        except OSError:
            return False

    def get_model_status(self) -> dict[str, Any]:
        if self.is_model_installed():
            size_bytes = self.model_path.stat().st_size
            return {
                "installed": True,
                "status": "installed",
                "progress": 100,
                "sizeBytes": size_bytes,
                "downloadedBytes": size_bytes,
                "totalBytes": size_bytes,
                "speedBps": 0,
                "etaSec": 0,
                "modelName": MDX_MODEL_FILENAME,
                "stage": "Model Karaoke AI siap digunakan",
            }
        with self._lock:
            state = dict(self._download_state)
        state["installed"] = False
        state.setdefault("speedBps", 0)
        state.setdefault("etaSec", 0)
        if state.get("status") not in ("downloading", "error"):
            state["status"] = "not_installed"
            state["progress"] = 0
            state["sizeBytes"] = 0
            state["downloadedBytes"] = 0
            state["totalBytes"] = 0
            state["speedBps"] = 0
            state["etaSec"] = 0
            state["stage"] = "Model belum diunduh"
        return state

    def start_model_download(self) -> dict[str, Any]:
        if self.is_model_installed():
            return self.get_model_status()
        with self._lock:
            if self._download_state.get("status") == "downloading":
                return dict(self._download_state)
            self._download_state = {
                "installed": False,
                "status": "downloading",
                "progress": 1,
                "sizeBytes": 0,
                "downloadedBytes": 0,
                "totalBytes": 0,
                "speedBps": 0,
                "etaSec": 0,
                "modelName": MDX_MODEL_FILENAME,
                "stage": "Menghubungi server model AI...",
            }
            snapshot = dict(self._download_state)
        thread = threading.Thread(
            target=self._download_model_worker,
            daemon=True,
            name="karaoke-model-download",
        )
        thread.start()
        return snapshot

    def _download_model_worker(self) -> None:
        part_path = self.models_dir / f"{MDX_MODEL_FILENAME}.part"
        last_error = "Gagal mengunduh model pemisah vokal AI."
        for url in MDX_MODEL_URLS:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "NyrPlay/2.0"})
                with urllib.request.urlopen(req, timeout=60) as resp:
                    total = int(resp.headers.get("Content-Length") or 0)
                    read_bytes = 0
                    started_at = time.monotonic()
                    last_tick = started_at
                    last_bytes = 0
                    ema_bps = 0.0
                    with self._lock:
                        self._download_state.update(
                            totalBytes=total,
                            speedBps=0,
                            etaSec=0,
                            stage="Mengunduh model pemisah vokal AI...",
                        )
                    with open(part_path, "wb") as fh:
                        while True:
                            chunk = resp.read(64 * 1024)
                            if not chunk:
                                break
                            fh.write(chunk)
                            read_bytes += len(chunk)
                            now = time.monotonic()
                            dt = now - last_tick
                            if dt >= 0.18:
                                inst_bps = (read_bytes - last_bytes) / max(1e-3, dt)
                                ema_bps = inst_bps if ema_bps <= 0 else (ema_bps * 0.65 + inst_bps * 0.35)
                                last_tick = now
                                last_bytes = read_bytes
                            elif ema_bps <= 0:
                                elapsed = max(0.05, now - started_at)
                                ema_bps = read_bytes / elapsed

                            pct = int(99 * min(1.0, read_bytes / total)) if total > 0 else 25
                            eta = (
                                int(max(0.0, (total - read_bytes) / ema_bps))
                                if total > read_bytes and ema_bps > 1024
                                else 0
                            )
                            with self._lock:
                                self._download_state.update(
                                    downloadedBytes=read_bytes,
                                    totalBytes=total,
                                    speedBps=int(ema_bps),
                                    etaSec=eta,
                                    progress=max(2, min(99, pct)),
                                )
                if part_path.is_file() and part_path.stat().st_size >= MIN_MODEL_BYTES:
                    part_path.replace(self.model_path)
                    size_bytes = self.model_path.stat().st_size
                    with self._lock:
                        self._download_state = {
                            "installed": True,
                            "status": "installed",
                            "progress": 100,
                            "sizeBytes": size_bytes,
                            "downloadedBytes": size_bytes,
                            "totalBytes": size_bytes,
                            "speedBps": 0,
                            "etaSec": 0,
                            "modelName": MDX_MODEL_FILENAME,
                            "stage": "Model Karaoke AI siap digunakan",
                        }
                    return
                last_error = "Ukuran file model tidak sesuai atau unduhan terputus."
            except Exception as exc:  # noqa: BLE001
                last_error = str(exc)[:180] or last_error
                try:
                    if part_path.exists():
                        part_path.unlink()
                except OSError:
                    pass

        with self._lock:
            self._download_state = {
                "installed": False,
                "status": "error",
                "progress": 0,
                "sizeBytes": 0,
                "downloadedBytes": 0,
                "totalBytes": 0,
                "speedBps": 0,
                "etaSec": 0,
                "modelName": MDX_MODEL_FILENAME,
                "stage": "Unduhan gagal",
                "error": last_error,
            }

    def delete_model(self) -> dict[str, Any]:
        with self._session_lock:
            self._ort_session = None
            for target in (self.model_path, self.models_dir / f"{MDX_MODEL_FILENAME}.part"):
                try:
                    if target.exists():
                        target.unlink()
                except OSError:
                    pass
        with self._lock:
            self._download_state = {
                "installed": False,
                "status": "not_installed",
                "progress": 0,
                "sizeBytes": 0,
                "downloadedBytes": 0,
                "totalBytes": 0,
                "speedBps": 0,
                "etaSec": 0,
                "modelName": MDX_MODEL_FILENAME,
                "stage": "Model belum diunduh",
            }
        return self.get_model_status()

    def get_cached_stem_path(self, video_id: str) -> Path | None:
        clean = self._clean_video_id(video_id)
        if not clean:
            return None
        path = self.cache_dir / f"{clean}.webm"
        if path.is_file() and path.stat().st_size > 2048:
            return path
        return None

    def get_status(self, video_id: str) -> dict[str, Any]:
        clean = self._clean_video_id(video_id)
        if not clean:
            return {"videoId": video_id, "status": "error", "progress": 0, "error": "Invalid videoId"}
        cached = self.get_cached_stem_path(clean)
        if cached is not None:
            return {
                "videoId": clean,
                "status": "ready",
                "progress": 100,
                "method": "cached",
                "stage": "Instrumen karaoke siap",
                "streamUrl": f"/api/karaoke/stream/{clean}",
            }
        with self._lock:
            job = self._jobs.get(clean)
            if job:
                return dict(job)
        return {
            "videoId": clean,
            "status": "idle",
            "progress": 0,
            "method": "none",
            "stage": "",
        }

    def list_processed_tracks(self) -> dict[str, Any]:
        items: list[dict[str, Any]] = []
        for fp in self.cache_dir.glob("*.webm"):
            if not fp.is_file():
                continue
            try:
                st = fp.stat()
            except OSError:
                continue
            if st.st_size <= 2048:
                continue
            vid = fp.stem
            items.append(
                {
                    "videoId": vid,
                    "sizeBytes": int(st.st_size),
                    "updatedAt": int(st.st_mtime),
                    "streamUrl": f"/api/karaoke/stream/{vid}",
                }
            )
        items.sort(key=lambda item: item["updatedAt"], reverse=True)
        ready_ids = [item["videoId"] for item in items]

        active_job: dict[str, Any] | None = None
        with self._lock:
            if (
                self._active_video_id
                and self._active_cancel is not None
                and not self._active_cancel.is_set()
            ):
                job = self._jobs.get(self._active_video_id)
                if job and job.get("status") == "processing":
                    active_job = dict(job)
        return {
            "readyIds": ready_ids,
            "items": items,
            "activeJob": active_job,
        }

    def delete_stem(self, video_id: str) -> dict[str, Any]:
        clean = self._clean_video_id(video_id)
        if not clean:
            raise ValueError("Invalid videoId")
        path = self.cache_dir / f"{clean}.webm"
        try:
            if path.exists():
                path.unlink()
        except OSError:
            pass
        with self._lock:
            self._jobs.pop(clean, None)
        listing = self.list_processed_tracks()
        return {
            "ok": True,
            "videoId": clean,
            "readyIds": listing["readyIds"],
        }

    def _cancel_idle_unload(self) -> None:
        timer = self._idle_timer
        self._idle_timer = None
        if timer is not None:
            try:
                timer.cancel()
            except Exception:
                pass

    def _schedule_idle_unload(self, delay_sec: float = 60.0) -> None:
        self._cancel_idle_unload()
        timer = threading.Timer(delay_sec, self._unload_idle_session)
        timer.daemon = True
        self._idle_timer = timer
        timer.start()

    def _unload_idle_session(self) -> None:
        with self._lock:
            if self._active_cancel is not None and not self._active_cancel.is_set():
                return
        with self._session_lock:
            if self._ort_session is not None:
                self._ort_session = None
                gc.collect()

    def cancel(self, video_id: str | None = None) -> dict[str, Any]:
        target = self._clean_video_id(video_id or "") if video_id else None
        cancelled_vid = None
        with self._lock:
            if self._active_cancel is not None and (target is None or self._active_video_id == target):
                self._active_cancel.set()
                cancelled_vid = self._active_video_id
                if cancelled_vid and cancelled_vid in self._jobs:
                    self._jobs[cancelled_vid].update(
                        status="idle",
                        progress=0,
                        stage="Dibatalkan",
                    )
                self._active_video_id = None
                self._active_cancel = None
        self._schedule_idle_unload(delay_sec=30.0)
        return {"ok": True, "cancelled": cancelled_vid}

    def cancel_all(self) -> None:
        self.cancel(None)
        self._cancel_idle_unload()
        self._unload_idle_session()

    def prepare(self, video_id: str) -> dict[str, Any]:
        clean = self._clean_video_id(video_id)
        if not clean:
            raise ValueError("Invalid videoId for karaoke separation")

        cached = self.get_cached_stem_path(clean)
        if cached is not None:
            return {
                "videoId": clean,
                "status": "ready",
                "progress": 100,
                "method": "cached",
                "stage": "Instrumen karaoke siap",
                "streamUrl": f"/api/karaoke/stream/{clean}",
            }

        if not self.is_model_installed():
            return {
                "videoId": clean,
                "status": "model_required",
                "progress": 0,
                "method": "none",
                "stage": "Model Karaoke belum diunduh",
                "modelInstalled": False,
            }

        with self._lock:
            self._cancel_idle_unload()
            existing = self._jobs.get(clean)
            if (
                existing
                and existing.get("status") == "processing"
                and self._active_video_id == clean
                and self._active_cancel is not None
                and not self._active_cancel.is_set()
            ):
                return dict(existing)

            # Enforce strictly 1 processing song at a time so CPU/GPU never lags or stacks
            if (
                self._active_video_id
                and self._active_video_id != clean
                and self._active_cancel is not None
                and not self._active_cancel.is_set()
            ):
                return {
                    "videoId": clean,
                    "status": "busy",
                    "activeVideoId": self._active_video_id,
                    "progress": 0,
                    "method": "none",
                    "stage": "Sedang memproses lagu lain. Tunggu selesai atau batalkan terlebih dahulu.",
                }

            cancel_event = threading.Event()
            self._job_serial += 1
            serial = self._job_serial
            self._active_cancel = cancel_event
            self._active_video_id = clean

            job: dict[str, Any] = {
                "videoId": clean,
                "status": "processing",
                "progress": 4,
                "method": "ai-mdx",
                "stage": "Menyiapkan pemisahan vokal AI...",
                "streamUrl": f"/api/karaoke/stream/{clean}",
                "startedAt": int(time.time()),
            }
            self._jobs[clean] = job

        thread = threading.Thread(
            target=self._run_job,
            args=(clean, serial, cancel_event),
            daemon=True,
            name=f"karaoke-{clean[:12]}",
        )
        thread.start()
        return dict(job)

    def _clean_video_id(self, raw: str) -> str:
        clean = (raw or "").strip()
        if not clean or "/" in clean or "\\" in clean or ".." in clean:
            return ""
        return clean

    def _update_job(self, video_id: str, **patch: Any) -> None:
        with self._lock:
            job = self._jobs.setdefault(video_id, {"videoId": video_id})
            job.update(patch)

    def _ensure_mdx_session(self, _video_id: str) -> Any | None:
        if ort is None or np is None:
            return None
        if not self.is_model_installed():
            return None
        with self._session_lock:
            if self._ort_session is not None:
                return self._ort_session

            model_path = self.model_path
            try:
                opts = ort.SessionOptions()
                opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                # Eliminate busy-wait thread spinning (prevents persistent idle CPU spikes)
                opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
                opts.add_session_config_entry("session.inter_op.allow_spinning", "0")
                available = set(ort.get_available_providers())
                if "DmlExecutionProvider" in available:
                    # DirectML GPU acceleration requires sequential execution & disabled mem pattern
                    opts.enable_mem_pattern = False
                    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                    providers = ["DmlExecutionProvider", "CPUExecutionProvider"]
                    self._active_provider = "DmlExecutionProvider"
                else:
                    opts.inter_op_num_threads = 1
                    opts.intra_op_num_threads = max(1, min(2, (os.cpu_count() or 4) // 4))
                    providers = ["CPUExecutionProvider"]
                    self._active_provider = "CPUExecutionProvider"
                self._ort_session = ort.InferenceSession(str(model_path), sess_options=opts, providers=providers)
                return self._ort_session
            except Exception:
                return None

    def _decode_to_float32(self, ffmpeg_bin: str, source: str, headers: dict[str, str] | None = None) -> Any:
        cmd = [ffmpeg_bin, "-v", "error"]
        if source.startswith("http") and headers:
            hdr_lines = "".join(f"{k}: {v}\r\n" for k, v in headers.items() if k.lower() in ("user-agent", "accept"))
            if hdr_lines:
                cmd.extend(["-headers", hdr_lines])
        cmd.extend(["-i", source, "-vn", "-ac", "2", "-ar", str(SAMPLE_RATE), "-f", "f32le", "pipe:1"])

        kwargs: dict[str, Any] = {"stdout": subprocess.PIPE, "stderr": subprocess.PIPE}
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)

        proc = subprocess.run(cmd, timeout=120, **kwargs)
        if proc.returncode != 0 or not proc.stdout:
            err = (proc.stderr or b"").decode("utf-8", errors="ignore")[:180]
            raise RuntimeError(f"ffmpeg decode failed: {err}")
        raw = np.frombuffer(proc.stdout, dtype=np.float32)
        frames = raw.size // 2
        if frames < 1024:
            raise RuntimeError("Decoded audio stream is empty")
        return raw[: frames * 2].reshape(frames, 2).T.copy()

    def _encode_to_webm(self, ffmpeg_bin: str, stereo: Any, dest_path: Path) -> None:
        interleaved = np.ascontiguousarray(stereo.T, dtype=np.float32).tobytes()
        tmp_path = dest_path.with_suffix(".part.webm")
        cmd = [
            ffmpeg_bin,
            "-y",
            "-v",
            "error",
            "-f",
            "f32le",
            "-ac",
            "2",
            "-ar",
            str(SAMPLE_RATE),
            "-i",
            "pipe:0",
            "-c:a",
            "libopus",
            "-b:a",
            "160k",
            str(tmp_path),
        ]
        kwargs: dict[str, Any] = {"input": interleaved, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE}
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)

        proc = subprocess.run(cmd, timeout=90, **kwargs)
        if proc.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size < 1024:
            err = (proc.stderr or b"").decode("utf-8", errors="ignore")[:180]
            raise RuntimeError(f"ffmpeg encode failed: {err}")
        tmp_path.replace(dest_path)

    def _run_job(self, video_id: str, serial: int, cancel_event: threading.Event) -> None:
        def _check_cancelled() -> None:
            if cancel_event.is_set():
                raise KaraokeCancelledError("Karaoke separation cancelled")

        try:
            _check_cancelled()
            if np is None:
                raise RuntimeError("NumPy is unavailable")
            ffmpeg_bin = find_ffmpeg_executable()
            if not ffmpeg_bin:
                raise RuntimeError("FFmpeg binary not found")

            self._update_job(video_id, progress=6, stage="Mengambil sumber audio lagu...")
            offline = self.music.get_offline_audio_file(video_id)
            headers: dict[str, str] | None = None
            if offline and offline.get("file_path") and Path(str(offline["file_path"])).is_file():
                source = str(offline["file_path"])
            else:
                resolved = self.music.resolve_stream(video_id, preferred_format="webm")
                source = str(resolved["url"])
                headers = dict(resolved.get("headers") or {})

            _check_cancelled()
            self._update_job(video_id, progress=12, stage="Mengonversi ke spektrogram STFT...")
            stereo = self._decode_to_float32(ffmpeg_bin, source, headers=headers)
            _check_cancelled()

            session = self._ensure_mdx_session(video_id)
            if session is not None:
                is_gpu = self._active_provider == "DmlExecutionProvider"
                self._update_job(
                    video_id,
                    method="ai-mdx",
                    progress=18,
                    stage=(
                        "AI GPU memisahkan vokal & instrumen..."
                        if is_gpu
                        else "AI CPU memisahkan vokal & instrumen..."
                    ),
                )
                instrumental = separate_with_mdx_onnx(
                    stereo,
                    session,
                    on_progress=lambda p: self._update_job(video_id, progress=p),
                    cancel_event=cancel_event,
                )
            else:
                self._update_job(
                    video_id,
                    method="stft-mask",
                    progress=35,
                    stage="Memproses STFT Time-Frequency Soft Masking...",
                )
                instrumental = separate_with_stft_soft_mask(stereo, sr=SAMPLE_RATE)

            _check_cancelled()
            self._update_job(video_id, progress=92, stage="Merekonstruksi iSTFT & menyimpan instrumen...")
            out_path = self.cache_dir / f"{video_id}.webm"
            self._encode_to_webm(ffmpeg_bin, instrumental, out_path)

            self._update_job(
                video_id,
                status="ready",
                progress=100,
                stage="Instrumen karaoke siap",
                streamUrl=f"/api/karaoke/stream/{video_id}",
            )
        except KaraokeCancelledError:
            self._update_job(video_id, status="idle", progress=0, stage="Dibatalkan")
        except Exception as exc:  # noqa: BLE001
            self._update_job(
                video_id,
                status="failed",
                progress=0,
                stage="Menggunakan pemisah STFT real-time",
                error=str(exc)[:220],
            )
        finally:
            with self._lock:
                if self._job_serial == serial:
                    self._active_video_id = None
                    self._active_cancel = None
            self._schedule_idle_unload(delay_sec=60.0)
