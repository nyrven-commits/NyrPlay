"""SQLite production checks for NyrPlay. Run with `python -m unittest`."""

from __future__ import annotations

import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest import mock

import nyrplay_bridge.db as db_module
from nyrplay_bridge.db import (
    SCHEMA,
    SCHEMA_VERSION,
    Database,
    SchemaVersionError,
)


class DatabaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="nyrplay-db-test-")
        self.root = Path(self._tmp.name)
        self.db_path = self.root / "nyrplay.db"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _create_v1_database(self, path: Path) -> dict[str, int]:
        """Build a realistic user_version=1 database without user_profiles."""
        conn = sqlite3.connect(str(path))
        try:
            conn.executescript(SCHEMA)
            conn.execute("PRAGMA foreign_keys=ON")
            conn.execute("PRAGMA user_version=1")
            conn.execute(
                "INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version','1')"
            )
            conn.execute(
                "INSERT INTO accounts(id,email,name,password_hash,created_at,last_login_at) "
                "VALUES(?,?,?,?,?,?)",
                (
                    "acct_1",
                    "listener@example.com",
                    "Listener One",
                    "pbkdf2_sha256$260000$salt$deadbeefhash",
                    1700000000,
                    1700000500,
                ),
            )
            conn.execute(
                "INSERT INTO sessions(token,account_id,created_at,expires_at) VALUES(?,?,?,?)",
                ("sess_tok_1", "acct_1", 1700000500, 1900000000),
            )
            conn.execute(
                "INSERT INTO artists(id,name,normalized_name,created_at,updated_at) "
                "VALUES(?,?,?,?,?)",
                ("art_1", "Nyrven", "nyrven", 1700000000, 1700000000),
            )
            conn.execute(
                "INSERT INTO albums(id,title,artist_id,artist_name,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?)",
                ("alb_1", "Nightwave", "art_1", "Nyrven", 1700000000, 1700000000),
            )
            conn.execute(
                "INSERT INTO tracks(id,video_id,title,normalized_title,artist_id,artist,"
                "normalized_artist,album_id,album,added_at,updated_at,dedupe_key) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    "trk_1",
                    "vid_abc",
                    "Midnight Echo",
                    "midnight echo",
                    "art_1",
                    "Nyrven",
                    "nyrven",
                    "alb_1",
                    "Nightwave",
                    1700000100,
                    1700000100,
                    "vid_abc",
                ),
            )
            conn.execute(
                "INSERT INTO album_tracks(album_id,track_id,position) VALUES(?,?,?)",
                ("alb_1", "trk_1", 1),
            )
            conn.execute(
                "INSERT INTO stream_cache(video_id,url,mime,expires_at,resolved_at) "
                "VALUES(?,?,?,?,?)",
                ("vid_abc", "https://example.invalid/stream", "audio/mp4", 1900000000, 1700000200),
            )
            conn.execute(
                "INSERT INTO interactions(account_id,track_id,kind,weight,created_at) "
                "VALUES(?,?,?,?,?)",
                ("acct_1", "trk_1", "play", 1.0, 1700000300),
            )
            conn.execute(
                "INSERT INTO catalog_tracks(id,video_id,title,normalized_title,artist,"
                "normalized_artist,added_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                (
                    "cat_1",
                    "vid_abc",
                    "Midnight Echo",
                    "midnight echo",
                    "Nyrven",
                    "nyrven",
                    1700000100,
                    1700000100,
                ),
            )
            conn.execute(
                "INSERT INTO user_library(id,user_id,catalog_track_id,added_at,is_favorite) "
                "VALUES(?,?,?,?,?)",
                ("ulib_1", "acct_1", "cat_1", 1700000400, 1),
            )
            conn.execute(
                "INSERT INTO user_taste_profile(id,user_id,preferred_genres,updated_at) "
                "VALUES(?,?,?,?)",
                ("taste_1", "acct_1", '{"electronic":0.9}', 1700000450),
            )
            conn.execute(
                "INSERT INTO recommendation_history(user_id,track_id,recommendation_type,"
                "score,created_at) VALUES(?,?,?,?,?)",
                ("acct_1", "cat_1", "similar", 0.95, 1700000460),
            )
            conn.commit()
            return {
                "accounts": 1,
                "sessions": 1,
                "artists": 1,
                "albums": 1,
                "tracks": 1,
                "album_tracks": 1,
                "stream_cache": 1,
                "interactions": 1,
                "catalog_tracks": 1,
                "user_library": 1,
                "user_taste_profile": 1,
                "recommendation_history": 1,
            }
        finally:
            conn.close()

    def test_first_time_init_schema_version_and_wal(self) -> None:
        db = Database(self.db_path)
        self.assertTrue(self.db_path.exists())
        self.assertFalse((self.root / "library.db").exists())
        with db._connect() as conn:
            self.assertEqual("ok", conn.execute("PRAGMA integrity_check").fetchone()[0])
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual("wal", conn.execute("PRAGMA journal_mode").fetchone()[0].lower())
            self.assertEqual(1, conn.execute("PRAGMA foreign_keys").fetchone()[0])
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())
            self.assertEqual(
                str(SCHEMA_VERSION),
                conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0],
            )
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                )
            }
        self.assertIn("tracks", tables)
        self.assertIn("accounts", tables)
        self.assertIn("interactions", tables)
        self.assertIn("user_profiles", tables)
        self.assertEqual(21, len(tables))

    def test_reopen_preserves_data_and_schema(self) -> None:
        db = Database(self.db_path)
        with db._write_lock, db._connect() as conn:
            conn.execute(
                "INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
                ("acct_1", "a@example.com", "A", "hash", 1),
            )
            conn.commit()

        reopened = Database(self.db_path)
        with reopened._connect() as conn:
            self.assertEqual(
                "a@example.com", conn.execute("SELECT email FROM accounts WHERE id='acct_1'").fetchone()[0]
            )
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])

    def test_crud_and_unique_constraints(self) -> None:
        db = Database(self.db_path)
        with db._write_lock, db._connect() as conn:
            conn.execute(
                "INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
                ("acct_1", "a@example.com", "A", "hash", 1),
            )
            conn.commit()

        with self.assertRaises(sqlite3.IntegrityError):
            with db._write_lock, db._connect() as conn:
                conn.execute(
                    "INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
                    ("acct_2", "a@example.com", "B", "hash", 2),
                )
                conn.commit()

        with db._write_lock, db._connect() as conn:
            conn.execute("UPDATE accounts SET name='A2' WHERE id='acct_1'")
            conn.commit()
        with db._connect() as conn:
            self.assertEqual("A2", conn.execute("SELECT name FROM accounts WHERE id='acct_1'").fetchone()[0])

        with db._write_lock, db._connect() as conn:
            conn.execute("DELETE FROM accounts WHERE id='acct_1'")
            conn.commit()
        with db._connect() as conn:
            self.assertIsNone(conn.execute("SELECT id FROM accounts WHERE id='acct_1'").fetchone())

    def test_transaction_rollback_and_foreign_keys(self) -> None:
        db = Database(self.db_path)
        with self.assertRaises(sqlite3.IntegrityError):
            with db._write_lock, db._connect() as conn:
                conn.execute(
                    "INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
                    ("acct_1", "a@example.com", "A", "hash", 1),
                )
                conn.execute(
                    "INSERT INTO sessions(token,account_id,created_at,expires_at) VALUES(?,?,?,?)",
                    ("tok", "missing", 1, 9999999999),
                )
                conn.commit()

        with db._connect() as conn:
            self.assertIsNone(conn.execute("SELECT id FROM accounts WHERE id='acct_1'").fetchone())

        with db._write_lock, db._connect() as conn:
            conn.execute(
                "INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
                ("acct_1", "a@example.com", "A", "hash", 1),
            )
            conn.execute(
                "INSERT INTO sessions(token,account_id,created_at,expires_at) VALUES(?,?,?,?)",
                ("tok", "acct_1", 1, 9999999999),
            )
            conn.commit()
        with db._write_lock, db._connect() as conn:
            conn.execute("DELETE FROM accounts WHERE id='acct_1'")
            conn.commit()
        with db._connect() as conn:
            self.assertIsNone(conn.execute("SELECT token FROM sessions WHERE token='tok'").fetchone())

    def test_legacy_library_db_copied_once_without_deleting_source(self) -> None:
        legacy = self.root / "library.db"
        conn = sqlite3.connect(legacy)
        try:
            conn.execute("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)")
            conn.execute("INSERT INTO meta(key,value) VALUES('keep','yes')")
            conn.commit()
        finally:
            conn.close()

        db = Database(self.db_path)
        self.assertTrue(legacy.exists(), "source library.db must not be deleted")
        self.assertTrue(self.db_path.exists())
        with db._connect() as conn:
            self.assertEqual("yes", conn.execute("SELECT value FROM meta WHERE key='keep'").fetchone()[0])
            self.assertEqual("ok", conn.execute("PRAGMA integrity_check").fetchone()[0])

        # Reopening must not remigrate/reset.
        db2 = Database(self.db_path)
        with db2._connect() as conn:
            self.assertEqual("yes", conn.execute("SELECT value FROM meta WHERE key='keep'").fetchone()[0])
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])

    def test_v1_to_v2_migration_preserves_all_tables_and_rows(self) -> None:
        expected_counts = self._create_v1_database(self.db_path)
        with closing(sqlite3.connect(str(self.db_path))) as pre_conn:
            v1_tables = {
                row[0]
                for row in pre_conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                )
            }
            self.assertEqual(1, pre_conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertNotIn("user_profiles", v1_tables)

        db = Database(self.db_path)
        with db._connect() as conn:
            self.assertEqual("ok", conn.execute("PRAGMA integrity_check").fetchone()[0])
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual(
                str(SCHEMA_VERSION),
                conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0],
            )
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())

            v2_tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                )
            }
            self.assertTrue(v1_tables.issubset(v2_tables))
            self.assertIn("user_profiles", v2_tables)
            self.assertEqual(len(v1_tables) + 1, len(v2_tables))

            indexes = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='user_profiles'"
                )
            }
            self.assertIn("idx_user_profiles_email", indexes)

            for table_name, expected_count in expected_counts.items():
                actual_count = conn.execute(f"SELECT COUNT(*) FROM {table_name}").fetchone()[0]
                self.assertEqual(expected_count, actual_count, f"Row count mismatch in {table_name}")

            acct = conn.execute(
                "SELECT id, email, name, password_hash, created_at, last_login_at "
                "FROM accounts WHERE id='acct_1'"
            ).fetchone()
            self.assertEqual(
                (
                    "acct_1",
                    "listener@example.com",
                    "Listener One",
                    "pbkdf2_sha256$260000$salt$deadbeefhash",
                    1700000000,
                    1700000500,
                ),
                tuple(acct),
            )
            sess = conn.execute(
                "SELECT token, account_id, expires_at FROM sessions WHERE token='sess_tok_1'"
            ).fetchone()
            self.assertEqual(("sess_tok_1", "acct_1", 1900000000), tuple(sess))

            trk = conn.execute(
                "SELECT id, video_id, title, artist_id, album_id FROM tracks WHERE id='trk_1'"
            ).fetchone()
            self.assertEqual(("trk_1", "vid_abc", "Midnight Echo", "art_1", "alb_1"), tuple(trk))

            ulib = conn.execute(
                "SELECT id, user_id, catalog_track_id, is_favorite FROM user_library WHERE id='ulib_1'"
            ).fetchone()
            self.assertEqual(("ulib_1", "acct_1", "cat_1", 1), tuple(ulib))

            inter = conn.execute(
                "SELECT account_id, track_id, kind, weight FROM interactions WHERE track_id='trk_1'"
            ).fetchone()
            self.assertEqual(("acct_1", "trk_1", "play", 1.0), tuple(inter))

            taste = conn.execute(
                "SELECT user_id, preferred_genres FROM user_taste_profile WHERE id='taste_1'"
            ).fetchone()
            self.assertEqual(("acct_1", '{"electronic":0.9}'), tuple(taste))

    def test_user_profiles_multiple_uids_and_uniqueness_constraints(self) -> None:
        self._create_v1_database(self.db_path)
        db = Database(self.db_path)

        with db._write_lock, db._connect() as conn:
            conn.execute(
                "INSERT INTO user_profiles(firebase_uid,email,display_name,email_verified,"
                "legacy_account_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                ("uid_alpha", "listener@example.com", "Alpha", 1, "acct_1", 100, 100),
            )
            conn.execute(
                "INSERT INTO user_profiles(firebase_uid,email,display_name,email_verified,"
                "legacy_account_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                ("uid_beta", "second@example.com", "Beta", 0, None, 200, 200),
            )
            conn.execute(
                "INSERT INTO user_profiles(firebase_uid,email,display_name,email_verified,"
                "legacy_account_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                ("uid_gamma", "third@example.com", "Gamma", 0, None, 300, 300),
            )
            conn.commit()

        with db._connect() as conn:
            self.assertEqual(3, conn.execute("SELECT COUNT(*) FROM user_profiles").fetchone()[0])

        # Duplicate firebase_uid rejected.
        with self.assertRaises(sqlite3.IntegrityError):
            with db._write_lock, db._connect() as conn:
                conn.execute(
                    "INSERT INTO user_profiles(firebase_uid,email,created_at,updated_at) VALUES(?,?,?,?)",
                    ("uid_alpha", "other@example.com", 400, 400),
                )
                conn.commit()

        # Blank firebase_uid, blank email, invalid email_verified rejected.
        for bad_row in (
            ("   ", "valid@example.com", 0),
            ("uid_empty_email", "  ", 0),
            ("uid_bad_verified", "valid@example.com", 2),
        ):
            with self.assertRaises(sqlite3.IntegrityError):
                with db._write_lock, db._connect() as conn:
                    conn.execute(
                        "INSERT INTO user_profiles(firebase_uid,email,email_verified,"
                        "created_at,updated_at) VALUES(?,?,?,?,?)",
                        (bad_row[0], bad_row[1], bad_row[2], 500, 500),
                    )
                    conn.commit()

    def test_user_profiles_legacy_account_id_fk_unique_and_on_delete_set_null(self) -> None:
        self._create_v1_database(self.db_path)
        db = Database(self.db_path)

        # Nonexistent legacy_account_id fails FK constraint.
        with self.assertRaises(sqlite3.IntegrityError):
            with db._write_lock, db._connect() as conn:
                conn.execute(
                    "INSERT INTO user_profiles(firebase_uid,email,legacy_account_id,"
                    "created_at,updated_at) VALUES(?,?,?,?,?)",
                    ("uid_orphan", "orphan@example.com", "missing_acct", 100, 100),
                )
                conn.commit()

        # Link uid_1 -> acct_1.
        with db._write_lock, db._connect() as conn:
            conn.execute(
                "INSERT INTO user_profiles(firebase_uid,email,legacy_account_id,"
                "created_at,updated_at) VALUES(?,?,?,?,?)",
                ("uid_1", "listener@example.com", "acct_1", 100, 100),
            )
            conn.commit()

        # Second profile cannot also claim acct_1.
        with self.assertRaises(sqlite3.IntegrityError):
            with db._write_lock, db._connect() as conn:
                conn.execute(
                    "INSERT INTO user_profiles(firebase_uid,email,legacy_account_id,"
                    "created_at,updated_at) VALUES(?,?,?,?,?)",
                    ("uid_2", "listener2@example.com", "acct_1", 101, 101),
                )
                conn.commit()

        # Deleting acct_1 clears legacy_account_id via ON DELETE SET NULL while preserving profile.
        with db._write_lock, db._connect() as conn:
            conn.execute("DELETE FROM accounts WHERE id='acct_1'")
            conn.commit()
        with db._connect() as conn:
            row = conn.execute(
                "SELECT firebase_uid, legacy_account_id FROM user_profiles WHERE firebase_uid='uid_1'"
            ).fetchone()
            self.assertEqual(("uid_1", None), tuple(row))
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())

    def test_v2_migration_is_idempotent_when_run_repeatedly(self) -> None:
        self._create_v1_database(self.db_path)
        db1 = Database(self.db_path)
        with db1._write_lock, db1._connect() as conn:
            conn.execute(
                "INSERT INTO user_profiles(firebase_uid,email,display_name,legacy_account_id,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?)",
                ("uid_keep", "listener@example.com", "Kept", "acct_1", 100, 100),
            )
            conn.commit()

        db2 = Database(self.db_path)
        db3 = Database(self.db_path)
        with db3._connect() as conn:
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual("ok", conn.execute("PRAGMA integrity_check").fetchone()[0])
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())
            self.assertEqual(
                ("uid_keep", "Kept", "acct_1"),
                tuple(
                    conn.execute(
                        "SELECT firebase_uid, display_name, legacy_account_id "
                        "FROM user_profiles WHERE firebase_uid='uid_keep'"
                    ).fetchone()
                ),
            )
            self.assertEqual(1, conn.execute("SELECT COUNT(*) FROM tracks").fetchone()[0])
        self.assertIsNotNone(db2)

    def test_higher_schema_version_is_rejected_without_modification(self) -> None:
        self._create_v1_database(self.db_path)
        with closing(sqlite3.connect(str(self.db_path))) as conn:
            conn.execute("PRAGMA user_version=99")
            conn.execute(
                "INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version','99')"
            )
            conn.commit()

        with self.assertRaises(SchemaVersionError):
            Database(self.db_path)

        with closing(sqlite3.connect(str(self.db_path))) as conn:
            self.assertEqual(99, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual(
                "99", conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0]
            )
            self.assertIsNone(
                conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='user_profiles'"
                ).fetchone()
            )

    def test_failed_v1_to_v2_migration_rolls_back_atomically(self) -> None:
        self._create_v1_database(self.db_path)

        bad_statements = (
            db_module.MIGRATION_V2_STATEMENTS[0],
            "CREATE INDEX broken_idx ON nonexistent_table(missing_col)",
        )
        with mock.patch.object(db_module, "MIGRATION_V2_STATEMENTS", bad_statements):
            with self.assertRaises(sqlite3.OperationalError):
                Database(self.db_path)

        with closing(sqlite3.connect(str(self.db_path))) as conn:
            self.assertEqual(1, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual(
                "1", conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0]
            )
            self.assertIsNone(
                conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='user_profiles'"
                ).fetchone()
            )
            self.assertEqual(1, conn.execute("SELECT COUNT(*) FROM accounts").fetchone()[0])
            self.assertEqual(1, conn.execute("SELECT COUNT(*) FROM tracks").fetchone()[0])

        # Subsequent normal startup recovers cleanly to v2.
        recovered = Database(self.db_path)
        with recovered._connect() as conn:
            self.assertEqual(SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertIsNotNone(
                conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='user_profiles'"
                ).fetchone()
            )
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())

    def test_backup_api_available(self) -> None:
        db = Database(self.db_path)
        backup_path = self.root / "backup.db"
        target = sqlite3.connect(backup_path)
        try:
            with db._connect() as source:
                source.backup(target)
            target.commit()
        finally:
            target.close()
        self.assertTrue(backup_path.exists())


if __name__ == "__main__":
    unittest.main()
