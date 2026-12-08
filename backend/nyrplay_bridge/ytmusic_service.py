"""YouTube Music data access built on the official ``ytmusicapi`` package.

Metadata, search, discography harvesting and lyrics come from ytmusicapi.
Audio stream URLs are resolved with yt-dlp, because ytmusicapi intentionally
returns ciphered stream manifests.
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import random
import re
import shutil
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Iterable

from . import config, text, track_filter
from .db import Database
from .intelligence import RecommendationEngine

try:  # ytmusicapi is a hard dependency; the error is surfaced in /api/health.
    from ytmusicapi import YTMusic
    from ytmusicapi.exceptions import YTMusicError
except Exception:  # pragma: no cover
    YTMusic = None  # type: ignore
    YTMusicError = Exception  # type: ignore

try:
    import yt_dlp
except Exception:  # pragma: no cover
    yt_dlp = None  # type: ignore


_WAVEFORM_CACHE: dict[str, list[int]] = {}
_TRACK_CACHE: dict[str, dict[str, Any]] = {}
_FALLBACK_COLORS = ("#6D28D9", "#0EA5E9", "#DB2777", "#059669", "#D97706", "#4F46E5")

# Apple's public marketing feed is a real most-played chart and, unlike the
# YouTube Music chart response, carries release dates and genres. That lets the
# Hits shelf stay current without guessing a track's age from its title.
_APPLE_CHART_URL = (
    "https://rss.applemarketingtools.com/api/v2/{country}/music/most-played/50/songs.json"
)
_CHART_STALE_TERMS = (
    "dangdut",
    "koplo",
    "keroncong",
    "campursari",
    "karaoke",
    "instrumental",
    "tribute",
    "nightcore",
    "8d audio",
    "sped up",
    "christmas",
    "natal",
    "santa",
)
_CHART_BLOCKED_GENRES = {
    "holiday",
    "christmas",
    "soundtrack",
    "instrumental",
    "christian",
    "classical",
    "kids",
    "fitness & workout",
}
_CHART_BLOCKED_ARTISTS = {
    "denny caknan",
    "jeyma monica",
    "maulana ardiansyah",
    "yeni inka",
    "via vallen",
    "nella kharisma",
    "happy asmara",
    "guyon waton",
    "ndarboy genk",
    "dory harsa",
    "difarina indra",
    "tasya rosmala",
    "intan chacha",
}

_CURATED_HITS_ID: tuple[tuple[str, str, str], ...] = (
    ("Satu Bulan", "Bernadya", "Indonesian Pop"),
    ("Evaluasi", "Hindia", "Indonesian Indie"),
    ("Hati-Hati di Jalan", "Tulus", "Indonesian Pop"),
    ("Sial", "Mahalini", "Indonesian Pop"),
    ("Lantas", "Juicy Luicy", "Indonesian Pop"),
    ("Bertaut", "Nadin Amizah", "Indonesian Indie"),
    ("Gala Bunga Matahari", "Sal Priadi", "Indonesian Indie"),
    ("To the Bone", "Pamungkas", "Indonesian Indie"),
    ("Janji Setia", "Tiara Andini", "Indonesian Pop"),
    ("Pesan Terakhir", "Lyodra", "Indonesian Pop"),
    ("Bermuara", "Rizky Febian", "Indonesian Pop"),
    ("Rumah Singgah", "Fabio Asher", "Indonesian Pop"),
    ("Dan", "Sheila On 7", "Indonesian Pop"),
    ("Separuh Aku", "NOAH", "Indonesian Pop"),
    ("Kita Bikin Romantis", "Maliq & D'Essentials", "Indonesian Pop"),
    ("Anything You Want", "Reality Club", "Indonesian Indie"),
)

_CURATED_HITS_US: tuple[tuple[str, str, str], ...] = (
    ("About You", "The 1975", "Indie Pop"),
    ("Die With A Smile", "Lady Gaga, Bruno Mars", "Pop"),
    ("BIRDS OF A FEATHER", "Billie Eilish", "Indie Pop"),
    ("Blinding Lights", "The Weeknd", "Synthwave"),
    ("Apocalypse", "Cigarettes After Sex", "Dream Pop"),
    ("505", "Arctic Monkeys", "Alt Rock"),
    ("Espresso", "Sabrina Carpenter", "Pop"),
    ("Kill Bill", "SZA", "R&B"),
    ("Pink + White", "Frank Ocean", "R&B"),
    ("Cruel Summer", "Taylor Swift", "Pop"),
    ("Glimpse of Us", "Joji", "R&B"),
    ("Viva La Vida", "Coldplay", "Alt Rock"),
    ("Levitating", "Dua Lipa", "Pop"),
    ("Circles", "Post Malone", "Pop"),
    ("Sofia", "Clairo", "Indie Pop"),
    ("Malibu Nights", "LANY", "Indie Pop"),
)



def _hash_int(value: str, modulo: int) -> int:
    return int(hashlib.sha1(value.encode("utf-8", "ignore")).hexdigest()[:8], 16) % modulo


def fallback_cover(title: str, artist: str = "") -> str:
    seed = title or artist or "nyrplay"
    color = _FALLBACK_COLORS[_hash_int(seed, len(_FALLBACK_COLORS))]
    svg = (
        "<svg xmlns='http://www.w3.org/2000/svg' width='512' height='512'>"
        "<defs>"
        "<linearGradient id='bg' x1='0' y1='0' x2='1' y2='1'>"
        f"<stop offset='0' stop-color='{color}'/>"
        "<stop offset='1' stop-color='#0B0812'/>"
        "</linearGradient>"
        "<radialGradient id='glow' cx='30%' cy='18%' r='85%'>"
        "<stop offset='0' stop-color='rgba(255,255,255,.20)'/>"
        "<stop offset='1' stop-color='rgba(255,255,255,0)'/>"
        "</radialGradient>"
        "</defs>"
        "<rect width='512' height='512' fill='url(#bg)'/>"
        "<rect width='512' height='512' fill='url(#glow)'/>"
        "<circle cx='170' cy='150' r='150' fill='rgba(255,255,255,.05)'/>"
        "<g fill='none' stroke='rgba(255,255,255,.13)' stroke-width='1.5'>"
        "<circle cx='256' cy='256' r='198'/>"
        "<circle cx='256' cy='256' r='162'/>"
        "<circle cx='256' cy='256' r='126'/>"
        "<circle cx='256' cy='256' r='90'/>"
        "</g>"
        "<circle cx='256' cy='256' r='54' fill='rgba(11,8,18,.58)' stroke='rgba(255,255,255,.18)'/>"
        "<circle cx='256' cy='256' r='13' fill='rgba(255,255,255,.72)'/>"
        "<circle cx='410' cy='426' r='170' fill='rgba(0,0,0,.18)'/>"
        "</svg>"
    )
    return "data:image/svg+xml;charset=utf-8," + html.escape(svg)


def waveform_for(track_id: str) -> list[int]:
    cached = _WAVEFORM_CACHE.get(track_id)
    if cached:
        return cached
    seed = _hash_int(track_id, 10_000)
    rnd = random.Random(seed)
    values = []
    for index in range(52):
        base = 34 + rnd.randint(0, 42) + int(18 * abs(__import__("math").sin(index / 5.2)))
        values.append(max(18, min(98, base)))
    _WAVEFORM_CACHE[track_id] = values
    return values


def chords_for(track_id: str) -> list[float]:
    root = [164.81, 174.61, 196.0, 220.0, 246.94][_hash_int(track_id, 5)]
    ratios = [1.0, 1.25, 1.498, 1.888, 2.0, 1.888, 1.498, 1.25]
    return [round(root * ratio, 2) for ratio in ratios]


def upgrade_cover(url: str) -> str:
    """Ask Google's image proxy for a larger variant so art stays sharp on hover."""
    if not url or url.startswith("data:"):
        return url
    upgraded = re.sub(r"=w\d+-h\d+.*$", "=w544-h544-l90-rj", url)
    upgraded = re.sub(r"=s\d+.*$", "=s512", upgraded)
    return upgraded


def track_dto(row: dict[str, Any], *, offline_cached: bool = False) -> dict[str, Any]:
    track_id = row["id"]
    cached = _TRACK_CACHE.get(track_id)
    if cached and cached.get("updatedAt") == row.get("updated_at"):
        dto = dict(cached)
        dto["plays"] = int(row.get("plays") or 0)
        dto["addedAt"] = text.relative_time(row.get("added_at"))
        dto["streamUrl"] = f"http://127.0.0.1:{config.BRIDGE_PORT}/api/stream/{track_id}"
        dto["offlineCached"] = offline_cached or bool(dto.get("offlineCached"))
        return dto
    raw_categories = row.get("categories")
    if isinstance(raw_categories, str):
        categories = [c.strip() for c in raw_categories.split(",") if c.strip()]
    elif isinstance(raw_categories, list):
        categories = [str(c).strip() for c in raw_categories if str(c).strip()]
    else:
        categories = [row.get("category") or track_filter.CATEGORY_OFFICIAL]
    primary_category = row.get("category") or (categories[0] if categories else track_filter.CATEGORY_OFFICIAL)
    dto = {
        "id": track_id,
        "videoId": row.get("video_id") or row.get("videoId") or track_id,
        "title": row.get("title") or "Unknown Title",
        "artist": row.get("artist") or "Unknown Artist",
        "artistId": row.get("artist_id") or row.get("artistId") or "",
        "album": row.get("album") or "",
        "albumId": row.get("album_id") or row.get("albumId") or "",
        "durationSec": int(row.get("duration_sec") or row.get("durationSec") or 0),
        "durationLabel": text.duration_label(int(row.get("duration_sec") or row.get("durationSec") or 0)),
        "format": row.get("format") or "AAC",
        "sampleRate": row.get("sample_rate") or row.get("sampleRate") or "48 kHz",
        "bitDepth": row.get("bit_depth") or row.get("bitDepth") or "16-bit",
        "sourceType": row.get("source_type") or row.get("sourceType") or "YouTube Music",
        "genre": row.get("genre") or "",
        "category": primary_category,
        "categories": categories,
        "verifiedArtist": bool(row.get("verifiedArtist", True)),
        "offlineCached": offline_cached,
        "year": row.get("year") or "",
        "explicit": bool(row.get("explicit")),
        "bpm": 88 + _hash_int(track_id, 52),
        "cover": upgrade_cover(
            row.get("cover") or fallback_cover(row.get("title") or "", row.get("artist") or "")
        ),
        "waveform": waveform_for(track_id),
        "chordNotes": chords_for(track_id),
        "lyrics": [],
        "addedAt": text.relative_time(row.get("added_at")),
        "plays": int(row.get("plays") or 0),
        "updatedAt": row.get("updated_at"),
        "streamUrl": f"http://127.0.0.1:{config.BRIDGE_PORT}/api/stream/{track_id}",
    }
    _TRACK_CACHE[track_id] = dto
    return dict(dto)


def _duration_sec(item: dict[str, Any]) -> int:
    raw = (
        item.get("duration_seconds")
        if item.get("duration_seconds") is not None
        else item.get("duration")
        or item.get("length")
        or (item.get("videoDetails") or {}).get("lengthSeconds")
        or item.get("durationSec")
    )
    return text.parse_duration(raw)


def _as_thumb(payload: dict[str, Any]) -> str:
    thumbs = payload.get("thumbnails") or payload.get("thumbnail") or []
    if isinstance(thumbs, dict):
        thumbs = [thumbs]
    if thumbs:
        # Last entry is the largest; still upgrade its size suffix for retina cards.
        return upgrade_cover(thumbs[-1].get("url") or "")
    return ""


def _artist_names(item: dict[str, Any]) -> tuple[list[str], list[str]]:
    artists = item.get("artists")
    if isinstance(artists, list):
        names = [a.get("name", "") for a in artists if a.get("name")]
        ids = [a.get("id", "") for a in artists if a.get("id")]
        return names, ids
    if isinstance(artists, str) and artists:
        return [artists], []
    single = item.get("artist")
    if isinstance(single, str) and single:
        return [single], []
    if isinstance(single, dict):
        return [single.get("name", "")], [single.get("id", "")]
    return [], []


class YTMusicService:
    def __init__(self, db: Database, engine: RecommendationEngine):
        self.db = db
        self.engine = engine
        self._local = threading.local()
        self._stream_locks: dict[str, threading.Lock] = {}
        self._stream_locks_lock = threading.Lock()
        self._lyrics_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._hits_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._hits_lock = threading.Lock()
        self._chart_song_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}
        self._chart_song_lock = threading.Lock()
        self._harvest_threads: dict[str, threading.Thread] = {}
        self._ephemeral_tracks: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._ephemeral_lock = threading.RLock()
        self._viral_indo_ids: set[str] = set()
        self._viral_barat_ids: set[str] = set()
        self._radio_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
        self._radio_lock = threading.Lock()
        self._offline_inflight: set[str] = set()
        self._offline_lock = threading.Lock()
        self._ai_expand_lock = threading.Lock()
        self._ai_expand_seen: dict[str, float] = {}
        self._ai_expand_inflight: set[str] = set()
        self.auth_file = os.environ.get(
            "NYRPLAY_YT_AUTH_FILE", str(config.DATA_DIR / "ytmusic_auth.json")
        )

    # ---------------------------------------------------------------- clients
    def _yt(self) -> "YTMusic":
        if YTMusic is None:
            raise RuntimeError(
                "ytmusicapi is not installed. Run: python -m pip install -r backend/requirements.txt"
            )
        client = getattr(self._local, "client", None)
        if client is None:
            if os.path.exists(self.auth_file) and os.path.getsize(self.auth_file) > 2:
                client = YTMusic(self.auth_file)
            else:
                client = YTMusic()
            self._local.client = client
        return client

    def _reset_client(self) -> None:
        self._local.client = None

    def health(self) -> dict[str, Any]:
        return {
            "ytmusicapi": getattr(__import__("ytmusicapi"), "__version__", "missing") if YTMusic else "missing",
            "ytdlp": getattr(getattr(yt_dlp, "version", None), "__version__", "missing") if yt_dlp else "missing",
            "authenticated": os.path.exists(self.auth_file) and os.path.getsize(self.auth_file) > 2,
        }

    # ------------------------------------------------------------- normalising
    def _build_track_record(
        self,
        item: dict[str, Any],
        *,
        source: str = "search",
        album: dict[str, Any] | None = None,
        chart_country: str = "",
    ) -> dict[str, Any] | None:
        validated = track_filter.validate_and_classify_track(
            item,
            source=source,
            album=album,
            chart_country=chart_country,
            known_viral_indo=self._viral_indo_ids,
            known_viral_barat=self._viral_barat_ids,
        )
        if not validated:
            return None

        video_id = validated["videoId"]
        title = validated["title"]
        artist = validated["artist"]
        artist_id = validated["artistId"]
        seconds = validated["durationSec"]

        album_data = item.get("album")
        if isinstance(album_data, dict):
            album_name = album_data.get("name") or ""
            album_id = album_data.get("id") or ""
        elif isinstance(album_data, str):
            album_name, album_id = album_data, ""
        else:
            album_name, album_id = "", ""
        if album:
            album_name = album.get("title") or album_name
            album_id = album.get("id") or album_id

        cover = _as_thumb(item) or item.get("cover") or (album or {}).get("cover") or ""
        year = str(item.get("year") or (album or {}).get("year") or "")
        tags = ",".join(
            part
            for part in (
                (album or {}).get("albumType") or "",
                validated["category"],
                year,
            )
            if part
        )
        return {
            "id": video_id,
            "videoId": video_id,
            "video_id": video_id,
            "title": title,
            "artist": artist,
            "artistId": artist_id,
            "artist_id": artist_id,
            "album": album_name,
            "albumId": album_id,
            "album_id": album_id,
            "durationSec": seconds,
            "duration_sec": seconds,
            "views": validated.get("views", 0),
            "year": year,
            "cover": cover,
            "genre": validated["genre"] or item.get("genre") or "",
            "tags": tags,
            "category": validated["category"],
            "categories": validated["categories"],
            "verifiedArtist": True,
            "explicit": bool(item.get("isExplicit") or item.get("explicit")),
            "format": "AAC",
            "sampleRate": "48 kHz",
            "bitDepth": "16-bit",
            "sourceType": "YouTube Music",
            "source": source,
            "dedupeKey": text.dedupe_key(title, artist, seconds),
            "updated_at": int(time.time()),
            "added_at": int(time.time()),
        }

    def _remember_ephemeral(self, record: dict[str, Any]) -> None:
        tid = str(record.get("id") or "")
        if not tid:
            return
        with self._ephemeral_lock:
            self._ephemeral_tracks[tid] = record
            self._ephemeral_tracks.move_to_end(tid)
            while len(self._ephemeral_tracks) > 400:
                self._ephemeral_tracks.popitem(last=False)

    def ephemeral_catalog_tracks(self, limit: int = 80) -> list[dict[str, Any]]:
        with self._ephemeral_lock:
            items = list(self._ephemeral_tracks.values())
        items.reverse()
        return items[:limit]

    def record_played_track(self, account_id: str, raw_track: dict[str, Any]) -> dict[str, Any]:
        """Persist a played track to SQLite + per-account played table and cache offline audio."""
        vid = str(raw_track.get("videoId") or raw_track.get("id") or "").strip()
        if not vid:
            raise ValueError("track id is required")
        with self._ephemeral_lock:
            ephemeral = self._ephemeral_tracks.get(vid)
        merged = dict(ephemeral or {})
        for k, v in raw_track.items():
            if v not in (None, "", []):
                merged[k] = v
        merged["videoId"] = vid
        merged["id"] = vid
        if not merged.get("dedupeKey"):
            merged["dedupeKey"] = text.dedupe_key(
                str(merged.get("title") or ""),
                str(merged.get("artist") or ""),
                int(merged.get("durationSec") or 0),
            )
        track_id = self.db.record_played_track(account_id, merged)
        row = self.db.get_track(track_id) or merged
        self.engine.invalidate()
        offline_ready = self.db.get_offline_audio(vid) is not None
        return track_dto(row, offline_cached=offline_ready)

    def _normalise_song(
        self,
        item: dict[str, Any],
        *,
        source: str = "search",
        album: dict[str, Any] | None = None,
        position: int = 0,
    ) -> tuple[bool, str] | None:
        track = self._build_track_record(item, source=source, album=album)
        if not track:
            return None
        album_id = track.get("albumId") or ""
        album_name = track.get("album") or ""
        inserted, track_id = self.db.upsert_track(track)
        if album_id and album_name:
            album_record = {
                "id": album_id,
                "title": album_name,
                "artistId": track["artistId"],
                "artist": track["artist"],
                "year": track["year"],
                "cover": track["cover"],
                "albumType": (album or {}).get("albumType") or item.get("resultType") or "Album",
                "trackCount": (album or {}).get("trackCount") or 1,
            }
            self.db.upsert_album(album_record)
            self.db.link_album_track(album_id, track_id, position)
        if inserted:
            self.engine.invalidate()
        return inserted, track_id

    def _artist_dict(self, item: dict[str, Any]) -> dict[str, Any] | None:
        artist_id = item.get("browseId") or item.get("channelId") or item.get("id")
        name = item.get("artist") or item.get("title") or item.get("name")
        if not artist_id or not name:
            return None
        payload = {
            "id": artist_id,
            "name": name,
            "cover": _as_thumb(item),
            "subscribers": item.get("subscribers") or "",
            "monthlyListeners": item.get("monthlyListeners") or "",
            "description": item.get("description") or "",
        }
        self.db.upsert_artist(payload)
        return payload

    def _album_dict(self, item: dict[str, Any]) -> dict[str, Any] | None:
        album_id = item.get("browseId") or item.get("albumId") or item.get("id")
        title = item.get("title") or item.get("name")
        if not album_id or not title:
            return None
        names, ids = _artist_names(item)
        artist = names[0] if names else item.get("artist") or ""
        payload = {
            "id": album_id,
            "title": title,
            "artist": artist,
            "artistId": ids[0] if ids else "name:" + text.normalize(artist),
            "year": str(item.get("year") or ""),
            "cover": _as_thumb(item),
            "albumType": item.get("type") or item.get("albumType") or "Album",
            "trackCount": int(item.get("trackCount") or 0),
        }
        self.db.upsert_album(payload)
        return payload

    @staticmethod
    def _extract_artist_hint(query: str) -> str:
        lowered = text.normalize(query)
        patterns = (
            r"(?:milik|oleh|by|daripada|dari)\s+(.+)$",
            r"^(.+?)\s+[-–—]\s+.+$",
        )
        for pattern in patterns:
            match = re.search(pattern, lowered)
            if match:
                hint = match.group(1).strip()
                hint = re.sub(r"^(lagu|song|track|musik|music)\s+", "", hint)
                if 2 <= len(hint) <= 60:
                    return hint
        return ""

    @staticmethod
    def _extract_title_hint(query: str, artist_name: str) -> str:
        lowered = text.normalize(query)
        lowered = re.sub(r"^(lagu|song|track|musik|music)\s+", "", lowered)
        lowered = re.sub(r"\b(?:milik|oleh|by|daripada|dari)\b.*$", " ", lowered)
        if artist_name:
            artist_norm = text.normalize(artist_name)
            if artist_norm and artist_norm in lowered:
                lowered = lowered.replace(artist_norm, " ")
            else:
                tokens = artist_norm.split()
                if tokens and all(token in lowered.split() for token in tokens):
                    lowered = " ".join(
                        token for token in lowered.split() if token not in tokens
                    )
        lowered = re.sub(r"\b(official|audio|video|lyrics?|lirik|hd|hq|mv)\b", " ", lowered)
        return " ".join(lowered.split())

    # ------------------------------------------------------------------ search
    def _rank_ephemeral_records(
        self,
        records: list[dict[str, Any]],
        query: str,
        *,
        resolved_artist_id: str | None = None,
        resolved_artist_name: str | None = None,
        title_hint: str = "",
        account_id: str = "local",
        limit: int = 40,
    ) -> list[dict[str, Any]]:
        profile = self.engine.profile(account_id=account_id)
        normalized_query = text.normalize(query)
        normalized_hint = text.normalize(title_hint or query)
        offline_ids = self.db.list_offline_audio_ids()
        scored: list[tuple[float, dict[str, Any]]] = []
        seen_dedupe: set[str] = set()

        for idx, rec in enumerate(records):
            dedupe = rec.get("dedupeKey") or text.dedupe_key(
                rec.get("title", ""), rec.get("artist", ""), int(rec.get("durationSec") or 0)
            )
            if dedupe in seen_dedupe:
                continue
            seen_dedupe.add(dedupe)

            norm_title = text.normalize(rec.get("title", ""))
            title_sim = text.similarity(normalized_hint, rec.get("title", ""))
            if normalized_hint and norm_title == normalized_hint:
                title_sim = 1.0
            elif normalized_hint and norm_title.startswith(normalized_hint):
                title_sim = max(title_sim, 0.92)

            if resolved_artist_id and rec.get("artistId") == resolved_artist_id:
                artist_sim = 1.0
            elif resolved_artist_name:
                artist_sim = text.similarity(resolved_artist_name, rec.get("artist", ""))
            else:
                artist_sim = text.similarity(normalized_query, rec.get("artist", "")) * 0.8

            order_prior = max(0.0, 1.0 - idx * 0.03) * 0.16
            artist_aff = (profile.get("artistNameAffinity") or {}).get(text.normalize(rec.get("artist", "")), 0.0)
            taste_bonus = min(0.08, max(0.0, artist_aff * 0.015))
            score = title_sim * 0.50 + artist_sim * 0.26 + order_prior + taste_bonus

            dto = track_dto(rec, offline_cached=rec["id"] in offline_ids)
            dto["score"] = round(float(score), 4)
            scored.append((score, dto))

        scored.sort(key=lambda item: item[0], reverse=True)
        return [item[1] for item in scored[:limit]]

    def _related_radio_records(self, video_id: str, limit: int = 24) -> list[dict[str, Any]]:
        if not video_id:
            return []
        now = time.time()
        with self._radio_lock:
            cached = self._radio_cache.get(video_id)
        if cached and (now - cached[0]) < 1800:
            return list(cached[1])[:limit]

        try:
            watch = self._yt().get_watch_playlist(videoId=video_id, radio=True, limit=max(16, limit))
            raw_tracks = watch.get("tracks") or []
        except Exception:
            raw_tracks = []

        records: list[dict[str, Any]] = []
        for item in raw_tracks:
            if not isinstance(item, dict):
                continue
            record = self._build_track_record(item, source="radio")
            if record:
                records.append(record)
        if records:
            with self._radio_lock:
                self._radio_cache[video_id] = (now, records)
        return records[:limit]

    @staticmethod
    def _parse_categories(row: dict[str, Any]) -> list[str]:
        raw_categories = row.get("categories")
        if isinstance(raw_categories, str):
            cats = [c.strip() for c in raw_categories.split(",") if c.strip()]
        elif isinstance(raw_categories, list):
            cats = [str(c).strip() for c in raw_categories if str(c).strip()]
        else:
            cats = []
        primary = str(row.get("category") or "").strip()
        if primary and primary not in cats:
            cats.insert(0, primary)
        return cats or [track_filter.CATEGORY_OFFICIAL]

    def _search_local_library(
        self,
        query: str,
        normalized_cat: str,
        *,
        limit: int = 12,
    ) -> list[dict[str, Any]]:
        norm_query = text.normalize(query)
        if not norm_query:
            return []
        q_tokens = [tok for tok in norm_query.split() if len(tok) >= 2]
        rows = self.db.list_tracks(limit=500)
        scored: list[tuple[float, dict[str, Any]]] = []
        for row in rows:
            cats = self._parse_categories(row)
            if normalized_cat != "all" and not track_filter.matches_category(cats, normalized_cat):
                continue
            title_norm = text.normalize(str(row.get("title") or ""))
            artist_norm = text.normalize(str(row.get("artist") or ""))
            album_norm = text.normalize(str(row.get("album") or ""))
            haystack = f"{title_norm} {artist_norm} {album_norm}".strip()

            phrase_hit = (
                norm_query in title_norm
                or norm_query in artist_norm
                or norm_query in album_norm
            )
            tokens_hit = bool(q_tokens and all(tok in haystack for tok in q_tokens))
            sim = max(
                text.similarity(norm_query, title_norm),
                text.similarity(norm_query, artist_norm),
            )
            if not phrase_hit and not tokens_hit and sim < 0.62:
                continue

            score = 0.0
            if title_norm == norm_query:
                score += 120.0
            elif title_norm.startswith(norm_query):
                score += 90.0
            elif norm_query in title_norm:
                score += 65.0
            if artist_norm == norm_query:
                score += 80.0
            elif artist_norm.startswith(norm_query):
                score += 55.0
            elif norm_query in artist_norm:
                score += 40.0
            if tokens_hit:
                score += 20.0
            score += sim * 18.0 + min(10.0, float(row.get("plays") or 0) * 0.5)
            scored.append((score, row))

        scored.sort(key=lambda item: item[0], reverse=True)
        return [item[1] for item in scored[:limit]]

    @staticmethod
    def _infer_scene(rec: dict[str, Any]) -> str:
        cat = str(rec.get("category") or "")
        cats = rec.get("categories") or []
        if cat == track_filter.CATEGORY_VIRAL_INDO or track_filter.CATEGORY_VIRAL_INDO in cats:
            return "id"
        title_norm = text.normalize(str(rec.get("title") or ""))
        artist_norm = text.normalize(str(rec.get("artist") or "").split(",")[0])
        if artist_norm in track_filter._KNOWN_INDO_ARTISTS:
            return "id"
        tokens = set(title_norm.split())
        if tokens & track_filter._INDO_WORDS:
            return "id"
        if cat == track_filter.CATEGORY_VIRAL_BARAT or track_filter.CATEGORY_VIRAL_BARAT in cats:
            return "en"
        return "neutral"

    def expand_related_for_seed(
        self,
        seed: dict[str, Any],
        *,
        query: str = "",
        max_add: int = 10,
    ) -> list[dict[str, Any]]:
        """Discover, strictly filter, and store cohesive companion songs for a track/search."""
        seed_id = str(seed.get("videoId") or seed.get("id") or "").strip()
        seed_title = str(seed.get("title") or "").strip()
        seed_artist = str(seed.get("artist") or "").split(",")[0].strip()
        if not seed_title:
            return []

        cooldown_key = text.normalize(f"{seed_title}|{seed_artist}")
        now = time.time()
        with self._ai_expand_lock:
            prev_ts = self._ai_expand_seen.get(cooldown_key)
            if prev_ts and (now - prev_ts) < 1800:
                return []
            if cooldown_key in self._ai_expand_inflight:
                return []
            self._ai_expand_inflight.add(cooldown_key)

        try:
            seed_scene = self._infer_scene(seed)
            ai_genre = ""
            ai_queries: list[dict[str, str]] = []
            advisor = getattr(self.engine, "ai_advisor", None)
            if advisor is not None and advisor.configured():
                ai_res = advisor.suggest_similar_search_queries(
                    seed_title,
                    seed_artist,
                    query=query,
                    category=str(seed.get("category") or ""),
                    limit=min(8, max(5, max_add)),
                )
                ai_genre = str(ai_res.get("genre") or ai_res.get("vibe") or "").strip()[:32]
                ai_lang = str(ai_res.get("language") or "").strip().lower()
                if seed_scene == "neutral" and ai_lang in ("en", "id"):
                    seed_scene = ai_lang
                ai_queries = list(ai_res.get("queries") or [])

            candidates: list[dict[str, Any]] = []
            if seed_id:
                candidates.extend(self._related_radio_records(seed_id, limit=16))

            if ai_queries:
                def _lookup(entry: dict[str, str]) -> dict[str, Any] | None:
                    q_str = f"{entry['title']} {entry['artist']}".strip()
                    hits = self._safe_search(q_str, "songs", 3)
                    for item in hits:
                        rec = self._build_track_record(item, source="ai_seed")
                        if rec:
                            return rec
                    return None

                with ThreadPoolExecutor(max_workers=4) as pool:
                    futures = [pool.submit(_lookup, q) for q in ai_queries[:8]]
                    for fut in as_completed(futures):
                        try:
                            rec = fut.result()
                            if rec:
                                candidates.append(rec)
                        except Exception:
                            continue

            seen_ids = {seed_id} if seed_id else set()
            seen_keys = {text.dedupe_key(seed_title, seed_artist, int(seed.get("durationSec") or seed.get("duration_sec") or 0))}
            added_records: list[dict[str, Any]] = []

            for rec in candidates:
                if len(added_records) >= max_add:
                    break
                rid = str(rec.get("id") or "")
                dkey = str(rec.get("dedupeKey") or text.dedupe_key(rec.get("title") or "", rec.get("artist") or "", int(rec.get("durationSec") or 0)))
                if not rid or rid in seen_ids or dkey in seen_keys:
                    continue
                dur = int(rec.get("durationSec") or rec.get("duration_sec") or 0)
                if dur < 75 or dur > 540:
                    continue

                cand_scene = self._infer_scene(rec)
                cand_artist = text.normalize(str(rec.get("artist") or "").split(",")[0])
                same_artist = bool(seed_artist and cand_artist and text.normalize(seed_artist) == cand_artist)
                if not same_artist and seed_scene in ("en", "id") and cand_scene in ("en", "id") and cand_scene != seed_scene:
                    continue

                if ai_genre and not rec.get("genre"):
                    rec["genre"] = ai_genre

                seen_ids.add(rid)
                seen_keys.add(dkey)
                added_records.append(rec)

            inserted_count = 0
            offline_ids = self.db.list_offline_audio_ids()
            dtos: list[dict[str, Any]] = []
            for rec in added_records:
                self._remember_ephemeral(rec)
                inserted, _ = self.db.insert_track_if_missing(rec)
                if inserted:
                    inserted_count += 1
                dtos.append(track_dto(rec, offline_cached=rec["id"] in offline_ids))
            if inserted_count > 0:
                self.engine.invalidate()

            with self._ai_expand_lock:
                self._ai_expand_seen[cooldown_key] = time.time()
            return dtos
        finally:
            with self._ai_expand_lock:
                self._ai_expand_inflight.discard(cooldown_key)

    def schedule_ai_related_expansion(
        self,
        seed: dict[str, Any],
        *,
        query: str = "",
        max_add: int = 8,
    ) -> None:
        if not seed or not seed.get("title"):
            return

        def _worker() -> None:
            try:
                self.expand_related_for_seed(seed, query=query, max_add=max_add)
            except Exception:
                pass

        threading.Thread(target=_worker, daemon=True).start()

    def suggest(
        self,
        query: str,
        *,
        category: str = "all",
        limit: int = 5,
    ) -> dict[str, Any]:
        query = (query or "").strip()
        normalized_cat = track_filter.normalize_category_filter(category)
        if not query:
            return {"query": query, "category": normalized_cat, "suggestions": [], "tracks": []}

        suggestions: list[str] = []
        songs: list[dict[str, Any]] = []

        def _fetch_suggestions() -> list[str]:
            try:
                raw = self._yt().get_search_suggestions(query) or []
                return [
                    str(item).strip()
                    for item in raw
                    if isinstance(item, str)
                    and item.strip()
                    and track_filter.is_clean_suggestion(item)
                ]
            except Exception:
                return []

        with ThreadPoolExecutor(max_workers=2) as pool:
            fut_sug = pool.submit(_fetch_suggestions)
            fut_songs = pool.submit(self._safe_search, query, "songs", 16)
            try:
                suggestions = fut_sug.result() or []
            except Exception:
                suggestions = []
            try:
                songs = fut_songs.result() or []
            except Exception:
                songs = []

        clean_suggestions = [
            s for s in suggestions if s.lower() != query.lower() and track_filter.is_clean_suggestion(s)
        ]
        if track_filter.is_clean_suggestion(query):
            suggestions = [query, *clean_suggestions]
        else:
            suggestions = clean_suggestions or [query]

        raw_records: list[dict[str, Any]] = []
        for item in songs:
            record = self._build_track_record(item, source="search")
            if record:
                raw_records.append(record)

        canonical_ranked = track_filter.curate_spotify_search_results(
            query, raw_records, None, limit=max(1, len(raw_records))
        )
        related_records: list[dict[str, Any]] = []
        if canonical_ranked:
            related_records = self._related_radio_records(canonical_ranked[0]["id"], limit=14)

        raw_filtered = [
            rec
            for rec in raw_records
            if track_filter.matches_category(rec["categories"], normalized_cat)
        ]
        related_filtered = [
            rec
            for rec in related_records
            if track_filter.matches_category(rec["categories"], normalized_cat)
        ]
        curated_raw = track_filter.curate_spotify_search_results(
            query, raw_filtered, related_filtered, limit=limit
        )

        local_rows = self._search_local_library(query, normalized_cat, limit=max(4, limit))
        curated: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        seen_title_artist: set[str] = set()

        def _ta_key(rec: dict[str, Any]) -> str:
            t_norm = text.normalize(str(rec.get("title") or ""))
            a_norm = text.normalize(str(rec.get("artist") or "").split(",")[0])
            return f"{t_norm}|{a_norm}"

        for rec in curated_raw:
            rid = str(rec.get("id") or "")
            tak = _ta_key(rec)
            if rid in seen_ids or (tak != "|" and tak in seen_title_artist):
                continue
            seen_ids.add(rid)
            seen_title_artist.add(tak)
            curated.append(rec)

        for row in local_rows:
            rid = str(row.get("id") or "")
            tak = _ta_key(row)
            if not rid or rid in seen_ids or (tak != "|" and tak in seen_title_artist):
                continue
            seen_ids.add(rid)
            seen_title_artist.add(tak)
            curated.append(row)

        curated = curated[:limit]

        offline_ids = self.db.list_offline_audio_ids()
        valid_tracks: list[dict[str, Any]] = []
        for rec in curated:
            self._remember_ephemeral(rec)
            valid_tracks.append(track_dto(rec, offline_cached=rec["id"] in offline_ids))

        return {
            "query": query,
            "category": normalized_cat,
            "suggestions": suggestions[:6],
            "tracks": valid_tracks,
        }

    def search(
        self,
        query: str,
        limit: int = 40,
        expand: bool = False,
        category: str = "all",
        account_id: str = "local",
    ) -> dict[str, Any]:
        query = (query or "").strip()
        normalized_cat = track_filter.normalize_category_filter(category)
        if not query:
            return self._empty_search(query, account_id=account_id)
        hint = self._extract_artist_hint(query)

        searches: dict[str, list[dict[str, Any]]] = {}
        tasks = {
            "songs": ("songs", max(16, min(50, limit))),
            "artists": ("artists", 8),
            "albums": ("albums", 12),
            "playlists": ("playlists", 8),
        }
        with ThreadPoolExecutor(max_workers=4) as pool:
            futures = {
                pool.submit(self._safe_search, query, filter_name, count): key
                for key, (filter_name, count) in tasks.items()
            }
            if hint and hint not in (query,):
                futures[pool.submit(self._safe_search, hint, "artists", 6)] = "hint_artists"
            for future in as_completed(futures):
                key = futures[future]
                try:
                    searches[key] = future.result() or []
                except Exception:
                    searches[key] = []

        songs = searches.get("songs") or []
        raw_records: list[dict[str, Any]] = []
        for item in songs:
            record = self._build_track_record(item, source="search")
            if record:
                raw_records.append(record)

        canonical_ranked = track_filter.curate_spotify_search_results(
            query, raw_records, None, limit=max(1, len(raw_records))
        )
        related_records: list[dict[str, Any]] = []
        if canonical_ranked:
            related_records = self._related_radio_records(
                canonical_ranked[0]["id"],
                limit=max(20, min(36, limit)),
            )

        raw_filtered = [
            rec
            for rec in raw_records
            if track_filter.matches_category(rec["categories"], normalized_cat)
        ]
        related_filtered = [
            rec
            for rec in related_records
            if track_filter.matches_category(rec["categories"], normalized_cat)
        ]

        ai_boosts: dict[str, float] = {}
        advisor = getattr(self.engine, "ai_advisor", None)
        if advisor is not None:
            all_candidates = raw_filtered + related_filtered
            ai_boosts = advisor.get_cached_search_boosts(query, all_candidates)
            if not ai_boosts and all_candidates:
                advisor.schedule_search_rerank(query, all_candidates, limit=max(limit, 20))

        curated = track_filter.curate_spotify_search_results(
            query,
            raw_filtered,
            related_filtered,
            limit=limit,
            ai_boosts=ai_boosts,
        )
        local_rows = self._search_local_library(query, normalized_cat, limit=12)
        seen_curated_ids = {str(r.get("id") or "") for r in curated}
        seen_curated_ta = {
            f"{text.normalize(str(r.get('title') or ''))}|{text.normalize(str(r.get('artist') or '').split(',')[0])}"
            for r in curated
        }
        offline_ids = self.db.list_offline_audio_ids()
        tracks: list[dict[str, Any]] = []
        new_in_search = 0
        for rec in curated:
            self._remember_ephemeral(rec)
            inserted, _ = self.db.insert_track_if_missing(rec)
            if inserted:
                new_in_search += 1
            tracks.append(track_dto(rec, offline_cached=rec["id"] in offline_ids))
        for row in local_rows:
            rid = str(row.get("id") or "")
            tak = f"{text.normalize(str(row.get('title') or ''))}|{text.normalize(str(row.get('artist') or '').split(',')[0])}"
            if not rid or rid in seen_curated_ids or (tak != "|" and tak in seen_curated_ta):
                continue
            seen_curated_ids.add(rid)
            seen_curated_ta.add(tak)
            tracks.append(track_dto(row, offline_cached=rid in offline_ids))
        tracks = tracks[:limit]
        if new_in_search > 0:
            self.engine.invalidate()
        if expand and curated:
            self.schedule_ai_related_expansion(curated[0], query=query, max_add=8)

        primary = None
        if curated:
            top = curated[0]
            primary = {
                "id": top.get("artistId") or "",
                "name": top.get("artist") or "",
                "cover": top.get("cover") or "",
            }
        else:
            primary_artist = self._pick_primary_artist(
                query, hint, songs, searches.get("artists") or [], searches.get("hint_artists") or []
            )
            if primary_artist:
                primary = {
                    "id": primary_artist.get("id") or "",
                    "name": primary_artist.get("name") or "",
                    "cover": primary_artist.get("cover") or "",
                }

        curated_artists = track_filter.curate_search_artists(
            query,
            (searches.get("hint_artists") or []) + (searches.get("artists") or []),
            curated,
            limit=8,
        )
        artists = []
        for entry in curated_artists:
            artist_id = entry["id"]
            if artist_id and not artist_id.startswith("name:"):
                self.db.upsert_artist(entry)
            artists.append(
                {
                    "id": artist_id,
                    "name": entry["name"],
                    "cover": upgrade_cover(entry.get("cover") or ""),
                    "subscribers": entry.get("subscribers") or "",
                    "monthlyListeners": entry.get("monthlyListeners") or "",
                    "tracksInLibrary": self._artist_track_count(artist_id),
                }
            )

        canonical_is_song_hit = bool(
            curated
            and track_filter.parse_view_count(curated[0].get("views")) >= 1_000_000
            and text.similarity(text.normalize(query), str(curated[0].get("title") or "")) >= 0.72
        )
        allowed_album_artists = {
            text.normalize(str(a.get("name") or ""))
            for a in artists
            if a.get("name")
        }
        albums = []
        seen_albums = set()
        for item in searches.get("albums") or []:
            album_id = item.get("browseId") or item.get("albumId") or item.get("id")
            title = item.get("title") or item.get("name")
            if not album_id or not title or album_id in seen_albums:
                continue
            names, ids = _artist_names(item)
            alb_artist = names[0] if names else item.get("artist") or ""
            norm_alb_artist = text.normalize(str(alb_artist))
            if not norm_alb_artist or norm_alb_artist in track_filter.GENERIC_UNIDENTIFIED_ARTISTS:
                continue
            if any(
                track_filter._contains_whole_phrase(norm_alb_artist, kw)
                for kw in track_filter.NOISE_ARTIST_KEYWORDS
            ):
                continue
            if canonical_is_song_hit and allowed_album_artists and norm_alb_artist not in allowed_album_artists:
                continue
            seen_albums.add(album_id)
            albums.append(
                {
                    "id": album_id,
                    "title": title,
                    "artist": alb_artist,
                    "artistId": ids[0] if ids else "name:" + norm_alb_artist,
                    "year": str(item.get("year") or ""),
                    "cover": _as_thumb(item),
                    "trackCount": int(item.get("trackCount") or 0),
                }
            )

        playlists = []
        for item in searches.get("playlists") or []:
            playlist_id = item.get("browseId") or item.get("playlistId")
            if not playlist_id:
                continue
            playlists.append(
                {
                    "id": playlist_id,
                    "title": item.get("title") or "Playlist",
                    "author": item.get("author") or item.get("channel", {}).get("name", ""),
                    "cover": _as_thumb(item),
                    "trackCount": int(item.get("trackCount") or 0),
                }
            )

        self.db.log_search(query, len(tracks))
        return {
            "query": query,
            "category": normalized_cat,
            "tracks": tracks,
            "artists": artists,
            "albums": albums,
            "playlists": playlists,
            "primaryArtist": primary,
            "harvest": None,
            "librarySize": self.db.count_played_tracks(account_id),
            "newInSearch": new_in_search,
        }

    def _empty_search(self, query: str, account_id: str = "local") -> dict[str, Any]:
        ranked = self.engine.recommend(
            limit=24,
            account_id=account_id,
            extra_docs=self.ephemeral_catalog_tracks(80),
        )
        rows = self.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=24)
        rows_by_id = {row["id"]: row for row in rows}
        with self._ephemeral_lock:
            for item in ranked:
                tid = item["trackId"]
                if tid not in rows_by_id and tid in self._ephemeral_tracks:
                    rows_by_id[tid] = self._ephemeral_tracks[tid]
        offline_ids = self.db.list_offline_audio_ids()
        tracks = []
        for item in ranked:
            row = rows_by_id.get(item["trackId"])
            if row:
                dto = track_dto(row, offline_cached=row["id"] in offline_ids)
                dto["reasons"] = item["reasons"]
                tracks.append(dto)
        return {
            "query": query,
            "tracks": tracks,
            "artists": [],
            "albums": [],
            "playlists": [],
            "primaryArtist": None,
            "harvest": None,
            "librarySize": self.db.count_played_tracks(account_id),
            "newInSearch": 0,
        }

    def _safe_search(self, query: str, filter_name: str, limit: int) -> list[dict[str, Any]]:
        for attempt in range(2):
            try:
                return self._yt().search(query, filter=filter_name, limit=limit) or []
            except YTMusicError:
                time.sleep(0.6 + attempt)
                self._reset_client()
            except Exception:
                time.sleep(0.6 + attempt)
        return []

    def _pick_primary_artist(
        self,
        query: str,
        hint: str,
        songs: list[dict[str, Any]],
        artists: list[dict[str, Any]],
        hint_artists: list[dict[str, Any]],
    ) -> dict[str, Any] | None:
        candidates: list[tuple[float, dict[str, Any]]] = []
        for item in hint_artists + artists:
            artist_id = item.get("browseId") or item.get("channelId")
            name = item.get("artist") or item.get("title")
            if not artist_id or not name:
                continue
            score = max(
                text.similarity(query, name),
                text.similarity(hint, name) * 1.08 if hint else 0.0,
            )
            if text.normalize(name) and text.normalize(name) in text.normalize(query):
                score = max(score, 0.9)
            candidates.append((score, item))
        candidates.sort(key=lambda pair: pair[0], reverse=True)

        top_song_artist = None
        if songs:
            names, ids = _artist_names(songs[0])
            if names:
                top_song_artist = {
                    "id": ids[0] if ids else "name:" + text.normalize(names[0]),
                    "name": names[0],
                    "cover": _as_thumb(songs[0]),
                }
        if candidates and candidates[0][0] >= 0.55:
            item = candidates[0][1]
            return {
                "id": item.get("browseId") or item.get("channelId"),
                "name": item.get("artist") or item.get("title"),
                "cover": _as_thumb(item),
            }
        if top_song_artist:
            return top_song_artist
        if candidates:
            item = candidates[0][1]
            return {
                "id": item.get("browseId") or item.get("channelId"),
                "name": item.get("artist") or item.get("title"),
                "cover": _as_thumb(item),
            }
        return None

    def _ensure_artist_stub(self, artist: dict[str, Any]) -> dict[str, Any]:
        artist_id = artist.get("id") or ""
        if artist_id.startswith("name:"):
            existing = self.db.find_artist_by_name(artist.get("name", ""))
            if existing:
                return {
                    "id": existing["id"],
                    "name": existing["name"],
                    "cover": existing.get("cover") or artist.get("cover", ""),
                }
            # No channel id from search: resolve one through an artist search.
            try:
                results = self._yt().search(artist.get("name", ""), filter="artists", limit=1)
                if results:
                    item = results[0]
                    found_id = item.get("browseId") or item.get("channelId")
                    if found_id:
                        artist_id = found_id
                        artist["cover"] = artist.get("cover") or _as_thumb(item)
            except Exception:
                pass
        if not artist_id:
            return artist
        self.db.upsert_artist(
            {
                "id": artist_id,
                "name": artist.get("name") or "Unknown Artist",
                "cover": artist.get("cover") or "",
            }
        )
        return {"id": artist_id, "name": artist.get("name"), "cover": artist.get("cover", "")}

    def _artist_track_count(self, artist_id: str) -> int:
        rows = self.db.list_tracks(limit=1, artist_id=artist_id)
        with self.db._connect() as conn:  # small read helper
            return conn.execute(
                "SELECT COUNT(*) c FROM tracks WHERE artist_id=?", (artist_id,)
            ).fetchone()["c"]

    # --------------------------------------------------------------- harvest
    def maybe_start_harvest(self, artist: dict[str, Any], force: bool = False) -> dict[str, Any] | None:
        artist_id = artist.get("id") or ""
        if not artist_id or artist_id.startswith("name:"):
            return None
        existing_job = self.db.running_job_for_artist(artist_id)
        if existing_job:
            return {
                "jobId": existing_job["id"],
                "status": existing_job["status"],
                "artistId": artist_id,
                "reused": True,
            }
        artist_row = self.db.get_artist(artist_id)
        if (
            not force
            and artist_row
            and artist_row.get("harvested_at")
            and time.time() - float(artist_row["harvested_at"]) < config.HARVEST_FRESH_HOURS * 3600
        ):
            return {
                "jobId": None,
                "status": "fresh",
                "artistId": artist_id,
                "harvestedAt": artist_row["harvested_at"],
                "trackCount": artist_row.get("track_count") or 0,
            }
        payload = {
            "artistId": artist_id,
            "artistName": artist.get("name") or (artist_row or {}).get("name") or "",
            "stage": "queued",
            "albumsDone": 0,
            "albumsTotal": 0,
            "newTracks": 0,
            "existingTracks": 0,
            "errors": [],
        }
        job_id = self.db.create_job("artist_harvest", payload)
        thread = threading.Thread(
            target=self._run_harvest, args=(job_id, artist_id, payload), daemon=True
        )
        self._harvest_threads[job_id] = thread
        thread.start()
        return {"jobId": job_id, "status": "queued", "artistId": artist_id, "reused": False}

    def start_harvest(self, artist_id: str, force: bool = True) -> dict[str, Any]:
        artist = self.db.get_artist(artist_id) or {}
        if not artist:
            try:
                data = self._yt().get_artist(artist_id)
                self._store_artist_payload(artist_id, data)
                artist = self.db.get_artist(artist_id) or {"id": artist_id, "name": data.get("name")}
            except Exception as exc:
                raise RuntimeError(f"Artist lookup failed: {exc}") from exc
        payload = self.maybe_start_harvest(
            {"id": artist_id, "name": artist.get("name", "")}, force=force
        )
        return payload or {"status": "unsupported"}

    def _run_harvest(self, job_id: str, artist_id: str, payload: dict[str, Any]) -> None:
        started = time.time()
        progress = dict(payload)
        progress.update({"stage": "artist", "startedAt": int(started)})
        self.db.update_job(job_id, progress, "running")
        try:
            try:
                artist_data = self._yt().get_artist(artist_id)
            except Exception:
                name = progress.get("artistName") or ""
                results = self._safe_search(name, "artists", 1) if name else []
                if not results:
                    raise
                found = results[0].get("browseId")
                if not found:
                    raise
                artist_id = found
                progress["artistId"] = artist_id
                artist_data = self._yt().get_artist(artist_id)
            self._store_artist_payload(artist_id, artist_data)
            progress["artistName"] = artist_data.get("name") or progress.get("artistName")

            # 1. Complete "popular songs" list for the artist.
            self.db.update_job(job_id, {**progress, "stage": "songs"}, "running")
            song_section = artist_data.get("songs") or {}
            if song_section.get("browseId"):
                try:
                    playlist = self._yt().get_playlist(song_section["browseId"], limit=None)
                    for index, song in enumerate(playlist.get("tracks") or []):
                        result = self._normalise_song(song, source="artist", position=index)
                        if result:
                            if result[0]:
                                progress["newTracks"] += 1
                            else:
                                progress["existingTracks"] += 1
                except Exception as exc:
                    progress["errors"].append(f"songs: {exc}")
            self.db.update_job(job_id, progress, "running")

            # 2. Every album and single, with all tracks.
            albums: list[dict[str, Any]] = []
            for section_name in ("albums", "singles"):
                section = artist_data.get(section_name) or {}
                browse_id = section.get("browseId")
                params = section.get("params")
                if not browse_id or not params:
                    continue
                try:
                    found = self._yt().get_artist_albums(browse_id, params, limit=None)
                    for album in found:
                        album["_section"] = section_name
                        albums.append(album)
                except Exception as exc:
                    progress["errors"].append(f"{section_name} list: {exc}")
            # De-duplicate album browse ids, keep discography order.
            unique_albums: list[dict[str, Any]] = []
            seen_album_ids = set()
            for album in albums:
                album_id = album.get("browseId")
                if album_id and album_id not in seen_album_ids:
                    seen_album_ids.add(album_id)
                    unique_albums.append(album)
            unique_albums = unique_albums[: config.MAX_HARVEST_ALBUMS]
            progress["albumsTotal"] = len(unique_albums)
            self.db.update_job(job_id, progress, "running")

            def fetch_album(album: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any] | None, str]:
                try:
                    detail = self._yt().get_album(album["browseId"])
                    return album, detail, ""
                except Exception as exc:  # noqa: BLE001
                    return album, None, str(exc)

            with ThreadPoolExecutor(max_workers=config.HARVEST_CONCURRENCY) as pool:
                futures = [pool.submit(fetch_album, album) for album in unique_albums]
                for future in as_completed(futures):
                    album, detail, error = future.result()
                    progress["currentAlbum"] = album.get("title") or ""
                    if error or not detail:
                        progress["errors"].append(f"album {album.get('title')}: {error}")
                    else:
                        self._ingest_album(album, detail, progress)
                    progress["albumsDone"] += 1
                    self.db.update_job(job_id, progress, "running")
                    self.engine.invalidate()

            # 3. Music videos are kept only when they are unique audio performances.
            videos = artist_data.get("videos") or {}
            if videos.get("browseId"):
                self.db.update_job(job_id, {**progress, "stage": "videos"}, "running")
                try:
                    playlist = self._yt().get_playlist(videos["browseId"], limit=40)
                    for index, video in enumerate(playlist.get("tracks") or []):
                        title_lower = (video.get("title") or "").lower()
                        if any(tag in title_lower for tag in ("interview", "behind the scenes", "trailer")):
                            continue
                        result = self._normalise_song(video, source="artist-video", position=index)
                        if result:
                            if result[0]:
                                progress["newTracks"] += 1
                            else:
                                progress["existingTracks"] += 1
                except Exception as exc:
                    progress["errors"].append(f"videos: {exc}")

            self.db.mark_artist_harvested(artist_id)
            progress["stage"] = "completed"
            progress["finishedAt"] = int(time.time())
            progress["durationSec"] = round(time.time() - started, 1)
            self.db.update_job(job_id, progress, "completed")
        except Exception as exc:  # noqa: BLE001
            progress["stage"] = "failed"
            progress["error"] = str(exc)
            progress["finishedAt"] = int(time.time())
            self.db.update_job(job_id, progress, "failed")
        finally:
            self.engine.invalidate()

    def _store_artist_payload(self, artist_id: str, data: dict[str, Any]) -> None:
        self.db.upsert_artist(
            {
                "id": artist_id,
                "name": data.get("name") or "Unknown Artist",
                "description": data.get("description") or "",
                "cover": _as_thumb(data),
                "subscribers": data.get("subscribers") or "",
                "monthlyListeners": data.get("monthlyListeners") or "",
            }
        )
        for section_name in ("albums", "singles"):
            for album in (data.get(section_name) or {}).get("results") or []:
                self._album_dict(album)

    def _ingest_album(
        self, album_stub: dict[str, Any], detail: dict[str, Any], progress: dict[str, Any]
    ) -> None:
        album_id = detail.get("browseId") or album_stub.get("browseId") or ""
        if not album_id:
            return
        artists = detail.get("artists") or []
        artist = album_stub.get("artist") or ""
        artist_id = ""
        if artists:
            artist = " & ".join([a.get("name") or "" for a in artists if a.get("name")]) or artist
            artist_id = artists[0].get("id") or ""
        if not artist_id:
            artist_id = "name:" + text.normalize(artist or "unknown")
        album_payload = {
            "id": album_id,
            "title": detail.get("title") or album_stub.get("title") or "Unknown Album",
            "artist": artist,
            "artistId": artist_id,
            "year": str(detail.get("year") or album_stub.get("year") or ""),
            "cover": _as_thumb(detail) or _as_thumb(album_stub),
            "albumType": album_stub.get("type") or detail.get("type") or "Album",
            "trackCount": len(detail.get("tracks") or []),
        }
        self.db.upsert_album(album_payload)
        self.db.upsert_artist({"id": artist_id, "name": artist or "Unknown Artist", "cover": album_payload["cover"]})
        for index, track in enumerate(detail.get("tracks") or []):
            if not track.get("videoId"):
                continue
            result = self._normalise_song(
                track,
                source="album",
                album={
                    "id": album_id,
                    "title": album_payload["title"],
                    "artist": artist,
                    "artistId": artist_id,
                    "year": album_payload["year"],
                    "cover": album_payload["cover"],
                    "albumType": album_payload["albumType"],
                    "trackCount": album_payload["trackCount"],
                },
                position=index,
            )
            if result:
                if result[0]:
                    progress["newTracks"] += 1
                else:
                    progress["existingTracks"] += 1

    def harvest_job(self, job_id: str) -> dict[str, Any] | None:
        job = self.db.get_job(job_id)
        if not job:
            return None
        payload = job["payload"]
        artist_id = payload.get("artistId")
        if artist_id:
            artist = self.db.get_artist(artist_id)
            payload["trackCount"] = (artist or {}).get("track_count") or self._artist_track_count(artist_id)
        return {"id": job["id"], "status": job["status"], "updatedAt": job["updated_at"], **payload}

    # ----------------------------------------------------------------- artist
    def artist_payload(self, artist_id: str, ensure: bool = True) -> dict[str, Any] | None:
        artist = self.db.get_artist(artist_id)
        if not artist and ensure:
            try:
                data = self._yt().get_artist(artist_id)
                self._store_artist_payload(artist_id, data)
                artist = self.db.get_artist(artist_id)
            except Exception:
                return None
        if not artist:
            return None
        tracks = self.db.list_tracks(limit=600, artist_id=artist_id, order="plays")
        albums = []
        for album in self.db.albums_for_artist(artist_id):
            album_tracks = self.db.album_tracks(album["id"])
            albums.append({**album, "tracks": [track_dto(row) for row in album_tracks]})
        return {
            "artist": {
                "id": artist["id"],
                "name": artist["name"],
                "cover": artist.get("cover") or (tracks[0]["cover"] if tracks else ""),
                "description": artist.get("description") or "",
                "subscribers": artist.get("subscribers") or "",
                "monthlyListeners": artist.get("monthly_listeners") or "",
                "trackCount": len(tracks),
                "harvestedAt": artist.get("harvested_at") or 0,
            },
            "tracks": [track_dto(row) for row in tracks],
            "albums": albums,
            "harvest": self.maybe_start_harvest(
                {"id": artist_id, "name": artist["name"]}
            ),
        }

    def album_payload(self, album_id: str) -> dict[str, Any] | None:
        album = self.db.get_album(album_id)
        tracks = self.db.album_tracks(album_id)
        if not album and not tracks:
            try:
                detail = self._yt().get_album(album_id)
                progress = {"newTracks": 0, "existingTracks": 0}
                self._ingest_album({"browseId": album_id, "title": detail.get("title")}, detail, progress)
                album = self.db.get_album(album_id)
                tracks = self.db.album_tracks(album_id)
            except Exception:
                return None
        return {
            "album": album,
            "tracks": [track_dto(row) for row in tracks],
        }

    # ---------------------------------------------------------------- playlist
    @staticmethod
    def is_spotify_playlist_url(url_or_id: str) -> bool:
        raw = (url_or_id or "").strip().lower()
        return "spotify.com/playlist/" in raw or raw.startswith("spotify:playlist:")

    @staticmethod
    def extract_spotify_playlist_id(url_or_id: str) -> str:
        raw = (url_or_id or "").strip()
        match = re.search(r"spotify\.com/(?:embed/)?playlist/([A-Za-z0-9]+)", raw)
        if match:
            return match.group(1)
        uri_match = re.search(r"spotify:playlist:([A-Za-z0-9]+)", raw)
        if uri_match:
            return uri_match.group(1)
        raise ValueError("Masukkan URL playlist Spotify publik yang valid.")

    @staticmethod
    def extract_playlist_id(url_or_id: str) -> str:
        raw = (url_or_id or "").strip()
        match = re.search(r"[?&]list=([A-Za-z0-9_-]+)", raw)
        if match:
            candidate = match.group(1).split("&")[0].strip()
        else:
            browse_match = re.search(r"/browse/(?:VL)?([A-Za-z0-9_-]+)", raw)
            if browse_match:
                candidate = browse_match.group(1).strip()
            else:
                candidate = raw.split("&")[0].strip()
                if candidate.startswith("VL") and len(candidate) > 12:
                    candidate = candidate[2:]
        if not re.fullmatch(r"[A-Za-z0-9_-]{10,80}", candidate):
            raise ValueError("Masukkan URL playlist Spotify atau YouTube Music publik yang valid.")
        return candidate

    @staticmethod
    def parse_spotify_embed_playlist(html_text: str, playlist_id: str) -> dict[str, Any]:
        """Extract exact playlist title, cover and ordered trackList from Spotify embed HTML."""
        next_match = re.search(
            r'<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>',
            html_text or "",
            re.DOTALL,
        )
        if next_match:
            try:
                payload = json.loads(html.unescape(next_match.group(1)))
                entity = (
                    payload.get("props", {})
                    .get("pageProps", {})
                    .get("state", {})
                    .get("data", {})
                    .get("entity", {})
                )
                if isinstance(entity, dict) and (entity.get("trackList") or entity.get("name")):
                    name = str(entity.get("name") or entity.get("title") or "").strip()
                    owner = ""
                    subtitle = entity.get("subtitle")
                    if isinstance(subtitle, str) and subtitle.strip():
                        owner = subtitle.strip()
                    cover_sources = (
                        entity.get("coverArt", {}).get("sources")
                        if isinstance(entity.get("coverArt"), dict)
                        else None
                    )
                    cover = ""
                    if isinstance(cover_sources, list) and cover_sources:
                        sorted_covers = sorted(
                            (c for c in cover_sources if isinstance(c, dict) and c.get("url")),
                            key=lambda c: int(c.get("width") or 0),
                            reverse=True,
                        )
                        if sorted_covers:
                            cover = str(sorted_covers[0].get("url") or "")
                    if not cover and isinstance(entity.get("images"), list) and entity["images"]:
                        first_img = entity["images"][0]
                        if isinstance(first_img, dict):
                            cover = str(first_img.get("url") or "")

                    parsed_tracks: list[dict[str, Any]] = []
                    for entry in entity.get("trackList") or []:
                        if not isinstance(entry, dict):
                            continue
                        t_title = str(entry.get("title") or "").strip()
                        t_artist = str(entry.get("subtitle") or "").strip()
                        if not t_title:
                            continue
                        dur_ms = int(entry.get("duration") or 0)
                        parsed_tracks.append(
                            {
                                "title": t_title,
                                "artist": t_artist.replace("\xa0", " ").strip(),
                                "durationMs": dur_ms,
                            }
                        )
                    if parsed_tracks or name:
                        return {
                            "id": playlist_id,
                            "title": name or "Spotify Playlist",
                            "author": owner,
                            "cover": cover,
                            "tracks": parsed_tracks,
                        }
            except Exception:
                pass
        raise ValueError("Playlist Spotify tidak dapat dibaca. Pastikan playlist bersifat publik.")

    @staticmethod
    def _score_spotify_candidate(
        sp_title: str,
        sp_artist: str,
        sp_duration_ms: int,
        cand: dict[str, Any],
    ) -> float:
        vid = str(cand.get("videoId") or "").strip()
        cand_title = str(cand.get("title") or "").strip()
        if not vid or not cand_title:
            return -9999.0

        norm_target_title = text.normalize(sp_title)
        norm_cand_title = text.normalize(cand_title)
        names, _ = _artist_names(cand)
        cand_artist = ", ".join(names) or str(cand.get("artist") or "")
        norm_target_artist = text.normalize(sp_artist)
        norm_cand_artist = text.normalize(cand_artist)

        score = 0.0
        if norm_cand_title == norm_target_title:
            score += 65.0
        elif norm_target_title and (norm_target_title in norm_cand_title or norm_cand_title in norm_target_title):
            score += 42.0
        else:
            t_tokens = set(norm_target_title.split())
            c_tokens = set(norm_cand_title.split())
            if t_tokens:
                overlap = len(t_tokens & c_tokens) / len(t_tokens)
                score += overlap * 38.0
                if overlap == 0:
                    score -= 40.0

        # Artist match
        target_artists = [a.strip() for a in re.split(r",|&|\bfeat\.?\b", norm_target_artist) if a.strip()]
        if target_artists and norm_cand_artist:
            if any(a in norm_cand_artist or norm_cand_artist in a for a in target_artists):
                score += 40.0
            else:
                a_tokens = set(" ".join(target_artists).split())
                ca_tokens = set(norm_cand_artist.split())
                if a_tokens and (a_tokens & ca_tokens):
                    score += 24.0 * (len(a_tokens & ca_tokens) / len(a_tokens))
                else:
                    score -= 18.0

        # Duration proximity
        cand_sec = _duration_sec(cand)
        target_sec = int(round(sp_duration_ms / 1000.0)) if sp_duration_ms > 0 else 0
        if target_sec > 0 and cand_sec > 0:
            diff = abs(cand_sec - target_sec)
            if diff <= 3:
                score += 22.0
            elif diff <= 8:
                score += 14.0
            elif diff <= 20:
                score += 4.0
            elif diff > 45:
                score -= 22.0

        # Preserve remix/cover/slowed/live ONLY if the Spotify track title itself requests them
        raw_t_low = sp_title.lower()
        raw_c_low = cand_title.lower()
        for mod in ("cover", "slowed", "sped up", "nightcore", "karaoke", "remix", "instrumental", "live", "8d"):
            if mod in raw_c_low and mod not in raw_t_low:
                score -= 28.0

        if cand.get("resultType") == "song":
            score += 8.0
        return score

    def _normalise_playlist_track(
        self,
        item: dict[str, Any],
        *,
        position: int = 0,
        source_label: str = "YouTube Music",
    ) -> tuple[bool, str] | None:
        """Lossless track normalization for explicit user playlist imports."""
        vid = str(item.get("videoId") or "").strip()
        title = str(item.get("title") or "").strip()
        if not vid or not title:
            return None

        names, ids = _artist_names(item)
        artist = ", ".join(names).strip() or str(item.get("artist") or "").strip() or "Unknown Artist"
        artist_id = (ids[0] if ids else None) or f"artist:{text.normalize(artist) or vid}"
        seconds = max(0, int(_duration_sec(item) or item.get("durationSec") or 0))
        cover = _as_thumb(item) or str(item.get("cover") or "")

        album_data = item.get("album")
        if isinstance(album_data, dict):
            album_name = str(album_data.get("name") or "")
            album_id = str(album_data.get("id") or "")
        elif isinstance(album_data, str):
            album_name, album_id = album_data, ""
        else:
            album_name, album_id = "", ""

        year = str(item.get("year") or "")
        genre_str = str(item.get("genre") or "")
        category = (
            track_filter.CATEGORY_VIRAL_INDO
            if track_filter._looks_indonesian(title, artist, genre_str)
            else track_filter.CATEGORY_OFFICIAL
        )
        now_ts = int(time.time())
        record: dict[str, Any] = {
            "id": vid,
            "videoId": vid,
            "video_id": vid,
            "title": title,
            "artist": artist,
            "artistId": artist_id,
            "artist_id": artist_id,
            "album": album_name,
            "albumId": album_id,
            "album_id": album_id,
            "durationSec": seconds,
            "duration_sec": seconds,
            "views": 0,
            "year": year,
            "cover": cover,
            "genre": str(item.get("genre") or category or "Pop"),
            "tags": f"Playlist,{category},{year}".strip(","),
            "category": category,
            "categories": [category],
            "verifiedArtist": True,
            "explicit": bool(item.get("isExplicit") or item.get("explicit")),
            "format": "AAC",
            "sampleRate": "48 kHz",
            "bitDepth": "16-bit",
            "sourceType": source_label,
            "source": "playlist",
            "dedupeKey": text.dedupe_key(title, artist, seconds),
            "updated_at": now_ts,
            "added_at": now_ts,
        }
        inserted, track_id = self.db.upsert_track(record, preserve_exact_id=True)
        if album_id and album_name:
            self.db.upsert_album(
                {
                    "id": album_id,
                    "title": album_name,
                    "artistId": artist_id,
                    "artist": artist,
                    "year": year,
                    "cover": cover,
                    "albumType": "Album",
                    "trackCount": 1,
                }
            )
            self.db.link_album_track(album_id, track_id, position)
        return inserted, track_id

    def _match_spotify_track_on_ytm(
        self,
        sp_title: str,
        sp_artist: str,
        sp_duration_ms: int,
        position: int,
    ) -> tuple[str | None, bool]:
        query = f"{sp_title} {sp_artist}".strip()
        if not query:
            return None, False
        candidates: list[dict[str, Any]] = []
        try:
            res = self._yt().search(query, filter="songs", limit=6)
            if isinstance(res, list):
                candidates.extend(c for c in res if isinstance(c, dict) and c.get("videoId"))
        except Exception:
            pass
        if not candidates:
            try:
                res = self._yt().search(query, filter="videos", limit=6)
                if isinstance(res, list):
                    candidates.extend(c for c in res if isinstance(c, dict) and c.get("videoId"))
            except Exception:
                pass
        if not candidates:
            return None, False

        best = max(
            candidates,
            key=lambda c: self._score_spotify_candidate(sp_title, sp_artist, sp_duration_ms, c),
        )
        # Preserve original Spotify title/artist cleanly when the YTM candidate matches cleanly
        norm_item = dict(best)
        if sp_duration_ms > 0 and not _duration_sec(norm_item):
            norm_item["durationSec"] = int(round(sp_duration_ms / 1000.0))
        res = self._normalise_playlist_track(norm_item, position=position, source_label="Spotify Import")
        if not res:
            return None, False
        inserted, tid = res
        return tid, inserted

    def import_spotify_playlist(self, url_or_id: str) -> dict[str, Any]:
        playlist_id = self.extract_spotify_playlist_id(url_or_id)
        embed_url = f"https://open.spotify.com/embed/playlist/{playlist_id}"
        req = urllib.request.Request(
            embed_url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
                ),
                "Accept-Language": "en-US,en;q=0.9",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=18) as response:
                html_text = response.read().decode("utf-8", errors="replace")
        except Exception as exc:
            raise ValueError(f"Gagal mengambil playlist Spotify: {exc}") from exc

        parsed = self.parse_spotify_embed_playlist(html_text, playlist_id)
        sp_tracks = parsed.get("tracks") or []
        if not sp_tracks:
            raise ValueError("Playlist Spotify kosong atau bersifat privat.")

        ordered_ids: list[str | None] = [None] * len(sp_tracks)
        new_tracks = 0
        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = {
                pool.submit(
                    self._match_spotify_track_on_ytm,
                    str(item.get("title") or ""),
                    str(item.get("artist") or ""),
                    int(item.get("durationMs") or 0),
                    idx,
                ): idx
                for idx, item in enumerate(sp_tracks)
            }
            for fut in as_completed(futures):
                idx = futures[fut]
                try:
                    tid, ins = fut.result()
                    ordered_ids[idx] = tid
                    if ins:
                        new_tracks += 1
                except Exception:
                    ordered_ids[idx] = None

        track_ids: list[str] = []
        seen: set[str] = set()
        for tid in ordered_ids:
            if tid and tid not in seen:
                seen.add(tid)
                track_ids.append(tid)

        rows = self.db.list_tracks(ids=track_ids, limit=max(1, len(track_ids))) if track_ids else []
        rows_by_id = {row["id"]: row for row in rows}
        tracks = [track_dto(rows_by_id[tid]) for tid in track_ids if tid in rows_by_id]
        self.engine.invalidate()
        return {
            "playlist": {
                "id": f"sp-{playlist_id}",
                "title": parsed["title"],
                "author": parsed.get("author") or "Spotify",
                "cover": parsed.get("cover") or "",
                "trackCount": len(tracks),
                "requestedCount": len(sp_tracks),
                "source": "spotify",
            },
            "tracks": tracks,
            "newTracks": new_tracks,
        }

    def import_playlist(self, url_or_id: str) -> dict[str, Any]:
        if self.is_spotify_playlist_url(url_or_id):
            return self.import_spotify_playlist(url_or_id)

        playlist_id = self.extract_playlist_id(url_or_id)
        try:
            data = self._yt().get_playlist(playlist_id, limit=None)
        except Exception as exc:
            raise ValueError(f"YouTube Music tidak dapat memuat playlist tersebut: {exc}") from exc
        if not data:
            raise ValueError("Playlist bersifat privat, kosong, atau tidak tersedia.")

        owner = data.get("owner") if isinstance(data.get("owner"), dict) else {}
        author_value = data.get("author")
        author = author_value if isinstance(author_value, str) else ""
        if not author and isinstance(author_value, dict):
            author = str(author_value.get("name") or "")
        if not author:
            author = str(owner.get("name") or "")
        if not author:
            channel = data.get("channel")
            if isinstance(channel, dict):
                author = str(channel.get("name") or "")
        cover = _as_thumb(data)
        title = str(data.get("title") or "").strip() or "YouTube Music Playlist"

        track_ids: list[str] = []
        seen: set[str] = set()
        new_tracks = 0
        raw_tracks = [item for item in (data.get("tracks") or []) if isinstance(item, dict) and item.get("videoId")]
        for index, item in enumerate(raw_tracks):
            result = self._normalise_playlist_track(item, position=index, source_label="YouTube Music")
            if not result:
                continue
            inserted, track_id = result
            if inserted:
                new_tracks += 1
            if track_id not in seen:
                seen.add(track_id)
                track_ids.append(track_id)

        rows = self.db.list_tracks(ids=track_ids, limit=max(1, len(track_ids))) if track_ids else []
        rows_by_id = {row["id"]: row for row in rows}
        tracks = [track_dto(rows_by_id[track_id]) for track_id in track_ids if track_id in rows_by_id]
        self.engine.invalidate()
        return {
            "playlist": {
                "id": playlist_id,
                "title": title,
                "author": author,
                "cover": cover or "",
                "trackCount": len(tracks),
                "requestedCount": len(raw_tracks),
                "source": "ytm",
            },
            "tracks": tracks,
            "newTracks": new_tracks,
        }

    # ---------------------------------------------------------------- charts
    def _apple_chart(self, country: str) -> list[dict[str, Any]]:
        code = (country or "ID").lower()
        if code == "zz" or not re.fullmatch(r"[a-z]{2}", code):
            code = "us"
        # A transient failure must not silently swap Indonesia for the US
        # chart. Retry the requested storefront, and only use the US feed when
        # the request was global/invalid in the first place.
        for attempt in range(2):
            request = urllib.request.Request(
                _APPLE_CHART_URL.format(country=code),
                headers={"User-Agent": "NyrPlay/0.1 (+https://nyrven.dev)"},
            )
            try:
                with urllib.request.urlopen(request, timeout=12) as response:
                    payload = json.loads(response.read().decode("utf-8", "ignore"))
                results = (payload.get("feed") or {}).get("results") or []
                if results:
                    return results
            except (urllib.error.URLError, TimeoutError, ValueError, OSError):
                pass
            if attempt == 0:
                time.sleep(0.4)
        return []

    @staticmethod
    def _chart_year(item: dict[str, Any]) -> int:
        match = re.match(r"(\d{4})", str(item.get("releaseDate") or ""))
        return int(match.group(1)) if match else 0

    @staticmethod
    def _chart_genres(item: dict[str, Any]) -> list[str]:
        names = []
        for genre in item.get("genres") or []:
            name = str(genre.get("name") or "").strip()
            if name and name.lower() != "music":
                names.append(name)
        return names

    def _chart_item_allowed(self, item: dict[str, Any], current_year: int) -> bool:
        year = self._chart_year(item)
        if year and year < current_year - 8:
            return False
        genres = {genre.lower() for genre in self._chart_genres(item)}
        if genres & _CHART_BLOCKED_GENRES:
            return False
        artist = text.normalize(str(item.get("artistName") or ""))
        title = text.normalize(str(item.get("name") or ""))
        haystack = f"{artist} {title}"
        if any(term in haystack for term in _CHART_STALE_TERMS):
            return False
        if any(name in artist for name in _CHART_BLOCKED_ARTISTS):
            return False
        return bool(artist and title)

    def _resolve_chart_song(self, item: dict[str, Any]) -> dict[str, Any] | None:
        title = str(item.get("name") or "").strip()
        artist = str(item.get("artistName") or "").strip()
        if not title or not artist:
            return None
        cache_key = f"{text.normalize(title)}|{text.normalize(artist)}"
        now = time.time()
        with self._chart_song_lock:
            cached = self._chart_song_cache.get(cache_key)
        if cached and now - cached[0] < 6 * 3600:
            return cached[1]
        candidates = self._safe_search(f"{title} {artist}", "songs", 3)
        best: dict[str, Any] | None = None
        best_score = 0.0
        normalized_title = text.normalize(title)
        for candidate in candidates:
            if not candidate.get("videoId"):
                continue
            seconds = text.parse_duration(
                candidate.get("duration") or candidate.get("length") or ""
            )
            if seconds and (seconds < 75 or seconds > 480):
                continue
            candidate_title = str(candidate.get("title") or "")
            names, _ = _artist_names(candidate)
            title_score = text.similarity(title, candidate_title)
            artist_score = max(
                [text.similarity(artist, name) for name in names if name] or [0.0]
            )
            score = title_score * 0.62 + artist_score * 0.38
            if text.normalize(candidate_title) == normalized_title:
                score += 0.08
            noise = text.normalize(candidate_title)
            if any(
                term in noise
                for term in ("karaoke", "instrumental", "tribute", "nightcore", "8d audio", "sped up")
            ):
                score -= 0.22
            if score > best_score:
                best = candidate
                best_score = score
        resolved = None
        if best is not None and best_score >= 0.58:
            resolved = dict(best)
            resolved["year"] = str(self._chart_year(item) or "")
            genres = self._chart_genres(item)
            resolved["genre"] = genres[0] if genres else ""
        with self._chart_song_lock:
            self._chart_song_cache[cache_key] = (now, resolved)
        return resolved

    def _chart_playlist_id(self, country: str) -> str:
        charts = self._yt().get_charts(country)
        entries = [item for item in (charts.get("videos") or []) if item.get("playlistId")]

        def rank(item: dict[str, Any]) -> int:
            title = str(item.get("title") or "").lower()
            if "live" in title:
                return -1
            if "daily top" in title:
                return 3
            if "trending" in title:
                return 2
            if "top 100" in title:
                return 1
            return 0

        entries.sort(key=rank, reverse=True)
        return str(entries[0].get("playlistId")) if entries else ""

    @staticmethod
    def _primary_artist_key(artist_name: str) -> str:
        raw = str(artist_name or "").strip()
        if not raw:
            return ""
        first = re.split(r"[,&/]|\bfeat\.?\b|\bft\.?\b|\bx\b", raw, maxsplit=1, flags=re.IGNORECASE)[0].strip()
        return text.normalize(first)

    def _hits_from_apple(self, country: str, limit: int) -> list[dict[str, Any]]:
        current_year = time.localtime().tm_year
        raw_chart = [
            item
            for item in self._apple_chart(country)
            if self._chart_item_allowed(item, current_year)
        ]
        if not raw_chart:
            return []

        # Strict per-artist cap BEFORE resolving so album bombs (e.g. 12 tracks by one artist)
        # never crowd out other trending artists on HomePage.
        diverse_chart: list[dict[str, Any]] = []
        seen_apple_artists: set[str] = set()
        for item in raw_chart:
            art_key = self._primary_artist_key(str(item.get("artistName") or ""))
            if not art_key or art_key in seen_apple_artists:
                continue
            seen_apple_artists.add(art_key)
            diverse_chart.append(item)
            if len(diverse_chart) >= max(limit + 8, 22):
                break

        if not diverse_chart:
            return []

        resolve_count = len(diverse_chart)
        resolved: dict[int, dict[str, Any] | None] = {}
        with ThreadPoolExecutor(max_workers=min(8, resolve_count)) as pool:
            futures = {
                pool.submit(self._resolve_chart_song, diverse_chart[index]): index
                for index in range(resolve_count)
            }
            for future in as_completed(futures):
                index = futures[future]
                try:
                    resolved[index] = future.result()
                except Exception:
                    resolved[index] = None

        tracks: list[dict[str, Any]] = []
        seen: set[str] = set()
        seen_resolved_artists: set[str] = set()
        upper_country = (country or "ID").upper()
        offline_ids = self.db.list_offline_audio_ids()
        for index in sorted(resolved):
            candidate = resolved[index]
            if not candidate:
                continue
            record = self._build_track_record(
                candidate,
                source="charts",
                chart_country=upper_country,
            )
            if not record:
                continue
            art_key = self._primary_artist_key(str(record.get("artist") or ""))
            if art_key and art_key in seen_resolved_artists:
                continue
            if upper_country == "ID":
                self._viral_indo_ids.add(record["id"])
            else:
                self._viral_barat_ids.add(record["id"])
            self._remember_ephemeral(record)
            dto = track_dto(record, offline_cached=record["id"] in offline_ids)
            dedupe = (
                f"{text.normalize(str(dto.get('title') or ''))}|"
                f"{text.normalize(str(dto.get('artist') or ''))}"
            )
            if dedupe in seen:
                continue
            seen.add(dedupe)
            if art_key:
                seen_resolved_artists.add(art_key)
            dto["chartRank"] = len(tracks) + 1
            tracks.append(dto)
            if len(tracks) >= limit:
                break
        return tracks

    def _hits_from_yt_chart(self, country: str, limit: int) -> list[dict[str, Any]]:
        tracks: list[dict[str, Any]] = []
        seen: set[str] = set()
        seen_artists: set[str] = set()
        current_year = time.localtime().tm_year
        offline_ids = self.db.list_offline_audio_ids()
        sources = [country]
        if country.upper() != "ZZ":
            sources.append("ZZ")
        for chart_country in sources:
            if len(tracks) >= limit:
                break
            playlist_id = self._chart_playlist_id(chart_country)
            if not playlist_id:
                continue
            playlist = self._yt().get_playlist(playlist_id, limit=max(limit * 4, 60))
            for index, song in enumerate(playlist.get("tracks") or []):
                video_id = song.get("videoId") or song.get("video_id")
                if not video_id or video_id in seen:
                    continue
                record = self._build_track_record(
                    song,
                    source="charts",
                    chart_country=chart_country.upper(),
                )
                if not record:
                    continue
                art_key = self._primary_artist_key(str(record.get("artist") or ""))
                if art_key and art_key in seen_artists:
                    continue
                seen.add(video_id)
                if chart_country.upper() == "ID":
                    self._viral_indo_ids.add(record["id"])
                else:
                    self._viral_barat_ids.add(record["id"])
                self._remember_ephemeral(record)
                dto = track_dto(record, offline_cached=record["id"] in offline_ids)
                year = str(dto.get("year") or "")
                if year.isdigit() and int(year) < current_year - 8:
                    continue
                if art_key:
                    seen_artists.add(art_key)
                dto["chartRank"] = len(tracks) + 1
                tracks.append(dto)
                if len(tracks) >= limit:
                    break
        return tracks

    # ---------------------------------------------------------------- discover
    def _hits_from_curated(self, country: str, limit: int) -> list[dict[str, Any]]:
        upper_country = (country or "ID").upper()
        roster = _CURATED_HITS_ID if upper_country == "ID" else _CURATED_HITS_US
        target_entries = roster[: max(limit + 4, 16)]

        local_rows = self.db.list_tracks(limit=500)
        local_by_ta: dict[str, dict[str, Any]] = {}
        for row in local_rows:
            t_norm = text.normalize(str(row.get("title") or ""))
            a_norm = self._primary_artist_key(str(row.get("artist") or ""))
            if t_norm and a_norm:
                local_by_ta.setdefault(f"{t_norm}|{a_norm}", row)

        offline_ids = self.db.list_offline_audio_ids()
        resolved_dtos: list[dict[str, Any]] = []
        missing_entries: list[tuple[str, str, str]] = []

        for title, artist, genre in target_entries:
            key = f"{text.normalize(title)}|{self._primary_artist_key(artist)}"
            existing = local_by_ta.get(key)
            if existing:
                if upper_country == "ID":
                    self._viral_indo_ids.add(existing["id"])
                else:
                    self._viral_barat_ids.add(existing["id"])
                self._remember_ephemeral(existing)
                resolved_dtos.append(
                    track_dto(existing, offline_cached=existing["id"] in offline_ids)
                )
            else:
                missing_entries.append((title, artist, genre))

        if missing_entries and len(resolved_dtos) < limit:
            def _fetch(entry: tuple[str, str, str]) -> dict[str, Any] | None:
                c_title, c_artist, c_genre = entry
                cand = self._resolve_chart_song(
                    {
                        "name": c_title,
                        "artistName": c_artist.split(",")[0].strip() or c_artist,
                        "genres": [{"name": c_genre}],
                    }
                )
                if not cand:
                    return None
                rec = self._build_track_record(
                    cand,
                    source="charts",
                    chart_country=upper_country,
                )
                if not rec:
                    return None
                if not rec.get("genre"):
                    rec["genre"] = c_genre
                return rec

            needed = min(len(missing_entries), max(4, limit - len(resolved_dtos) + 3))
            with ThreadPoolExecutor(max_workers=min(6, needed)) as pool:
                futures = [pool.submit(_fetch, entry) for entry in missing_entries[:needed]]
                for fut in as_completed(futures):
                    try:
                        rec = fut.result()
                    except Exception:
                        rec = None
                    if not rec:
                        continue
                    if upper_country == "ID":
                        self._viral_indo_ids.add(rec["id"])
                    else:
                        self._viral_barat_ids.add(rec["id"])
                    self._remember_ephemeral(rec)
                    self.db.insert_track_if_missing(rec)
                    resolved_dtos.append(
                        track_dto(rec, offline_cached=rec["id"] in offline_ids)
                    )

        return resolved_dtos[:limit]

    def discover(self, country: str = "ID", limit: int = 30, account_id: str = "local") -> dict[str, Any]:
        if self.db.count_tracks() < 10:
            try:
                self.hits(country="ID", limit=12)
                self.hits(country="US", limit=12)
            except Exception:
                pass
        catalog = self.ephemeral_catalog_tracks(80)
        if not catalog:
            hits_res = self.hits(country=country, limit=min(18, limit))
            catalog = hits_res.get("tracks") or []

        # Spotify-style collaborative co-listening neighborhood via Watch Radio seeds.
        profile = self.engine.profile(account_id=account_id)
        collab_records: list[dict[str, Any]] = []
        collab_ids: set[str] = set()
        for seed_id in (profile.get("recentPlayedIds") or [])[:2]:
            try:
                for rec in self._related_radio_records(seed_id, limit=12):
                    collab_records.append(rec)
                    collab_ids.add(rec["id"])
                    self._remember_ephemeral(rec)
            except Exception:
                continue

        extra_docs = self.ephemeral_catalog_tracks(80) + collab_records
        if self.db.count_tracks() >= 5 or len(catalog) >= 5 or len(extra_docs) >= 5:
            ranked = self.engine.recommend(
                limit=limit,
                account_id=account_id,
                extra_docs=extra_docs,
                collab_ids=collab_ids,
            )
            rows = self.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=limit)
            by_id = {row["id"]: row for row in rows}
            for rec in collab_records:
                if rec.get("id") and rec["id"] not in by_id:
                    by_id[rec["id"]] = rec
            with self._ephemeral_lock:
                for item in ranked:
                    tid = item["trackId"]
                    if tid not in by_id and tid in self._ephemeral_tracks:
                        by_id[tid] = self._ephemeral_tracks[tid]
            offline_ids = self.db.list_offline_audio_ids()
            tracks = []
            for item in ranked:
                row = by_id.get(item["trackId"])
                if row:
                    dto = track_dto(row, offline_cached=row["id"] in offline_ids)
                    dto["reasons"] = item["reasons"]
                    tracks.append(dto)
            return {"tracks": tracks, "source": "personalised", "country": country}
        return {"tracks": [], "source": "empty", "country": country}

    def hits(self, country: str = "ID", limit: int = 18) -> dict[str, Any]:
        """Current mainstream Indonesian & Western hits for Jelajahi Musik + catalog seeding."""
        upper_country = (country or "ID").upper()
        cache_key = f"{upper_country}:{limit}"
        now = time.time()
        with self._hits_lock:
            cached = self._hits_cache.get(cache_key)
        if cached and now - cached[0] < 2 * 3600:
            return cached[1]

        curated_tracks = self._hits_from_curated(upper_country, limit)
        live_tracks = self._hits_from_apple(upper_country, limit)
        source = "curated+apple"
        if not live_tracks and not curated_tracks:
            live_tracks = self._hits_from_yt_chart(upper_country, limit)
            source = "yt-chart"

        filtered_live: list[dict[str, Any]] = []
        for tr in live_tracks:
            dur = int(tr.get("durationSec") or 0)
            if dur and (dur < 75 or dur > 480):
                continue
            scene = self._infer_scene(tr)
            if upper_country == "ID":
                if scene != "id":
                    continue
            else:
                if scene == "id":
                    continue
            filtered_live.append(tr)

        merged: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        seen_artists: set[str] = set()
        seen_ta: set[str] = set()

        def _append_unique(item: dict[str, Any]) -> None:
            rid = str(item.get("id") or "")
            art_key = self._primary_artist_key(str(item.get("artist") or ""))
            ta = f"{text.normalize(str(item.get('title') or ''))}|{art_key}"
            if not rid or rid in seen_ids or ta in seen_ta:
                return
            if art_key and art_key in seen_artists:
                return
            seen_ids.add(rid)
            seen_ta.add(ta)
            if art_key:
                seen_artists.add(art_key)
            merged.append(item)

        # Interleave verified live regional hits with curated iconic hits (respecting limit)
        i, j = 0, 0
        while len(merged) < limit and (i < len(curated_tracks) or j < len(filtered_live)):
            if i < len(curated_tracks):
                _append_unique(curated_tracks[i])
                i += 1
            if len(merged) >= limit:
                break
            if j < len(filtered_live):
                _append_unique(filtered_live[j])
                j += 1

        for idx, dto in enumerate(merged):
            dto["chartRank"] = idx + 1

        # Persist verified hits into the SQLite catalog so recommendations & Smart Shuffle have rich seeds
        inserted_any = False
        with self._ephemeral_lock:
            ephemeral_snapshot = {
                dto["id"]: self._ephemeral_tracks.get(dto["id"])
                for dto in merged
            }
        for dto in merged:
            rec = ephemeral_snapshot.get(dto["id"])
            if rec:
                inserted, _ = self.db.insert_track_if_missing(rec)
                if inserted:
                    inserted_any = True

        if inserted_any or merged:
            self.engine.invalidate()

        result = {"tracks": merged[:limit], "source": source, "country": upper_country}
        with self._hits_lock:
            self._hits_cache[cache_key] = (now, result)
        return result


    # ----------------------------------------------------------------- lyrics
    def lyrics(self, video_id: str) -> dict[str, Any]:
        cached = self._lyrics_cache.get(video_id)
        if cached and time.time() - cached[0] < 6 * 3600:
            return cached[1]
        result: dict[str, Any] = {"available": False, "lines": [], "source": "", "hasTimestamps": False}
        try:
            watch = self._yt().get_watch_playlist(video_id, limit=1)
            browse_id = watch.get("lyrics")
            if browse_id:
                raw = self._yt().get_lyrics(browse_id, timestamps=True)
                if raw:
                    lines = []
                    for line in raw.get("lyrics") or []:
                        if hasattr(line, "__dict__"):
                            data = vars(line)
                        else:
                            data = dict(line)
                        content = (data.get("text") or "").strip()
                        if not content:
                            continue
                        lines.append(
                            {
                                "timeSec": round(float(data.get("start_time") or 0) / 1000.0, 2),
                                "text": content,
                            }
                        )
                    result = {
                        "available": bool(lines),
                        "lines": lines,
                        "source": raw.get("source") or "YouTube Music",
                        "hasTimestamps": bool(raw.get("hasTimestamps")),
                    }
        except Exception as exc:
            result["error"] = str(exc)
        self._lyrics_cache[video_id] = (time.time(), result)
        return result

    # ------------------------------------------------------------------ audio
    @staticmethod
    def _is_hls_or_dash(fmt: dict[str, Any]) -> bool:
        proto = str(fmt.get("protocol") or "").lower()
        url = str(fmt.get("url") or "").lower()
        return any(tag in proto for tag in ("m3u8", "dash", "ism")) or ".m3u8" in url

    @staticmethod
    def _sanitize_headers(raw_headers: dict[str, Any] | None) -> dict[str, str]:
        cleaned: dict[str, str] = {}
        if isinstance(raw_headers, dict):
            for key in ("User-Agent", "Referer", "Origin", "Accept", "Accept-Language"):
                val = raw_headers.get(key)
                if isinstance(val, str) and val.strip():
                    cleaned[key] = val.strip()
        cleaned.setdefault(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        cleaned.setdefault("Accept", "*/*")
        return cleaned

    @staticmethod
    def _detect_js_runtimes() -> dict[str, dict[str, str]]:
        runtimes: dict[str, dict[str, str]] = {}
        for name in ("deno", "node"):
            path = shutil.which(name)
            if path:
                runtimes[name] = {"path": path}
        return runtimes

    @staticmethod
    def _mime_matches_preferred(mime: str, preferred_format: str) -> bool:
        pref = (preferred_format or "").strip().lower()
        if not pref:
            return True
        low = (mime or "").lower()
        if pref == "webm":
            return "webm" in low or "opus" in low
        if pref == "m4a":
            return "mp4" in low or "m4a" in low or "aac" in low
        return True

    def _extract_stream_info(
        self,
        video_id: str,
        extra_opts: dict[str, Any] | None = None,
        *,
        watch_host: str = "https://music.youtube.com",
        preferred_format: str = "webm",
    ) -> dict[str, Any]:
        pref = "m4a" if (preferred_format or "").strip().lower() == "m4a" else "webm"
        fmt_selector = (
            "bestaudio[ext=m4a][protocol^=http][protocol!*=m3u8]/"
            "bestaudio[ext=webm][protocol^=http][protocol!*=m3u8]/"
            "bestaudio[protocol^=http][protocol!*=m3u8]/"
            "bestaudio/best"
            if pref == "m4a"
            else "bestaudio[ext=webm][protocol^=http][protocol!*=m3u8]/"
            "bestaudio[ext=m4a][protocol^=http][protocol!*=m3u8]/"
            "bestaudio[protocol^=http][protocol!*=m3u8]/"
            "bestaudio/best"
        )
        options: dict[str, Any] = {
            "format": fmt_selector,
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "skip_download": True,
            "cachedir": False,
            "retries": 2,
            "socket_timeout": 20,
        }
        js_runtimes = self._detect_js_runtimes()
        if js_runtimes:
            options["js_runtimes"] = js_runtimes
        if extra_opts:
            options.update(extra_opts)
        with yt_dlp.YoutubeDL(options) as downloader:
            info = downloader.extract_info(
                f"{watch_host.rstrip('/')}/watch?v={video_id}",
                download=False,
            )
        if not info:
            raise RuntimeError("No audio stream returned by YouTube Music")

        chosen_fmt: dict[str, Any] | None = None
        url = str(info.get("url") or "").strip()
        formats = [f for f in (info.get("formats") or []) if f.get("url") and f.get("acodec") != "none"]
        progressive = [f for f in formats if not self._is_hls_or_dash(f)]

        if progressive:
            has_matching_prog = any(
                f.get("vcodec") in (None, "none") and f.get("ext") == pref for f in progressive
            )
            info_ext = str(info.get("ext") or "").lower()
            if not url or self._is_hls_or_dash(info) or (has_matching_prog and info_ext != pref):
                progressive.sort(
                    key=lambda f: (
                        f.get("vcodec") in (None, "none"),
                        f.get("ext") == pref,
                        f.get("abr") or 0,
                    ),
                    reverse=True,
                )
                chosen_fmt = progressive[0]
                url = str(chosen_fmt["url"])
        elif not url and formats:
            formats.sort(
                key=lambda f: (
                    not self._is_hls_or_dash(f),
                    f.get("vcodec") in (None, "none"),
                    f.get("ext") == pref,
                    f.get("abr") or 0,
                ),
                reverse=True,
            )
            chosen_fmt = formats[0]
            url = str(chosen_fmt["url"])

        if not url:
            raise RuntimeError("No playable audio format found")

        src = chosen_fmt or info
        ext = str(src.get("ext") or info.get("ext") or "").lower()
        acodec = str(src.get("acodec") or info.get("acodec") or "").lower()
        mime = "audio/webm" if (ext == "webm" or "opus" in acodec) else "audio/mp4"
        headers = self._sanitize_headers(src.get("http_headers") or info.get("http_headers"))
        return {"url": url, "mime": mime, "headers": headers, "is_hls": self._is_hls_or_dash(src)}

    def resolve_stream(
        self,
        video_id: str,
        *,
        force_refresh: bool = False,
        preferred_format: str = "",
    ) -> dict[str, Any]:
        if not re.fullmatch(r"[A-Za-z0-9_-]{6,20}", video_id or ""):
            raise ValueError("Invalid video id")
        raw_pref = (preferred_format or "").strip().lower()
        pref = raw_pref if raw_pref in ("webm", "m4a") else ""

        if force_refresh:
            with self.db._write_lock, self.db._connect() as conn:
                conn.execute("DELETE FROM stream_cache WHERE video_id=?", (video_id,))
                conn.commit()
        else:
            cached = self.db.get_stream(video_id)
            if cached and self._mime_matches_preferred(cached.get("mime", ""), pref):
                return {
                    "url": cached["url"],
                    "mime": cached["mime"],
                    "headers": self._sanitize_headers(cached.get("headers")),
                    "cached": True,
                }
        if yt_dlp is None:
            raise RuntimeError("yt-dlp is not installed; audio playback is unavailable")
        with self._stream_locks_lock:
            lock = self._stream_locks.setdefault(video_id, threading.Lock())
        with lock:
            if not force_refresh:
                cached = self.db.get_stream(video_id)
                if cached and self._mime_matches_preferred(cached.get("mime", ""), pref):
                    return {
                        "url": cached["url"],
                        "mime": cached["mime"],
                        "headers": self._sanitize_headers(cached.get("headers")),
                        "cached": True,
                    }
            resolved: dict[str, Any] | None = None
            last_error: Exception | None = None
            attempts: tuple[tuple[str, dict[str, Any] | None], ...] = (
                ("https://music.youtube.com", None),
                ("https://www.youtube.com", None),
                (
                    "https://www.youtube.com",
                    {"extractor_args": {"youtube": {"player_client": ["default", "web_safari", "tv_embedded"]}}},
                ),
            )
            extract_pref = pref or "webm"
            for host, extra in attempts:
                try:
                    candidate = self._extract_stream_info(
                        video_id,
                        extra,
                        watch_host=host,
                        preferred_format=extract_pref,
                    )
                    resolved = candidate
                    if not candidate.get("is_hls"):
                        break
                except Exception as exc:
                    last_error = exc
            if not resolved:
                raise RuntimeError(f"Could not resolve audio stream: {last_error}")
            self.db.save_stream(
                video_id,
                resolved["url"],
                resolved["mime"],
                int(config.STREAM_CACHE_HOURS * 3600),
                headers=resolved["headers"],
            )
            return {
                "url": resolved["url"],
                "mime": resolved["mime"],
                "headers": resolved["headers"],
                "cached": False,
            }

    def get_offline_audio_file(self, video_id: str) -> dict[str, Any] | None:
        if not re.fullmatch(r"[A-Za-z0-9_-]{6,20}", video_id or ""):
            return None
        return self.db.get_offline_audio(video_id)

    def ensure_offline_audio_async(self, video_id: str, *, preferred_format: str = "") -> None:
        if not re.fullmatch(r"[A-Za-z0-9_-]{6,20}", video_id or ""):
            return
        if self.db.get_offline_audio(video_id) is not None:
            return
        with self._offline_lock:
            if video_id in self._offline_inflight:
                return
            self._offline_inflight.add(video_id)

        def _download() -> None:
            try:
                # Delay slightly so live playback receives priority bandwidth.
                time.sleep(2.5)
                resolved = self.resolve_stream(video_id, preferred_format=preferred_format)
                url = resolved["url"]
                if ".m3u8" in url.lower():
                    return
                mime = str(resolved.get("mime") or "audio/webm")
                ext = "webm" if "webm" in mime else "m4a"
                config.AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                target = config.AUDIO_CACHE_DIR / f"{video_id}.{ext}"
                temp = config.AUDIO_CACHE_DIR / f"{video_id}.{ext}.part"
                base_headers = self._sanitize_headers(resolved.get("headers"))

                chunk_size = 512 * 1024
                offset = 0
                total_size: int | None = None
                written = 0
                with open(temp, "wb") as out:
                    while True:
                        req_headers = dict(base_headers)
                        req_headers["Range"] = f"bytes={offset}-{offset + chunk_size - 1}"
                        req = urllib.request.Request(url, headers=req_headers)
                        with urllib.request.urlopen(req, timeout=30) as resp:
                            status = getattr(resp, "status", 200)
                            if status == 200:
                                while True:
                                    piece = resp.read(64 * 1024)
                                    if not piece:
                                        break
                                    out.write(piece)
                                    written += len(piece)
                                break
                            content_range = str(resp.headers.get("Content-Range") or "")
                            match = re.search(r"/(\d+)\s*$", content_range)
                            if match:
                                total_size = int(match.group(1))
                            part_bytes = 0
                            while True:
                                piece = resp.read(64 * 1024)
                                if not piece:
                                    break
                                out.write(piece)
                                part_bytes += len(piece)
                            written += part_bytes
                            offset += part_bytes
                            if part_bytes == 0:
                                break
                            if total_size is not None and offset >= total_size:
                                break
                if written < 1024:
                    temp.unlink(missing_ok=True)
                    return
                temp.replace(target)
                self.db.save_offline_audio(video_id, str(target), mime, written)
                self.db.prune_offline_audio(config.AUDIO_CACHE_MAX_BYTES)
            except Exception:
                try:
                    for part in config.AUDIO_CACHE_DIR.glob(f"{video_id}.*.part"):
                        part.unlink(missing_ok=True)
                except Exception:
                    pass
            finally:
                with self._offline_lock:
                    self._offline_inflight.discard(video_id)

        threading.Thread(target=_download, daemon=True).start()
