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
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Iterable

from . import config, text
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
    "worldwide",
    "electronic",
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


def track_dto(row: dict[str, Any]) -> dict[str, Any]:
    track_id = row["id"]
    cached = _TRACK_CACHE.get(track_id)
    if cached and cached.get("updatedAt") == row.get("updated_at"):
        dto = dict(cached)
        dto["plays"] = int(row.get("plays") or 0)
        dto["addedAt"] = text.relative_time(row.get("added_at"))
        dto["streamUrl"] = f"http://127.0.0.1:{config.BRIDGE_PORT}/api/stream/{track_id}"
        return dto
    dto = {
        "id": track_id,
        "videoId": row.get("video_id") or track_id,
        "title": row.get("title") or "Unknown Title",
        "artist": row.get("artist") or "Unknown Artist",
        "artistId": row.get("artist_id") or "",
        "album": row.get("album") or "",
        "albumId": row.get("album_id") or "",
        "durationSec": int(row.get("duration_sec") or 0),
        "durationLabel": text.duration_label(int(row.get("duration_sec") or 0)),
        "format": row.get("format") or "AAC",
        "sampleRate": row.get("sample_rate") or "48 kHz",
        "bitDepth": row.get("bit_depth") or "16-bit",
        "sourceType": row.get("source_type") or "YouTube Music",
        "genre": row.get("genre") or "",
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
    def _normalise_song(
        self,
        item: dict[str, Any],
        *,
        source: str = "search",
        album: dict[str, Any] | None = None,
        position: int = 0,
    ) -> tuple[bool, str] | None:
        video_id = item.get("videoId") or item.get("video_id")
        if not video_id:
            return None
        title = item.get("title") or (item.get("videoDetails") or {}).get("title") or "Unknown Title"
        names, ids = _artist_names(item)
        if not names and album:
            names = [album.get("artist") or ""]
            ids = [album.get("artistId") or ""]
        artist = ", ".join([name for name in names if name]) or "Unknown Artist"
        artist_id = ""
        for index, name in enumerate(names):
            if name:
                artist_id = ids[index] if index < len(ids) else ""
                break
        # Album tracks belong to the album artist even when a guest is credited.
        if album and album.get("artistId"):
            artist_id = album["artistId"]
        if not artist_id:
            artist_id = "name:" + text.normalize(artist)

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

        seconds = text.parse_duration(
            item.get("duration_seconds")
            if item.get("duration_seconds") is not None
            else item.get("duration")
            or item.get("length")
            or (item.get("videoDetails") or {}).get("lengthSeconds")
        )
        cover = _as_thumb(item) or (album or {}).get("cover") or ""
        year = str(item.get("year") or (album or {}).get("year") or "")
        tags = ",".join(
            part
            for part in (
                (album or {}).get("albumType") or "",
                text.version_tag(title),
                year,
            )
            if part
        )
        track = {
            "id": video_id,
            "videoId": video_id,
            "title": title,
            "artist": artist,
            "artistId": artist_id,
            "album": album_name,
            "albumId": album_id,
            "durationSec": seconds,
            "year": year,
            "cover": cover,
            "genre": item.get("genre") or "",
            "tags": tags,
            "explicit": bool(item.get("isExplicit")),
            "format": "AAC",
            "sampleRate": "48 kHz",
            "bitDepth": "16-bit",
            "sourceType": "YouTube Music",
            "source": source,
            "dedupeKey": text.dedupe_key(title, artist, seconds),
        }
        inserted, track_id = self.db.upsert_track(track)
        if album_id and album_name:
            album_record = {
                "id": album_id,
                "title": album_name,
                "artistId": artist_id,
                "artist": artist,
                "year": year,
                "cover": cover,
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
    def search(self, query: str, limit: int = 40, expand: bool = True) -> dict[str, Any]:
        query = (query or "").strip()
        if not query:
            return self._empty_search(query)
        hint = self._extract_artist_hint(query)

        searches: dict[str, list[dict[str, Any]]] = {}
        tasks = {
            "songs": ("songs", max(10, min(50, limit))),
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
        inserted_ids: list[str] = []
        for index, item in enumerate(songs):
            result = self._normalise_song(item, source="search", position=index)
            if result and result[1]:
                inserted_ids.append(result[1])
        for item in searches.get("albums") or []:
            self._album_dict(item)
        for item in (searches.get("artists") or []) + (searches.get("hint_artists") or []):
            self._artist_dict(item)

        primary_artist = self._pick_primary_artist(
            query, hint, songs, searches.get("artists") or [], searches.get("hint_artists") or []
        )
        primary = None
        if primary_artist:
            primary = self._ensure_artist_stub(primary_artist)

        title_hint = self._extract_title_hint(query, primary["name"] if primary else "")
        focus_artist = False
        if primary:
            normalized_query = text.normalize(query)
            normalized_artist = text.normalize(primary.get("name") or "")
            focus_artist = bool(normalized_artist and normalized_artist in normalized_query)
            if not focus_artist and songs:
                top_title = songs[0].get("title") or ""
                focus_artist = text.similarity(query, top_title) >= 0.78
            if not focus_artist and hint:
                focus_artist = text.similarity(hint, primary.get("name") or "") >= 0.7
        ranked = self.engine.rank_tracks(
            query,
            resolved_artist_id=primary["id"] if primary else None,
            resolved_artist_name=primary["name"] if primary else None,
            limit=limit,
            focus_artist=focus_artist,
            title_hint=title_hint,
        )
        ranked_rows = self.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=limit)
        rows_by_id = {row["id"]: row for row in ranked_rows}
        score_by_id = {item["trackId"]: item for item in ranked}
        tracks = []
        for item in ranked:
            row = rows_by_id.get(item["trackId"])
            if not row:
                continue
            dto = track_dto(row)
            dto["score"] = item["score"]
            dto["reasons"] = item["reasons"]
            tracks.append(dto)

        artists = []
        seen_artists = set()
        for item in (searches.get("hint_artists") or []) + (searches.get("artists") or []):
            payload = self._artist_dict(item)
            if payload and payload["id"] not in seen_artists:
                seen_artists.add(payload["id"])
                artists.append(
                    {
                        "id": payload["id"],
                        "name": payload["name"],
                        "cover": payload["cover"],
                        "subscribers": payload["subscribers"],
                        "monthlyListeners": payload["monthlyListeners"],
                        "tracksInLibrary": self._artist_track_count(payload["id"]),
                    }
                )

        albums = []
        seen_albums = set()
        for item in searches.get("albums") or []:
            payload = self._album_dict(item)
            if payload and payload["id"] not in seen_albums:
                seen_albums.add(payload["id"])
                albums.append(
                    {
                        "id": payload["id"],
                        "title": payload["title"],
                        "artist": payload["artist"],
                        "artistId": payload["artistId"],
                        "year": payload["year"],
                        "cover": payload["cover"],
                        "trackCount": payload["trackCount"],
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
        harvest = None
        if primary and expand:
            harvest = self.maybe_start_harvest(primary)
        return {
            "query": query,
            "tracks": tracks,
            "artists": artists,
            "albums": albums,
            "playlists": playlists,
            "primaryArtist": primary,
            "harvest": harvest,
            "librarySize": self.db.count_tracks(),
            "newInSearch": len(inserted_ids),
        }

    def _empty_search(self, query: str) -> dict[str, Any]:
        ranked = self.engine.recommend(limit=24)
        rows = self.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=24)
        rows_by_id = {row["id"]: row for row in rows}
        tracks = []
        for item in ranked:
            row = rows_by_id.get(item["trackId"])
            if row:
                dto = track_dto(row)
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
            "librarySize": self.db.count_tracks(),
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
    def extract_playlist_id(url_or_id: str) -> str:
        raw = (url_or_id or "").strip()
        match = re.search(r"[?&]list=([A-Za-z0-9_-]+)", raw)
        candidate = match.group(1) if match else raw
        candidate = candidate.split("&")[0].strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{10,80}", candidate):
            raise ValueError("Enter a public YouTube Music playlist link or playlist ID.")
        return candidate

    def import_playlist(self, url_or_id: str) -> dict[str, Any]:
        playlist_id = self.extract_playlist_id(url_or_id)
        try:
            data = self._yt().get_playlist(playlist_id, limit=None)
        except YTMusicError as exc:
            raise ValueError(f"YouTube Music could not load that playlist: {exc}") from exc
        if not data:
            raise ValueError("That playlist is private, empty, or unavailable.")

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
        title = data.get("title") or "YouTube Music playlist"

        track_ids: list[str] = []
        seen: set[str] = set()
        new_tracks = 0
        for index, item in enumerate(data.get("tracks") or []):
            if not isinstance(item, dict) or not item.get("videoId"):
                continue
            result = self._normalise_song(item, source="playlist", position=index)
            if not result:
                continue
            inserted, track_id = result
            if inserted:
                new_tracks += 1
            if track_id not in seen:
                seen.add(track_id)
                track_ids.append(track_id)

        rows = self.db.list_tracks(ids=track_ids, limit=max(1, len(track_ids)))
        rows_by_id = {row["id"]: row for row in rows}
        tracks = [track_dto(rows_by_id[track_id]) for track_id in track_ids if track_id in rows_by_id]
        self.engine.invalidate()
        return {
            "playlist": {
                "id": playlist_id,
                "title": title,
                "author": author,
                "cover": cover or (tracks[0]["cover"] if tracks else ""),
                "trackCount": len(tracks),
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
        candidates = self._safe_search(f"{title} {artist}", "songs", 1)
        best: dict[str, Any] | None = None
        best_score = 0.0
        normalized_title = text.normalize(title)
        for candidate in candidates:
            if not candidate.get("videoId"):
                continue
            seconds = text.parse_duration(
                candidate.get("duration") or candidate.get("length") or ""
            )
            if seconds and seconds < 45:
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
        if best is not None and best_score >= 0.52:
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

    def _hits_from_apple(self, country: str, limit: int) -> list[dict[str, Any]]:
        current_year = time.localtime().tm_year
        chart = [
            item
            for item in self._apple_chart(country)
            if self._chart_item_allowed(item, current_year)
        ]
        if not chart:
            return []
        resolve_count = min(len(chart), max(limit + 6, 18))
        resolved: dict[int, dict[str, Any] | None] = {}
        with ThreadPoolExecutor(max_workers=min(8, resolve_count)) as pool:
            futures = {
                pool.submit(self._resolve_chart_song, chart[index]): index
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
        for index in sorted(resolved):
            candidate = resolved[index]
            if not candidate:
                continue
            result = self._normalise_song(candidate, source="charts", position=index)
            if not result:
                continue
            row = self.db.get_track(result[1])
            if not row:
                continue
            dto = track_dto(row)
            dedupe = (
                f"{text.normalize(str(dto.get('title') or ''))}|"
                f"{text.normalize(str(dto.get('artist') or ''))}"
            )
            if dedupe in seen:
                continue
            seen.add(dedupe)
            dto["chartRank"] = index + 1
            tracks.append(dto)
            if len(tracks) >= limit:
                break
        return tracks

    def _hits_from_yt_chart(self, country: str, limit: int) -> list[dict[str, Any]]:
        tracks: list[dict[str, Any]] = []
        seen: set[str] = set()
        current_year = time.localtime().tm_year
        sources = [country]
        if country.upper() != "ZZ":
            sources.append("ZZ")
        for chart_country in sources:
            if len(tracks) >= limit:
                break
            playlist_id = self._chart_playlist_id(chart_country)
            if not playlist_id:
                continue
            playlist = self._yt().get_playlist(playlist_id, limit=max(limit * 3, 45))
            for index, song in enumerate(playlist.get("tracks") or []):
                video_id = song.get("videoId") or song.get("video_id")
                if not video_id or video_id in seen:
                    continue
                names, _ = _artist_names(song)
                artist_text = text.normalize(" ".join(names))
                haystack = text.normalize(f"{song.get('title') or ''} {artist_text}")
                if any(term in haystack for term in _CHART_STALE_TERMS):
                    continue
                if any(name in artist_text for name in _CHART_BLOCKED_ARTISTS):
                    continue
                seen.add(video_id)
                self._normalise_song(song, source="charts", position=index)
                row = self.db.get_track(video_id)
                if not row:
                    continue
                dto = track_dto(row)
                year = str(dto.get("year") or "")
                if year.isdigit() and int(year) < current_year - 8:
                    continue
                tracks.append(dto)
                if len(tracks) >= limit:
                    break
        return tracks


    # ---------------------------------------------------------------- discover
    def discover(self, country: str = "ID", limit: int = 30) -> dict[str, Any]:
        if self.db.count_tracks() >= 20:
            ranked = self.engine.recommend(limit=limit)
            rows = self.db.list_tracks(ids=[item["trackId"] for item in ranked], limit=limit)
            by_id = {row["id"]: row for row in rows}
            tracks = []
            for item in ranked:
                row = by_id.get(item["trackId"])
                if row:
                    dto = track_dto(row)
                    dto["reasons"] = item["reasons"]
                    tracks.append(dto)
            return {"tracks": tracks, "source": "personalised", "country": country}
        result = self.hits(country=country, limit=min(18, limit))
        if result.get("tracks"):
            return result
        return {"tracks": [], "source": "empty", "country": country}

    def hits(self, country: str = "ID", limit: int = 18) -> dict[str, Any]:
        """Current chart tracks for the Hits shelf, independent of library size."""
        cache_key = f"{country.upper()}:{limit}"
        now = time.time()
        with self._hits_lock:
            cached = self._hits_cache.get(cache_key)
        if cached and now - cached[0] < 2 * 3600:
            return cached[1]

        tracks = self._hits_from_apple(country, limit)
        source = "apple-chart"
        if not tracks:
            tracks = self._hits_from_yt_chart(country, limit)
            source = "yt-chart"
        self.engine.invalidate()
        result = {"tracks": tracks, "source": source, "country": country}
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
    def resolve_stream(self, video_id: str) -> dict[str, Any]:
        if not re.fullmatch(r"[A-Za-z0-9_-]{6,20}", video_id or ""):
            raise ValueError("Invalid video id")
        cached = self.db.get_stream(video_id)
        if cached:
            return {"url": cached["url"], "mime": cached["mime"], "cached": True}
        if yt_dlp is None:
            raise RuntimeError("yt-dlp is not installed; audio playback is unavailable")
        with self._stream_locks_lock:
            lock = self._stream_locks.setdefault(video_id, threading.Lock())
        with lock:
            cached = self.db.get_stream(video_id)
            if cached:
                return {"url": cached["url"], "mime": cached["mime"], "cached": True}
            options = {
                "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "skip_download": True,
                "cachedir": False,
                "retries": 2,
                "socket_timeout": 20,
            }
            with yt_dlp.YoutubeDL(options) as downloader:
                info = downloader.extract_info(
                    f"https://music.youtube.com/watch?v={video_id}", download=False
                )
            if not info:
                raise RuntimeError("No audio stream returned by YouTube Music")
            url = info.get("url")
            if not url:
                formats = [f for f in info.get("formats") or [] if f.get("url") and f.get("acodec") != "none"]
                if not formats:
                    raise RuntimeError("No playable audio format found")
                formats.sort(key=lambda f: (f.get("ext") == "m4a", f.get("abr") or 0), reverse=True)
                url = formats[0]["url"]
            mime = "audio/mp4"
            ext = info.get("ext") or ""
            acodec = info.get("acodec") or ""
            if ext == "webm" or "opus" in acodec:
                mime = "audio/webm"
            self.db.save_stream(video_id, url, mime, int(config.STREAM_CACHE_HOURS * 3600))
            return {"url": url, "mime": mime, "cached": False}
