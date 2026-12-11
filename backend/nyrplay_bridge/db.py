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

SCHEMA_VERSION = 2


class SchemaVersionError(sqlite3.DatabaseError):
    """Raised when the database schema version is newer than this binary supports."""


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

CREATE TABLE IF NOT EXISTS catalog_tracks (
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
  version_type TEXT DEFAULT 'unknown',
  version_confidence REAL DEFAULT 0.0,
  is_tiktok_viral INTEGER DEFAULT 0,
  viral_source TEXT DEFAULT '',
  verification_status TEXT DEFAULT 'pending',
  verification_notes TEXT DEFAULT '',
  validation_score REAL DEFAULT 0.0,
  catalog_status TEXT DEFAULT 'candidate',
  provenance_provider TEXT DEFAULT 'ytmusicapi',
  provenance_source_id TEXT DEFAULT '',
  provenance_raw_metadata TEXT DEFAULT '{}',
  provenance_fetched_at INTEGER DEFAULT 0,
  provenance_updated_at INTEGER DEFAULT 0,
  added_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_dedupe ON catalog_tracks(video_id);
CREATE INDEX IF NOT EXISTS idx_catalog_artist ON catalog_tracks(artist_id);
CREATE INDEX IF NOT EXISTS idx_catalog_status ON catalog_tracks(catalog_status);
CREATE INDEX IF NOT EXISTS idx_catalog_verification ON catalog_tracks(verification_status);
CREATE INDEX IF NOT EXISTS idx_catalog_version ON catalog_tracks(version_type);
CREATE INDEX IF NOT EXISTS idx_catalog_title ON catalog_tracks(normalized_title);

CREATE TABLE IF NOT EXISTS user_library (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'local',
  catalog_track_id TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  added_via TEXT DEFAULT 'manual',
  source_search_query TEXT DEFAULT '',
  is_favorite INTEGER DEFAULT 0,
  play_count INTEGER DEFAULT 0,
  last_played_at INTEGER DEFAULT 0,
  FOREIGN KEY (catalog_track_id) REFERENCES catalog_tracks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_library_user ON user_library(user_id);
CREATE INDEX IF NOT EXISTS idx_library_catalog ON user_library(catalog_track_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_library_user_track ON user_library(user_id, catalog_track_id);

CREATE TABLE IF NOT EXISTS catalog_sources (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  raw_metadata TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(provider, external_id, entity_type)
);
CREATE INDEX IF NOT EXISTS idx_sources_provider ON catalog_sources(provider);
CREATE INDEX IF NOT EXISTS idx_sources_entity ON catalog_sources(entity_type);

CREATE TABLE IF NOT EXISTS catalog_validation_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER DEFAULT 0,
  error TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS track_versions (
  id TEXT PRIMARY KEY,
  canonical_track_id TEXT NOT NULL,
  version_track_id TEXT NOT NULL,
  version_type TEXT NOT NULL,
  confidence REAL DEFAULT 1.0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (canonical_track_id) REFERENCES catalog_tracks(id) ON DELETE CASCADE,
  FOREIGN KEY (version_track_id) REFERENCES catalog_tracks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_versions_canonical ON track_versions(canonical_track_id);
CREATE INDEX IF NOT EXISTS idx_versions_type ON track_versions(version_type);

CREATE TABLE IF NOT EXISTS user_taste_profile (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'local',
  preferred_genres TEXT DEFAULT '{}',
  preferred_artists TEXT DEFAULT '{}',
  preferred_moods TEXT DEFAULT '{}',
  preferred_versions TEXT DEFAULT '{}',
  listening_patterns TEXT DEFAULT '{}',
  positive_signals TEXT DEFAULT '{}',
  negative_signals TEXT DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_taste_user ON user_taste_profile(user_id);

CREATE TABLE IF NOT EXISTS recommendation_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL DEFAULT 'local',
  track_id TEXT NOT NULL,
  recommendation_type TEXT NOT NULL,
  score REAL NOT NULL,
  reasons TEXT DEFAULT '[]',
  was_played INTEGER DEFAULT 0,
  was_skipped INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rec_history_user ON recommendation_history(user_id);
CREATE INDEX IF NOT EXISTS idx_rec_history_track ON recommendation_history(track_id);
CREATE INDEX IF NOT EXISTS idx_rec_history_type ON recommendation_history(recommendation_type);

CREATE TABLE IF NOT EXISTS search_cache (
  id TEXT PRIMARY KEY,
  query TEXT NOT NULL,
  normalized_query TEXT NOT NULL,
  results TEXT NOT NULL,
  filters TEXT DEFAULT '{}',
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_cache_query ON search_cache(normalized_query);
CREATE INDEX IF NOT EXISTS idx_search_cache_expires ON search_cache(expires_at);

CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  source_provider TEXT NOT NULL,
  source_identifier TEXT NOT NULL,
  payload TEXT NOT NULL,
  stats TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER DEFAULT 0,
  error TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_status ON import_jobs(status);
CREATE INDEX IF NOT EXISTS idx_import_jobs_provider ON import_jobs(source_provider);
"""

MIGRATION_V2_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS user_profiles (
      firebase_uid TEXT PRIMARY KEY CHECK(length(trim(firebase_uid)) > 0),
      email TEXT NOT NULL CHECK(length(trim(email)) > 0),
      display_name TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      email_verified INTEGER NOT NULL DEFAULT 0 CHECK(email_verified IN (0, 1)),
      legacy_account_id TEXT UNIQUE REFERENCES accounts(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_seen_at INTEGER
    )
    """.strip(),
    "CREATE INDEX IF NOT EXISTS idx_user_profiles_email ON user_profiles(email)",
)


def _base_schema_statements() -> list[str]:
    statements: list[str] = []
    for raw in SCHEMA.split(";"):
        stmt = raw.strip()
        if not stmt or stmt.upper().startswith("PRAGMA JOURNAL_MODE"):
            continue
        statements.append(stmt)
    return statements


class Database:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._write_lock = threading.RLock()
        self._migrate_legacy_database()
        self._initialize_schema()

    def _initialize_schema(self) -> None:
        """Initialize base schema and apply additive migrations atomically."""
        with self._write_lock, self._connect() as conn:
            current_version = int(conn.execute("PRAGMA user_version").fetchone()[0])
            if current_version > SCHEMA_VERSION:
                raise SchemaVersionError(
                    f"Unsupported database schema version {current_version}; "
                    f"maximum supported version is {SCHEMA_VERSION}."
                )

            conn.execute("PRAGMA journal_mode=WAL")

            if current_version == SCHEMA_VERSION:
                has_profiles = conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_profiles'"
                ).fetchone()
                meta_row = conn.execute(
                    "SELECT value FROM meta WHERE key='schema_version'"
                ).fetchone()
                if has_profiles is not None and meta_row is not None and meta_row[0] == str(SCHEMA_VERSION):
                    self._ensure_runtime_columns(conn)
                    conn.commit()
                    self._assert_foreign_keys_clean(conn)
                    return

            conn.execute("BEGIN IMMEDIATE")
            try:
                if current_version < 2:
                    for stmt in _base_schema_statements():
                        conn.execute(stmt)
                self._migrate_v1_to_v2(conn)
                self._ensure_runtime_columns(conn)
                self._record_schema_version(conn, SCHEMA_VERSION)
                self._assert_foreign_keys_clean(conn)
                conn.commit()
            except Exception:
                if conn.in_transaction:
                    conn.rollback()
                raise

    def _migrate_v1_to_v2(self, conn: sqlite3.Connection) -> None:
        """Apply additive v1 -> v2 DDL creating Firebase-linked user_profiles."""
        for stmt in MIGRATION_V2_STATEMENTS:
            conn.execute(stmt)

    @staticmethod
    def _ensure_runtime_columns(conn: sqlite3.Connection) -> None:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_interactions_account "
            "ON interactions(account_id, created_at DESC)"
        )
        stream_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(stream_cache)").fetchall()
        }
        if "headers_json" not in stream_cols:
            conn.execute("ALTER TABLE stream_cache ADD COLUMN headers_json TEXT DEFAULT '{}'")
        track_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(tracks)").fetchall()
        }
        if "category" not in track_cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN category TEXT DEFAULT 'Official Musik'")

    @staticmethod
    def _ensure_played_table(conn: sqlite3.Connection) -> None:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_played_tracks (
              account_id TEXT NOT NULL,
              track_id TEXT NOT NULL,
              play_count INTEGER NOT NULL DEFAULT 1,
              last_played_at INTEGER NOT NULL,
              first_played_at INTEGER NOT NULL,
              PRIMARY KEY (account_id, track_id)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_user_played_account "
            "ON user_played_tracks(account_id, last_played_at DESC)"
        )

    @staticmethod
    def _ensure_offline_table(conn: sqlite3.Connection) -> None:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS offline_audio_cache (
              video_id TEXT PRIMARY KEY,
              file_path TEXT NOT NULL,
              mime TEXT DEFAULT 'audio/mp4',
              size_bytes INTEGER DEFAULT 0,
              updated_at INTEGER NOT NULL,
              last_accessed_at INTEGER NOT NULL
            )
            """
        )

    @staticmethod
    def _record_schema_version(conn: sqlite3.Connection, version: int) -> None:
        conn.execute(f"PRAGMA user_version={int(version)}")
        conn.execute(
            "INSERT INTO meta(key,value) VALUES('schema_version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (str(int(version)),),
        )

    @staticmethod
    def _assert_foreign_keys_clean(conn: sqlite3.Connection) -> None:
        violations = conn.execute("PRAGMA foreign_key_check").fetchall()
        if violations:
            raise sqlite3.DatabaseError(
                f"SQLite foreign_key_check detected {len(violations)} violation(s)."
            )

    def _migrate_legacy_database(self) -> None:
        """Copy legacy library.db to nyrplay.db once, using SQLite backup API.

        The source database is never deleted or modified. Migration writes a
        temporary file and atomically moves it into place after integrity_check.
        """
        legacy = self.path.with_name("library.db")
        if self.path.exists() or not legacy.exists():
            return
        temporary = self.path.with_name(self.path.name + ".migrating")
        if temporary.exists():
            temporary.unlink()
        source = sqlite3.connect(str(legacy), timeout=15)
        target = sqlite3.connect(str(temporary), timeout=15)
        try:
            source.execute("PRAGMA wal_checkpoint(FULL)")
            source.execute("PRAGMA foreign_keys=ON")
            target.execute("PRAGMA foreign_keys=ON")
            source.backup(target)
            target.commit()
            result = target.execute("PRAGMA integrity_check").fetchone()
            if not result or result[0] != "ok":
                raise sqlite3.DatabaseError("SQLite integrity_check failed after migration")
            target.close()
            target = None
            temporary.replace(self.path)
        except Exception:
            if temporary.exists():
                temporary.unlink()
            raise
        finally:
            source.close()
            if target is not None:
                target.close()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.path), timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=15000")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA temp_store=MEMORY")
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
    @staticmethod
    def _insert_track_row(
        conn: sqlite3.Connection,
        track: dict[str, Any],
        dedupe_key_val: str,
        now: int,
    ) -> None:
        conn.execute(
            """
            INSERT INTO tracks(id,video_id,title,normalized_title,artist_id,artist,
              normalized_artist,album_id,album,duration_sec,year,cover,genre,tags,
              category,explicit,format,sample_rate,bit_depth,source_type,source,plays,
              added_at,updated_at,last_played_at,dedupe_key)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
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
                track.get("category", "Official Musik"),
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
                dedupe_key_val,
            ),
        )

    def insert_track_if_missing(self, track: dict[str, Any]) -> tuple[bool, str]:
        """Insert a curated track only if it is not yet in the library.

        If a matching id or dedupe_key already exists, leaves the existing row
        completely untouched and returns ``(False, existing_id)``.
        """
        now = int(time.time())
        key = track.get("dedupeKey") or text.dedupe_key(
            track.get("title", ""), track.get("artist", ""), int(track.get("durationSec", 0) or 0)
        )
        with self._write_lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT id FROM tracks WHERE id=? OR dedupe_key=? LIMIT 1",
                (track["id"], key),
            ).fetchone()
            if existing:
                return False, str(existing["id"])
            self._insert_track_row(conn, track, key, now)
            conn.commit()
            return True, track["id"]

    def upsert_track(self, track: dict[str, Any], *, preserve_exact_id: bool = False) -> tuple[bool, str]:
        """Insert a track unless its identity already exists.

        Returns ``(inserted, track_id)``. Existing rows only get better
        metadata (cover/album/year), never a reset of local play history.
        When ``preserve_exact_id`` is True, keep the explicit track ID rather than
        mapping to a different row via ``dedupe_key``.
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
                if not preserve_exact_id:
                    conn.execute(
                        "UPDATE tracks SET cover=CASE WHEN ?<>'' THEN ? ELSE cover END, updated_at=? WHERE id=?",
                        (track.get("cover", ""), track.get("cover", ""), now, by_key["id"]),
                    )
                    conn.commit()
                    return False, by_key["id"]
                # Keep the explicit imported videoId distinct under UNIQUE(dedupe_key).
                key = f"{key}|vid:{track['id']}"

            self._insert_track_row(conn, track, key, now)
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
                "SELECT id,title,artist,album,genre,tags,category,year,plays,added_at,last_played_at,"
                "duration_sec,cover,artist_id,album_id,source FROM tracks"
            ).fetchall()
            return [dict(r) for r in rows]

    def count_tracks(self) -> int:
        with self._connect() as conn:
            return conn.execute("SELECT COUNT(*) c FROM tracks").fetchone()["c"]

    def delete_track(self, track_id: str) -> None:
        with self._write_lock, self._connect() as conn:
            self._ensure_played_table(conn)
            conn.execute("DELETE FROM tracks WHERE id=?", (track_id,))
            conn.execute("DELETE FROM album_tracks WHERE track_id=?", (track_id,))
            conn.execute("DELETE FROM user_played_tracks WHERE track_id=?", (track_id,))
            conn.commit()

    def record_played_track(self, account_id: str, track: dict[str, Any]) -> str:
        """Persist a played track in SQLite tracks + per-account user_played_tracks."""
        acct = (account_id or "local").strip() or "local"
        _, track_id = self.upsert_track(track)
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            self._ensure_played_table(conn)
            conn.execute(
                """
                INSERT INTO user_played_tracks(account_id, track_id, play_count, last_played_at, first_played_at)
                VALUES(?, ?, 1, ?, ?)
                ON CONFLICT(account_id, track_id) DO UPDATE SET
                  play_count = user_played_tracks.play_count + 1,
                  last_played_at = excluded.last_played_at
                """,
                (acct, track_id, now, now),
            )
            conn.execute(
                "UPDATE tracks SET plays=plays+1, last_played_at=?, updated_at=? WHERE id=?",
                (now, now, track_id),
            )
            conn.commit()
        return track_id

    def get_played_count(self, account_id: str, track_id: str) -> int:
        """Return how many times this account has played a track."""
        acct = (account_id or "local").strip() or "local"
        with self._write_lock, self._connect() as conn:
            self._ensure_played_table(conn)
            conn.commit()
            row = conn.execute(
                "SELECT play_count FROM user_played_tracks WHERE account_id=? AND track_id=?",
                (acct, track_id),
            ).fetchone()
            return int(row["play_count"] or 0) if row else 0

    def list_played_tracks(
        self,
        account_id: str = "local",
        limit: int = 500,
        order: str = "recent",
        artist_id: str | None = None,
    ) -> list[dict[str, Any]]:
        acct = (account_id or "local").strip() or "local"
        order_sql = {
            "recent": "upt.last_played_at DESC",
            "plays": "upt.play_count DESC, upt.last_played_at DESC",
            "title": "t.normalized_title ASC",
            "added": "upt.first_played_at DESC",
        }.get(order, "upt.last_played_at DESC")
        where = ["upt.account_id=?"]
        params: list[Any] = [acct]
        if artist_id:
            where.append("t.artist_id=?")
            params.append(artist_id)
        params.append(limit)
        with self._write_lock, self._connect() as conn:
            self._ensure_played_table(conn)
            conn.commit()
            rows = conn.execute(
                f"""
                SELECT t.*, upt.play_count AS account_plays, upt.last_played_at AS account_last_played_at
                FROM user_played_tracks upt
                JOIN tracks t ON t.id = upt.track_id
                WHERE {' AND '.join(where)}
                ORDER BY {order_sql}
                LIMIT ?
                """,
                params,
            ).fetchall()
            if rows:
                results = []
                for row in rows:
                    item = dict(row)
                    item["plays"] = int(item.get("account_plays") or item.get("plays") or 0)
                    item["last_played_at"] = int(
                        item.get("account_last_played_at") or item.get("last_played_at") or 0
                    )
                    results.append(item)
                return results
            if acct == "local":
                fallback = conn.execute(
                    "SELECT * FROM tracks WHERE plays > 0 ORDER BY last_played_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
                return [dict(r) for r in fallback]
            return []

    def count_played_tracks(self, account_id: str = "local") -> int:
        acct = (account_id or "local").strip() or "local"
        with self._write_lock, self._connect() as conn:
            self._ensure_played_table(conn)
            conn.commit()
            count = conn.execute(
                "SELECT COUNT(*) c FROM user_played_tracks WHERE account_id=?",
                (acct,),
            ).fetchone()["c"]
            if count == 0 and acct == "local":
                return conn.execute("SELECT COUNT(*) c FROM tracks WHERE plays > 0").fetchone()["c"]
            return int(count or 0)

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
        acct = (account_id or "local").strip() or "local"
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO interactions(account_id,track_id,kind,weight,query,"
                "position_sec,duration_sec,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (acct, track_id, kind, weight, query, position_sec, duration_sec, int(time.time())),
            )
            conn.commit()

    def interactions(self, days: int = 3650, account_id: str | None = None) -> list[dict[str, Any]]:
        cutoff = int(time.time() - days * 86400)
        with self._connect() as conn:
            if account_id is not None:
                acct = (account_id or "local").strip() or "local"
                rows = conn.execute(
                    "SELECT * FROM interactions WHERE created_at>=? AND account_id=? ORDER BY created_at DESC",
                    (cutoff, acct),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM interactions WHERE created_at>=? ORDER BY created_at DESC",
                    (cutoff,),
                ).fetchall()
            return [dict(r) for r in rows]

    def interaction_count(self, account_id: str | None = None) -> int:
        with self._connect() as conn:
            if account_id is not None:
                acct = (account_id or "local").strip() or "local"
                return conn.execute(
                    "SELECT COUNT(*) c FROM interactions WHERE account_id=?",
                    (acct,),
                ).fetchone()["c"]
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
            if not row:
                return None
            data = dict(row)
            try:
                data["headers"] = json.loads(data.get("headers_json") or "{}")
            except Exception:
                data["headers"] = {}
            return data

    def save_stream(
        self,
        video_id: str,
        url: str,
        mime: str,
        ttl_seconds: int,
        headers: dict[str, str] | None = None,
    ) -> None:
        now = int(time.time())
        headers_json = json.dumps(headers or {}, ensure_ascii=False)
        with self._write_lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO stream_cache(video_id,url,mime,expires_at,resolved_at,headers_json) VALUES(?,?,?,?,?,?) "
                "ON CONFLICT(video_id) DO UPDATE SET url=excluded.url,mime=excluded.mime,"
                "expires_at=excluded.expires_at,resolved_at=excluded.resolved_at,headers_json=excluded.headers_json",
                (video_id, url, mime, now + ttl_seconds, now, headers_json),
            )
            conn.commit()

    # ---------------------------------------------------- offline audio cache
    def get_offline_audio(self, video_id: str) -> dict[str, Any] | None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            self._ensure_offline_table(conn)
            conn.commit()
            row = conn.execute(
                "SELECT * FROM offline_audio_cache WHERE video_id=?",
                (video_id,),
            ).fetchone()
            if not row:
                return None
            data = dict(row)
        file_path = Path(str(data.get("file_path") or ""))
        if not file_path.is_file() or file_path.stat().st_size <= 0:
            self.delete_offline_audio(video_id)
            return None
        with self._write_lock, self._connect() as conn:
            self._ensure_offline_table(conn)
            conn.execute(
                "UPDATE offline_audio_cache SET last_accessed_at=? WHERE video_id=?",
                (now, video_id),
            )
            conn.commit()
        return data

    def save_offline_audio(self, video_id: str, file_path: str, mime: str, size_bytes: int) -> None:
        now = int(time.time())
        with self._write_lock, self._connect() as conn:
            self._ensure_offline_table(conn)
            conn.execute(
                """
                INSERT INTO offline_audio_cache(video_id, file_path, mime, size_bytes, updated_at, last_accessed_at)
                VALUES(?, ?, ?, ?, ?, ?)
                ON CONFLICT(video_id) DO UPDATE SET
                  file_path=excluded.file_path,
                  mime=excluded.mime,
                  size_bytes=excluded.size_bytes,
                  updated_at=excluded.updated_at,
                  last_accessed_at=excluded.last_accessed_at
                """,
                (video_id, file_path, mime, int(size_bytes), now, now),
            )
            conn.commit()

    def delete_offline_audio(self, video_id: str) -> None:
        with self._write_lock, self._connect() as conn:
            self._ensure_offline_table(conn)
            row = conn.execute(
                "SELECT file_path FROM offline_audio_cache WHERE video_id=?",
                (video_id,),
            ).fetchone()
            conn.execute("DELETE FROM offline_audio_cache WHERE video_id=?", (video_id,))
            conn.commit()
        if row and row["file_path"]:
            try:
                Path(row["file_path"]).unlink(missing_ok=True)
            except OSError:
                pass

    def list_offline_audio_ids(self) -> set[str]:
        with self._write_lock, self._connect() as conn:
            self._ensure_offline_table(conn)
            conn.commit()
            rows = conn.execute("SELECT video_id, file_path FROM offline_audio_cache").fetchall()
        ready: set[str] = set()
        for row in rows:
            fp = row["file_path"]
            if fp and Path(fp).is_file():
                ready.add(row["video_id"])
        return ready

    def prune_offline_audio(self, max_bytes: int) -> None:
        if max_bytes <= 0:
            return
        with self._write_lock, self._connect() as conn:
            self._ensure_offline_table(conn)
            rows = conn.execute(
                "SELECT video_id, file_path, size_bytes FROM offline_audio_cache ORDER BY last_accessed_at ASC"
            ).fetchall()
            total = sum(int(r["size_bytes"] or 0) for r in rows)
            for row in rows:
                if total <= max_bytes:
                    break
                vid = row["video_id"]
                fp = row["file_path"]
                sz = int(row["size_bytes"] or 0)
                conn.execute("DELETE FROM offline_audio_cache WHERE video_id=?", (vid,))
                total -= sz
                if fp:
                    try:
                        Path(fp).unlink(missing_ok=True)
                    except OSError:
                        pass
            conn.commit()
    # -------------------------------------------------------- catalog tracks
    def upsert_catalog_track(self, track: dict[str, Any]) -> tuple[bool, str]:
        return False, ""
    def get_catalog_track(self, track_id: str):
        return None
    def get_catalog_track_by_video_id(self, video_id: str):
        return None
    def list_catalog_tracks(self, limit=500, offset=0, order="added", artist_id=None, catalog_status=None, verification_status=None, version_type=None, ids=None):
        return []
    def count_catalog_tracks(self, catalog_status=None):
        return 0
    def update_catalog_track_status(self, track_id, catalog_status, verification_status=None, validation_score=None, verification_notes=None):
        pass
    def delete_catalog_track(self, track_id):
        pass
    # ---------------------------------------------------------- user library
    def add_to_library(self, user_id, catalog_track_id, added_via="manual", source_query=""):
        return False, ""
    def remove_from_library(self, user_id, catalog_track_id):
        return True
    def get_user_library(self, user_id="local", limit=1000, offset=0):
        return []
    def get_library_track_ids(self, user_id="local"):
        return []
    def update_library_play(self, user_id, catalog_track_id):
        pass
    def toggle_library_favorite(self, user_id, catalog_track_id):
        return True
    def get_favorite_catalog_ids(self, user_id="local"):
        return []
    # ---------------------------------------------------------- catalog sources
    def upsert_catalog_source(self, provider, external_id, entity_type, raw_metadata):
        pass
    def get_catalog_source(self, provider, external_id, entity_type):
        return None
    # ---------------------------------------------------------- catalog validation jobs
    def create_catalog_validation_job(self, kind, payload):
        return ""
    def update_catalog_validation_job(self, job_id, payload, status=None, error=None):
        pass
    def get_catalog_validation_job(self, job_id):
        return None
    # ---------------------------------------------------------- track versions
    def link_track_version(self, canonical_track_id, version_track_id, version_type, confidence=1.0):
        pass
    def get_track_versions(self, canonical_track_id):
        return []
    def get_version_track_id(self, canonical_track_id, version_type):
        return None
    # ---------------------------------------------------------- user taste profile
    def upsert_taste_profile(self, user_id: str, profile: dict[str, Any]) -> None:
        uid = (user_id or "local").strip() or "local"
        now = int(time.time())
        preferred_genres = json.dumps(profile.get("preferred_genres") or {}, ensure_ascii=False)
        preferred_artists = json.dumps(profile.get("preferred_artists") or {}, ensure_ascii=False)
        preferred_moods = json.dumps(profile.get("preferred_moods") or {}, ensure_ascii=False)
        preferred_versions = json.dumps(profile.get("preferred_versions") or {}, ensure_ascii=False)
        listening_patterns = json.dumps(profile.get("listening_patterns") or {}, ensure_ascii=False)
        positive_signals = json.dumps(profile.get("positive_signals") or {}, ensure_ascii=False)
        negative_signals = json.dumps(profile.get("negative_signals") or {}, ensure_ascii=False)
        with self._write_lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO user_taste_profile(
                  id, user_id, preferred_genres, preferred_artists, preferred_moods,
                  preferred_versions, listening_patterns, positive_signals, negative_signals, updated_at
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                  preferred_genres=excluded.preferred_genres,
                  preferred_artists=excluded.preferred_artists,
                  preferred_moods=excluded.preferred_moods,
                  preferred_versions=excluded.preferred_versions,
                  listening_patterns=excluded.listening_patterns,
                  positive_signals=excluded.positive_signals,
                  negative_signals=excluded.negative_signals,
                  updated_at=excluded.updated_at
                """,
                (
                    f"taste_{uid}",
                    uid,
                    preferred_genres,
                    preferred_artists,
                    preferred_moods,
                    preferred_versions,
                    listening_patterns,
                    positive_signals,
                    negative_signals,
                    now,
                ),
            )
            conn.commit()

    def get_taste_profile(self, user_id: str = "local") -> dict[str, Any] | None:
        uid = (user_id or "local").strip() or "local"
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM user_taste_profile WHERE user_id=?",
                (uid,),
            ).fetchone()
            if not row:
                return None
            data = dict(row)
        for field in (
            "preferred_genres",
            "preferred_artists",
            "preferred_moods",
            "preferred_versions",
            "listening_patterns",
            "positive_signals",
            "negative_signals",
        ):
            try:
                data[field] = json.loads(data.get(field) or "{}")
            except Exception:
                data[field] = {}
        return data
    # ---------------------------------------------------------- recommendation history
    def add_recommendation_history(self, user_id, track_id, recommendation_type, score, reasons):
        pass
    def update_recommendation_feedback(self, user_id, track_id, was_played, was_skipped):
        pass
    def get_recommendation_history(self, user_id="local", days=30):
        return []
    # ---------------------------------------------------------- search cache
    def get_search_cache(self, normalized_query):
        return None
    def set_search_cache(self, query, normalized_query, results, filters, ttl_seconds=3600):
        pass
    # ---------------------------------------------------------- import jobs
    def create_import_job(self, kind, source_provider, source_identifier, payload):
        return ""
    def update_import_job(self, job_id, payload, status=None, stats=None, error=None):
        pass
    def get_import_job(self, job_id):
        return None
    def list_import_jobs(self, limit=20):
        return []