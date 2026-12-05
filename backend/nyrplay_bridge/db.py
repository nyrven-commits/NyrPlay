"""SQLite persistence for the NyrPlay library.

Every write goes through one lock and short-lived connections. WAL keeps
reads fast while the aggressive artist harvester writes in the background.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterable, Iterator

from . import text

SCHEMA = """
PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS artists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  description TEXT DEFAULT '',
  cover TEXT DEFAULT '',
  subscribers TEXT DEFAULT '',
  monthly_listeners TEXT DEFAULT '',
  harvested_at INTEGER DEFAULT 0,
  track_count INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_artists_norm ON artists(normalized_name);

CREATE TABLE IF NOT EXISTS albums (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist_id TEXT DEFAULT '',
  artist_name TEXT DEFAULT '',
  year TEXT DEFAULT '',
  cover TEXT DEFAULT '',
  album_type TEXT DEFAULT 'Album',
  track_count INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_albums_artist ON albums(artist_id);

CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  artist_id TEXT DEFAULT '',
  artist TEXT NOT NULL,
  normalized_artist TEXT NOT NULL,
  album_id TEXT DEFAULT '',
  album TEXT DEFAULT '',
  duration_sec INTEGER DEFAULT 0,
  year TEXT DEFAULT '',
  cover TEXT DEFAULT '',
  genre TEXT DEFAULT '',
  tags TEXT DEFAULT '',
  explicit INTEGER DEFAULT 0,
  format TEXT DEFAULT 'AAC',
  sample_rate TEXT DEFAULT '48 kHz',
  bit_depth TEXT DEFAULT '16-bit',
  source_type TEXT DEFAULT 'YouTube Music',
  source TEXT DEFAULT 'search',
  plays INTEGER DEFAULT 0,
  added_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_played_at INTEGER DEFAULT 0,
  dedupe_key TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracks_dedupe ON tracks(dedupe_key);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist_id);
CREATE INDEX IF NOT EXISTS idx_tracks_added ON tracks(added_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(normalized_title);

CREATE TABLE IF NOT EXISTS album_tracks (
  album_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  position INTEGER DEFAULT 0,
  PRIMARY KEY (album_id, track_id)
);
CREATE INDEX IF NOT EXISTS idx_album_tracks_track ON album_tracks(track_id);

CREATE TABLE IF NOT EXISTS interactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT DEFAULT 'local',
  track_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  weight REAL NOT NULL,
  query TEXT DEFAULT '',
  position_sec REAL DEFAULT 0,
  duration_sec REAL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interactions_time ON interactions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_interactions_track ON interactions(track_id);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stream_cache (
  video_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  mime TEXT DEFAULT 'audio/mp4',
  expires_at INTEGER NOT NULL,
  resolved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS search_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query TEXT NOT NULL,
  result_count INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
"""


class Database:
    def __init__(self, path: Path):
        self.path = Path(path)
        self._write_lock = threading.RLock()
        with self._connect() as conn:
            conn.executescript(SCHEMA)
            conn.commit()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.path), timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=15000")
        try:
            yield conn
        finally:
            conn.close()

    # ------------------------------------------------------------------ meta
    def get_meta(self, key: str, default: str | None = None) -> str | None:
        with self._connect() as conn:
            row = conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
            return row["value"] if row else default

    def set_meta(self, key: str, value: str) -> None:
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO meta(key,value) VALUES(?,?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, value),
            )
            conn.commit()

    def stats(self) -> dict[str, Any]:
        with self._connect() as conn:
            tracks = conn.execute("SELECT COUNT(*) c FROM tracks").fetchone()["c"]
            artists = conn.execute("SELECT COUNT(*) c FROM artists").fetchone()["c"]
            albums = conn.execute("SELECT COUNT(*) c FROM albums").fetchone()["c"]
            interactions = conn.execute("SELECT COUNT(*) c FROM interactions").fetchone()["c"]
            last_added = conn.execute("SELECT MAX(added_at) v FROM tracks").fetchone()["v"]
        return {
            "tracks": tracks,
            "artists": artists,
            "albums": albums,
            "interactions": interactions,
            "lastAddedAt": last_added or 0,
            "databasePath": str(self.path),
        }

    # --------------------------------------------------------------- artists
    def upsert_artist(self, artist: dict[str, Any]) -> None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO artists(id,name,normalized_name,description,cover,subscribers,
                                    monthly_listeners,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET
                  name=excluded.name,
                  normalized_name=excluded.normalized_name,
                  description=CASE WHEN excluded.description<>'' THEN excluded.description ELSE artists.description END,
                  cover=CASE WHEN excluded.cover<>'' THEN excluded.cover ELSE artists.cover END,
                  subscribers=CASE WHEN excluded.subscribers<>'' THEN excluded.subscribers ELSE artists.subscribers END,
                  monthly_listeners=CASE WHEN excluded.monthly_listeners<>'' THEN excluded.monthly_listeners ELSE artists.monthly_listeners END,
                  updated_at=excluded.updated_at
                """,
                (
                    artist["id"],
                    artist.get("name", "Unknown Artist"),
                    text.normalize(artist.get("name", "")),
                    artist.get("description", ""),
                    artist.get("cover", ""),
                    artist.get("subscribers", ""),
                    artist.get("monthlyListeners", ""),
                    now,
                    now,
                ),
            )
            conn.commit()

    def mark_artist_harvested(self, artist_id: str) -> None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "UPDATE artists SET harvested_at=?, updated_at=?, "
                "track_count=(SELECT COUNT(*) FROM tracks WHERE artist_id=?) WHERE id=?",
                (now, now, artist_id, artist_id),
            )
            conn.commit()

    def get_artist(self, artist_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM artists WHERE id=?", (artist_id,)).fetchone()
            return dict(row) if row else None

    def find_artist_by_name(self, name: str) -> dict[str, Any] | None:
        normalized = text.normalize(name)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM artists WHERE normalized_name=? ORDER BY track_count DESC LIMIT 1",
                (normalized,),
            ).fetchone()
            if row:
                return dict(row)
            if len(normalized) >= 4:
                row = conn.execute(
                    "SELECT * FROM artists WHERE normalized_name LIKE ? "
                    "ORDER BY track_count DESC LIMIT 1",
                    (f"%{normalized}%",),
                ).fetchone()
            return dict(row) if row else None

    def list_artists(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM artists ORDER BY track_count DESC, name ASC LIMIT ?", (limit,)
            ).fetchall()
            return [dict(r) for r in rows]

    # ---------------------------------------------------------------- albums
    def upsert_album(self, album: dict[str, Any]) -> None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO albums(id,title,artist_id,artist_name,year,cover,album_type,
                                   track_count,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET
                  title=excluded.title,
                  artist_id=CASE WHEN excluded.artist_id<>'' THEN excluded.artist_id ELSE albums.artist_id END,
                  artist_name=CASE WHEN excluded.artist_name<>'' THEN excluded.artist_name ELSE albums.artist_name END,
                  year=CASE WHEN excluded.year<>'' THEN excluded.year ELSE albums.year END,
                  cover=CASE WHEN excluded.cover<>'' THEN excluded.cover ELSE albums.cover END,
                  album_type=CASE WHEN excluded.album_type<>'' THEN excluded.album_type ELSE albums.album_type END,
                  track_count=MAX(albums.track_count, excluded.track_count),
                  updated_at=excluded.updated_at
                """,
                (
                    album["id"],
                    album.get("title", "Unknown Album"),
                    album.get("artistId", ""),
                    album.get("artist", ""),
                    str(album.get("year", "") or ""),
                    album.get("cover", ""),
                    album.get("albumType", "Album"),
                    int(album.get("trackCount", 0) or 0),
                    now,
                    now,
                ),
            )
            conn.commit()

    def link_album_track(self, album_id: str, track_id: str, position: int) -> None:
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO album_tracks(album_id,track_id,position) VALUES(?,?,?)",
                (album_id, track_id, position),
            )
            conn.commit()

    def get_album(self, album_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM albums WHERE id=?", (album_id,)).fetchone()
            return dict(row) if row else None

    def list_albums(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT a.*, COUNT(at.track_id) AS linked_tracks
                FROM albums a LEFT JOIN album_tracks at ON at.album_id=a.id
                GROUP BY a.id ORDER BY a.updated_at DESC LIMIT ?
                """,
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]

    def albums_for_artist(self, artist_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM albums WHERE artist_id=? ORDER BY year DESC, title ASC",
                (artist_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    # ---------------------------------------------------------------- tracks
    def upsert_track(self, track: dict[str, Any]) -> tuple[bool, str]:
        """Insert a track unless its identity already exists.

        Returns ``(inserted, track_id)``. Existing rows only get better
        metadata (cover/album/year), never a reset of local play history.
        """
        now = int(time.time())
        key = track.get("dedupeKey") or text.dedupe_key(
            track.get("title", ""), track.get("artist", ""), int(track.get("durationSec", 0) or 0)
        )
        with self._write_lock, self._connect() as conn:
            by_id = conn.execute("SELECT id FROM tracks WHERE id=?", (track["id"],)).fetchone()
            if by_id:
                conn.execute(
                    "UPDATE tracks SET cover=CASE WHEN ?<>'' THEN ? ELSE cover END, "
                    "album=CASE WHEN ?<>'' THEN ? ELSE album END, updated_at=? WHERE id=?",
                    (
                        track.get("cover", ""), track.get("cover", ""),
                        track.get("album", ""), track.get("album", ""),
                        now, track["id"],
                    ),
                )
                conn.commit()
                return False, track["id"]

            by_key = conn.execute(
                "SELECT id FROM tracks WHERE dedupe_key=?", (key,)
            ).fetchone()
            if by_key:
                conn.execute(
                    "UPDATE tracks SET cover=CASE WHEN ?<>'' THEN ? ELSE cover END, updated_at=? WHERE id=?",
                    (track.get("cover", ""), track.get("cover", ""), now, by_key["id"]),
                )
                conn.commit()
                return False, by_key["id"]

            conn.execute(
                """
                INSERT INTO tracks(id,video_id,title,normalized_title,artist_id,artist,
                  normalized_artist,album_id,album,duration_sec,year,cover,genre,tags,
                  explicit,format,sample_rate,bit_depth,source_type,source,plays,
                  added_at,updated_at,last_played_at,dedupe_key)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    track["id"],
                    track.get("videoId", track["id"]),
                    track.get("title", "Unknown Title"),
                    text.normalize(track.get("title", "")),
                    track.get("artistId", ""),
                    track.get("artist", "Unknown Artist"),
                    text.normalize(track.get("artist", "")),
                    track.get("albumId", ""),
                    track.get("album", ""),
                    int(track.get("durationSec", 0) or 0),
                    str(track.get("year", "") or ""),
                    track.get("cover", ""),
                    track.get("genre", ""),
                    track.get("tags", ""),
                    int(bool(track.get("explicit"))),
                    track.get("format", "AAC"),
                    track.get("sampleRate", "48 kHz"),
                    track.get("bitDepth", "16-bit"),
                    track.get("sourceType", "YouTube Music"),
                    track.get("source", "search"),
                    int(track.get("plays", 0) or 0),
                    now,
                    now,
                    0,
                    key,
                ),
            )
            conn.commit()
            return True, track["id"]

    def bump_track_play(self, track_id: str) -> None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "UPDATE tracks SET plays=plays+1,last_played_at=? WHERE id=?",
                (now, track_id),
            )
            conn.commit()

    def get_track(self, track_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM tracks WHERE id=?", (track_id,)).fetchone()
            return dict(row) if row else None

    def list_tracks(
        self,
        limit: int = 500,
        offset: int = 0,
        order: str = "added",
        artist_id: str | None = None,
        ids: Iterable[str] | None = None,
    ) -> list[dict[str, Any]]:
        order_sql = {
            "added": "added_at DESC",
            "plays": "plays DESC, last_played_at DESC",
            "title": "normalized_title ASC",
            "recent": "last_played_at DESC",
        }.get(order, "added_at DESC")
        where, params = [], []
        if artist_id:
            where.append("artist_id=?")
            params.append(artist_id)
        if ids is not None:
            id_list = list(ids)
            if not id_list:
                return []
            where.append(f"id IN ({','.join('?' for _ in id_list)})")
            params.extend(id_list)
        clause = f"WHERE {' AND '.join(where)}" if where else ""
        params.extend([limit, offset])
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM tracks {clause} ORDER BY {order_sql} LIMIT ? OFFSET ?",
                params,
            ).fetchall()
            return [dict(r) for r in rows]

    def album_tracks(self, album_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT t.* FROM album_tracks at JOIN tracks t ON t.id=at.track_id
                WHERE at.album_id=? ORDER BY at.position ASC
                """,
                (album_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def tracks_for_model(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id,title,artist,album,genre,tags,year,plays,added_at,last_played_at,"
                "duration_sec,cover,artist_id,album_id FROM tracks"
            ).fetchall()
            return [dict(r) for r in rows]

    def count_tracks(self) -> int:
        with self._connect() as conn:
            return conn.execute("SELECT COUNT(*) c FROM tracks").fetchone()["c"]

    def delete_track(self, track_id: str) -> None:
        with self._write_lock, self._connect() as conn:
            conn.execute("DELETE FROM tracks WHERE id=?", (track_id,))
            conn.execute("DELETE FROM album_tracks WHERE track_id=?", (track_id,))
            conn.commit()

    # ----------------------------------------------------------- interactions
    def add_interaction(
        self,
        track_id: str,
        kind: str,
        weight: float,
        query: str = "",
        position_sec: float = 0,
        duration_sec: float = 0,
        account_id: str = "local",
    ) -> None:
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO interactions(account_id,track_id,kind,weight,query,"
                "position_sec,duration_sec,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (account_id, track_id, kind, weight, query, position_sec, duration_sec, int(time.time())),
            )
            conn.commit()

    def interactions(self, days: int = 3650) -> list[dict[str, Any]]:
        cutoff = int(time.time() - days * 86400)
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM interactions WHERE created_at>=? ORDER BY created_at DESC",
                (cutoff,),
            ).fetchall()
            return [dict(r) for r in rows]

    def interaction_count(self) -> int:
        with self._connect() as conn:
            return conn.execute("SELECT COUNT(*) c FROM interactions").fetchone()["c"]

    def log_search(self, query: str, result_count: int) -> None:
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO search_log(query,result_count,created_at) VALUES(?,?,?)",
                (query, result_count, int(time.time())),
            )
            conn.commit()

    # ------------------------------------------------------------------ jobs
    def create_job(self, kind: str, payload: dict[str, Any]) -> str:
        job_id = f"job_{uuid.uuid4().hex[:12]}"
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO jobs(id,kind,status,payload,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (job_id, kind, "queued", json.dumps(payload), now, now),
            )
            conn.commit()
        return job_id

    def update_job(self, job_id: str, payload: dict[str, Any], status: str | None = None) -> None:
        with self._write_lock, self._connect() as conn:
            if status:
                conn.execute(
                    "UPDATE jobs SET payload=?,status=?,updated_at=? WHERE id=?",
                    (json.dumps(payload), status, int(time.time()), job_id),
                )
            else:
                conn.execute(
                    "UPDATE jobs SET payload=?,updated_at=? WHERE id=?",
                    (json.dumps(payload), int(time.time()), job_id),
                )
            conn.commit()

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
            if not row:
                return None
            result = dict(row)
            result["payload"] = json.loads(result["payload"])
            return result

    def running_job_for_artist(self, artist_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM jobs WHERE kind='artist_harvest' AND status IN ('queued','running') "
                "ORDER BY created_at DESC LIMIT 20"
            ).fetchall()
        for row in rows:
            payload = json.loads(row["payload"])
            if payload.get("artistId") == artist_id:
                result = dict(row)
                result["payload"] = payload
                return result
        return None

    # ---------------------------------------------------------- stream cache
    def get_stream(self, video_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM stream_cache WHERE video_id=? AND expires_at>?",
                (video_id, int(time.time())),
            ).fetchone()
            return dict(row) if row else None

    def save_stream(self, video_id: str, url: str, mime: str, ttl_seconds: int) -> None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO stream_cache(video_id,url,mime,expires_at,resolved_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(video_id) DO UPDATE SET url=excluded.url,mime=excluded.mime,"
                "expires_at=excluded.expires_at,resolved_at=excluded.resolved_at",
                (video_id, url, mime, now + ttl_seconds, now),
            )
            conn.commit()
