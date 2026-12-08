"""Per-account music taste intelligence and recommendation ranking.

Each listener profile is strictly isolated by account_id, blending short-term
session signals with long-term taste, hydrated cloud preferences, and silent
background reranking when online.
"""

from __future__ import annotations

import math
import random
import threading
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Iterable

from . import text

if TYPE_CHECKING:
    from .ai_recommender import SilentAIAdvisor

FIELD_WEIGHTS = {
    "title": 2.8,
    "artist": 2.9,
    "album": 1.3,
    "tags": 1.2,
    "category": 1.1,
    "year": 0.35,
}

SIGNAL_WEIGHTS = {
    "play": 0.85,
    "complete": 2.2,
    "like": 3.2,
    "unlike": -2.6,
    "skip": -1.1,
    "queue": 1.2,
    "playlist_add": 2.4,
    "search_click": 1.5,
    "replay": 2.8,
    "open_lyrics": 0.6,
    "dislike": -3.2,
}

HALF_LIFE_SESSION_HOURS = 2.0
HALF_LIFE_SHORT_DAYS = 3.0
HALF_LIFE_LONG_DAYS = 45.0


def _dual_decay(created_at: float, now: float) -> float:
    age_hours = max(0.0, (now - created_at) / 3600.0)
    age_days = age_hours / 24.0
    session_term = 0.5 ** (age_hours / HALF_LIFE_SESSION_HOURS)
    short_term = 0.5 ** (age_days / HALF_LIFE_SHORT_DAYS)
    long_term = 0.5 ** (age_days / HALF_LIFE_LONG_DAYS)
    return 0.20 * session_term + 0.35 * short_term + 0.45 * long_term


STALE_GENRES = ("dangdut", "keroncong", "campursari", "koplo")


def is_current_hit(doc: "Document", current_year: int) -> bool:
    """Recommendations stay recent and clean; regional stale genres stay out."""
    year = str(doc.year).strip()
    if year.isdigit() and int(year) < current_year - 8:
        return False
    genre = f"{doc.genre} {doc.tags} {doc.title}".lower()
    if any(term in genre for term in STALE_GENRES):
        return False
    return True


@dataclass
class Document:
    track_id: str
    vector: dict[str, float] = field(default_factory=dict)
    norm: float = 0.0
    title: str = ""
    artist: str = ""
    artist_id: str = ""
    album: str = ""
    year: str = ""
    genre: str = ""
    tags: str = ""
    category: str = "Official Musik"
    source: str = ""
    popularity: float = 0.0
    added_at: float = 0.0
    last_played_at: float = 0.0


@dataclass
class ModelSnapshot:
    generation: int
    documents: dict[str, Document]
    idf: dict[str, float]
    track_count: int
    max_plays: int
    interaction_count: int
    built_at: float


def _doc_from_row(
    row: dict[str, Any],
    idf: dict[str, float],
    max_plays: int,
) -> Document:
    counts: Counter[str] = Counter()
    for token in text.field_tokens(row.get("title") or ""):
        counts[token] += FIELD_WEIGHTS["title"]
    for token in text.field_tokens(row.get("artist") or ""):
        counts[token] += FIELD_WEIGHTS["artist"]
    for token in text.field_tokens(row.get("album") or ""):
        counts[token] += FIELD_WEIGHTS["album"]
    tag_text = f"{row.get('genre') or ''} {row.get('tags') or ''}".strip()
    for token in text.field_tokens(tag_text):
        counts[token] += FIELD_WEIGHTS["tags"]
    category = str(row.get("category") or "Official Musik")
    for token in text.field_tokens(category):
        counts[token] += FIELD_WEIGHTS["category"]
    year = str(row.get("year") or "")
    if year:
        counts[year] += FIELD_WEIGHTS["year"]

    vector: dict[str, float] = {}
    for token, weighted_tf in counts.items():
        tf = 1.0 + math.log(weighted_tf) if weighted_tf > 0 else 0.0
        vector[token] = tf * idf.get(token, 1.0)
    norm = math.sqrt(sum(v * v for v in vector.values())) or 1.0
    plays = int(row.get("plays") or 0)
    return Document(
        track_id=row["id"],
        vector=vector,
        norm=norm,
        title=row.get("title") or "",
        artist=row.get("artist") or "",
        artist_id=row.get("artist_id") or row.get("artistId") or "",
        album=row.get("album") or "",
        year=year,
        genre=str(row.get("genre") or ""),
        tags=str(row.get("tags") or ""),
        category=category,
        source=str(row.get("source") or ""),
        popularity=(math.log1p(plays) / math.log1p(max_plays)) if max_plays else 0.0,
        added_at=float(row.get("added_at") or time.time()),
        last_played_at=float(row.get("last_played_at") or 0),
    )


class RecommendationEngine:
    def __init__(self, db, ai_advisor: "SilentAIAdvisor | None" = None):
        self.db = db
        self.ai_advisor = ai_advisor
        self._lock = threading.RLock()
        self._snapshot: ModelSnapshot | None = None
        self._generation = 0
        self._profile_caches: dict[str, tuple[int, int, int, dict[str, Any]]] = {}

    @staticmethod
    def _clean_account(account_id: str | None) -> str:
        return (account_id or "local").strip() or "local"

    # ------------------------------------------------------------- model build
    def _build_snapshot(self) -> ModelSnapshot:
        rows = self.db.tracks_for_model()
        track_count = len(rows)
        max_plays = max((int(r.get("plays") or 0) for r in rows), default=0)
        interaction_count = self.db.interaction_count()

        tokenized: list[tuple[dict[str, Any], Counter[str]]] = []
        df: Counter[str] = Counter()
        for row in rows:
            counts: Counter[str] = Counter()
            for token in text.field_tokens(row.get("title") or ""):
                counts[token] += FIELD_WEIGHTS["title"]
            for token in text.field_tokens(row.get("artist") or ""):
                counts[token] += FIELD_WEIGHTS["artist"]
            for token in text.field_tokens(row.get("album") or ""):
                counts[token] += FIELD_WEIGHTS["album"]
            tag_text = f"{row.get('genre') or ''} {row.get('tags') or ''}".strip()
            for token in text.field_tokens(tag_text):
                counts[token] += FIELD_WEIGHTS["tags"]
            category = str(row.get("category") or "Official Musik")
            for token in text.field_tokens(category):
                counts[token] += FIELD_WEIGHTS["category"]
            year = str(row.get("year") or "")
            if year:
                counts[year] += FIELD_WEIGHTS["year"]
            tokenized.append((row, counts))
            df.update(counts.keys())

        idf = {
            token: math.log(1.0 + (1.0 + track_count) / (1.0 + freq))
            for token, freq in df.items()
        }
        documents: dict[str, Document] = {}
        for row, _ in tokenized:
            documents[row["id"]] = _doc_from_row(row, idf, max_plays)
        self._generation += 1
        return ModelSnapshot(
            generation=self._generation,
            documents=documents,
            idf=idf,
            track_count=track_count,
            max_plays=max_plays,
            interaction_count=interaction_count,
            built_at=time.time(),
        )

    def snapshot(self) -> ModelSnapshot:
        with self._lock:
            current = self._snapshot
            if current is None:
                self._snapshot = self._build_snapshot()
                return self._snapshot
            if current.track_count != self.db.count_tracks():
                self._snapshot = self._build_snapshot()
            return self._snapshot

    def invalidate(self, account_id: str | None = None) -> None:
        with self._lock:
            if account_id is None:
                self._snapshot = None
                self._profile_caches.clear()
            else:
                self._profile_caches.pop(self._clean_account(account_id), None)

    def record(
        self,
        track_id: str,
        kind: str,
        *,
        query: str = "",
        position_sec: float = 0,
        duration_sec: float = 0,
        weight: float = 1.0,
        account_id: str = "local",
    ) -> dict[str, Any]:
        """Persist one per-account learning signal and refresh that account's profile cache."""
        if kind not in SIGNAL_WEIGHTS:
            raise ValueError(f"Unknown learning signal: {kind}")
        acct = self._clean_account(account_id)
        computed_weight = max(0.05, min(5.0, float(weight or 1.0)))

        # Spotify 30-second engagement rule:
        # - Early skip (< 30s or < 25%) carries a strong negative penalty.
        # - Late skip (>= 30s and >= 25%) carries a lighter negative penalty.
        # - Play passing 30s builds strong positive affinity proportional to completion.
        ratio = (position_sec / duration_sec) if duration_sec > 0 else 0.0
        if kind == "skip":
            if position_sec < 30 or (duration_sec > 0 and ratio < 0.25):
                computed_weight = max(computed_weight, 1.5)
            else:
                computed_weight = min(computed_weight, 0.55)
        elif kind == "play" and position_sec >= 30:
            computed_weight = max(computed_weight, min(1.45, 1.0 + (ratio * 0.45)))
        elif kind == "complete":
            computed_weight = max(computed_weight, 1.15)

        self.db.add_interaction(
            track_id,
            kind,
            computed_weight,
            query=query,
            position_sec=position_sec,
            duration_sec=duration_sec,
            account_id=acct,
        )
        if kind in ("play", "complete", "replay"):
            self.db.bump_track_play(track_id)

        with self._lock:
            if self._snapshot is not None:
                self._snapshot.interaction_count = self.db.interaction_count()
            self._profile_caches.pop(acct, None)
        return {"kind": kind, "weight": computed_weight, "trackId": track_id, "accountId": acct}

    def sync_cloud_taste(self, account_id: str, taste: dict[str, Any]) -> dict[str, Any]:
        """Hydrate cloud taste snapshot into per-account local taste store."""
        acct = self._clean_account(account_id)
        existing = self.db.get_taste_profile(acct) or {}

        artist_weights = dict(existing.get("preferred_artists") or {})
        raw_artist_weights = taste.get("artistWeights") if isinstance(taste.get("artistWeights"), dict) else {}
        for name, val in raw_artist_weights.items():
            clean_name = str(name or "").strip()
            if clean_name and isinstance(val, (int, float)):
                artist_weights[clean_name] = max(float(val), float(artist_weights.get(clean_name, 0.0)))
        for idx, name in enumerate(taste.get("topArtists") or []):
            clean_name = str(name or "").strip()
            if clean_name:
                seed_w = round(max(1.0, 4.0 - idx * 0.35), 3)
                artist_weights[clean_name] = max(seed_w, float(artist_weights.get(clean_name, 0.0)))

        genre_weights = dict(existing.get("preferred_genres") or {})
        raw_genre_weights = taste.get("genreWeights") if isinstance(taste.get("genreWeights"), dict) else {}
        for name, val in raw_genre_weights.items():
            clean_name = str(name or "").strip()
            if clean_name and isinstance(val, (int, float)):
                genre_weights[clean_name] = max(float(val), float(genre_weights.get(clean_name, 0.0)))
        for idx, name in enumerate(taste.get("topGenres") or []):
            clean_name = str(name or "").strip()
            if clean_name:
                seed_w = round(max(1.0, 3.5 - idx * 0.3), 3)
                genre_weights[clean_name] = max(seed_w, float(genre_weights.get(clean_name, 0.0)))

        mood_weights = dict(existing.get("preferred_moods") or {})
        vibe = str(taste.get("vibe") or "").strip()
        if vibe:
            mood_weights[vibe] = max(2.0, float(mood_weights.get(vibe, 0.0)))
        for tag in taste.get("moodTags") or []:
            clean_tag = str(tag or "").strip()
            if clean_tag:
                mood_weights[clean_tag] = max(1.5, float(mood_weights.get(clean_tag, 0.0)))

        cat_weights = dict(existing.get("listening_patterns") or {})
        raw_cat = taste.get("categoryWeights") if isinstance(taste.get("categoryWeights"), dict) else {}
        for name, val in raw_cat.items():
            clean_name = str(name or "").strip()
            if clean_name and isinstance(val, (int, float)):
                cat_weights[clean_name] = max(float(val), float(cat_weights.get(clean_name, 0.0)))

        positive_signals = dict(existing.get("positive_signals") or {})
        for idx, tok in enumerate(taste.get("topTokens") or []):
            clean_tok = str(tok or "").strip()
            if clean_tok:
                positive_signals[clean_tok] = max(1.5 - idx * 0.08, float(positive_signals.get(clean_tok, 0.0)))

        negative_signals = dict(existing.get("negative_signals") or {})
        for tid in taste.get("skippedTrackIds") or []:
            clean_id = str(tid or "").strip()
            if clean_id:
                negative_signals[clean_id] = max(1.0, float(negative_signals.get(clean_id, 0.0)))

        payload = {
            "preferred_genres": genre_weights,
            "preferred_artists": artist_weights,
            "preferred_moods": mood_weights,
            "preferred_versions": existing.get("preferred_versions") or {},
            "listening_patterns": cat_weights,
            "positive_signals": positive_signals,
            "negative_signals": negative_signals,
        }
        self.db.upsert_taste_profile(acct, payload)
        self.invalidate(acct)
        return {"ok": True, "accountId": acct}

    # -------------------------------------------------------------- scoring
    @staticmethod
    def _cosine(a: dict[str, float], a_norm: float, b: dict[str, float], b_norm: float) -> float:
        if a_norm <= 0 or b_norm <= 0:
            return 0.0
        if len(a) > len(b):
            a, b = b, a
            a_norm, b_norm = b_norm, a_norm
        dot = sum(value * b.get(token, 0.0) for token, value in a.items())
        return dot / (a_norm * b_norm)

    def _query_vector(self, query: str, snapshot: ModelSnapshot) -> tuple[dict[str, float], float]:
        counts: Counter[str] = Counter(text.field_tokens(query))
        if not counts:
            return {}, 0.0
        vector = {
            token: (1.0 + math.log(weight)) * snapshot.idf.get(token, 1.0)
            for token, weight in counts.items()
        }
        norm = math.sqrt(sum(v * v for v in vector.values())) or 0.0
        return vector, norm

    def rank_tracks(
        self,
        query: str,
        resolved_artist_id: str | None = None,
        resolved_artist_name: str | None = None,
        limit: int = 40,
        extra_track_ids: Iterable[str] | None = None,
        focus_artist: bool = False,
        title_hint: str = "",
        account_id: str = "local",
    ) -> list[dict[str, Any]]:
        snapshot = self.snapshot()
        qvec, qnorm = self._query_vector(query, snapshot)
        profile = self.profile(account_id=account_id)
        normalized_query = text.normalize(query)
        normalized_hint = text.normalize(title_hint)
        artist_weight = 0.14
        title_weight = 0.22
        personal_weight = 0.08
        if resolved_artist_id or resolved_artist_name:
            artist_weight = 0.3
        if focus_artist:
            title_weight = 0.3
            artist_weight = 0.34
            personal_weight = 0.05
        if not qvec:
            scored = [
                (
                    doc,
                    (self._cosine(profile["vector"], profile["norm"], doc.vector, doc.norm) * 0.6)
                    + doc.popularity * 0.3
                    + self._recency(doc) * 0.1,
                )
                for doc in snapshot.documents.values()
            ]
            scored.sort(key=lambda item: item[1], reverse=True)
            return self._shape(scored[:limit], profile)

        target_ids = set(extra_track_ids or [])
        scored: list[tuple[Document, float]] = []
        for doc in snapshot.documents.values():
            cosine = self._cosine(qvec, qnorm, doc.vector, doc.norm)
            normalized_title = text.normalize(doc.title)
            title_sim = text.similarity(normalized_hint or normalized_query, doc.title)
            exact_title = bool(normalized_hint) and normalized_title == normalized_hint
            if exact_title:
                title_sim = 1.0
            elif normalized_hint and normalized_title.startswith(normalized_hint):
                title_sim = max(title_sim, 0.9)
            artist_match = bool(resolved_artist_id) and doc.artist_id == resolved_artist_id
            if artist_match:
                artist_sim = 1.0
            elif resolved_artist_name:
                artist_sim = text.similarity(resolved_artist_name, doc.artist)
            else:
                artist_sim = text.similarity(normalized_query, doc.artist) * 0.65
            personal = self._cosine(profile["vector"], profile["norm"], doc.vector, doc.norm)
            score = (
                cosine * max(0.2, 1.0 - artist_weight - title_weight - personal_weight - 0.06)
                + title_sim * title_weight
                + artist_sim * artist_weight
                + doc.popularity * 0.06
                + personal * personal_weight
            )
            if doc.track_id in target_ids:
                score += 0.02
            if exact_title:
                score += 0.16
            if focus_artist:
                if artist_match:
                    score += 0.11
                else:
                    score *= 0.6
            elif resolved_artist_id and artist_match:
                score += 0.04
            if resolved_artist_id and doc.artist_id == resolved_artist_id and focus_artist:
                score = max(score, 0.34 + cosine * 0.4 + doc.popularity * 0.08)
            if score > 0.015:
                scored.append((doc, score))
        scored.sort(key=lambda item: item[1], reverse=True)
        return self._shape(scored[:limit], profile)

    def _shape(
        self,
        scored: list[tuple[Document, float]],
        profile: dict[str, Any],
    ) -> list[dict[str, Any]]:
        output = []
        for doc, score in scored:
            reasons = self._reasons(doc, profile)
            output.append(
                {
                    "trackId": doc.track_id,
                    "score": round(float(score), 5),
                    "reasons": reasons,
                }
            )
        return output

    def _reasons(self, doc: Document, profile: dict[str, Any]) -> list[str]:
        reasons: list[str] = []
        top_tokens = profile.get("topTokens") or []
        shared = [token for token, _ in top_tokens if token in doc.vector]
        if shared:
            pretty = ", ".join(token.replace("_", " ") for token in shared[:2])
            reasons.append(f"Sesuai seleramu ({pretty})")
        norm_artist = text.normalize(doc.artist)
        top_artist_names = profile.get("topArtistNames") or {}
        if (doc.artist_id and doc.artist_id in (profile.get("topArtistIds") or {})) or (
            norm_artist and norm_artist in top_artist_names
        ):
            reasons.append(f"Artis favoritmu · {doc.artist}")
        if doc.genre and text.normalize(doc.genre) in (profile.get("genreAffinity") or {}):
            reasons.append(f"Cocok dengan genre {doc.genre}")
        if not reasons:
            reasons.append("Pilihan populer")
        return reasons[:2]

    @staticmethod
    def _recency(doc: Document) -> float:
        if not doc.added_at:
            return 0.0
        age_days = max(0.0, (time.time() - doc.added_at) / 86400.0)
        return 0.5 ** (age_days / 45.0)

    # --------------------------------------------------------------- profile
    def profile(self, account_id: str = "local") -> dict[str, Any]:
        acct = self._clean_account(account_id)
        snapshot = self.snapshot()
        acct_interactions = self.db.interaction_count(account_id=acct)
        cloud_row = self.db.get_taste_profile(acct)
        cloud_updated = int((cloud_row or {}).get("updated_at") or 0)

        with self._lock:
            cached = self._profile_caches.get(acct)
            if cached and cached[0] == snapshot.generation and cached[1] == acct_interactions and cached[2] == cloud_updated:
                return cached[3]

        interactions = self.db.interactions(days=730, account_id=acct)
        now = time.time()
        vector: dict[str, float] = defaultdict(float)
        artist_affinity: dict[str, float] = defaultdict(float)
        artist_name_affinity: dict[str, float] = defaultdict(float)
        genre_affinity: dict[str, float] = defaultdict(float)
        category_affinity: dict[str, float] = defaultdict(float)
        negative_track_ids: dict[str, float] = defaultdict(float)
        artist_skip_penalty: dict[str, float] = defaultdict(float)
        recent_played_ids: list[str] = []
        recent_played_seen: set[str] = set()
        per_track_weight: dict[str, float] = defaultdict(float)
        per_track_docs: dict[str, Document] = {}
        recent_titles: list[str] = []
        skipped_titles: list[str] = []
        query_events = 0

        for interaction in interactions:
            kind = interaction.get("kind") or "play"
            base = SIGNAL_WEIGHTS.get(kind, 0.0)
            if base == 0.0:
                continue
            stored_weight = float(interaction.get("weight") or 1.0)
            weight = base * stored_weight * _dual_decay(float(interaction.get("created_at") or now), now)
            track_id = interaction.get("track_id") or ""
            doc = snapshot.documents.get(track_id)

            if kind in ("skip", "dislike") and track_id:
                negative_track_ids[track_id] += abs(weight)
                if doc:
                    if doc.artist_id:
                        artist_skip_penalty[doc.artist_id] += abs(weight) * 0.6
                    if doc.artist:
                        artist_skip_penalty[text.normalize(doc.artist)] += abs(weight) * 0.6
                if doc and doc.title and len(skipped_titles) < 8:
                    skipped_titles.append(f"{doc.title} - {doc.artist}")
            elif kind in ("play", "complete", "replay") and track_id and track_id not in recent_played_seen:
                recent_played_seen.add(track_id)
                if len(recent_played_ids) < 25:
                    recent_played_ids.append(track_id)
                if doc and doc.title and len(recent_titles) < 12:
                    recent_titles.append(f"{doc.title} - {doc.artist}")

            if doc is None:
                continue
            per_track_weight[track_id] += weight
            per_track_docs[track_id] = doc
            if doc.artist_id:
                artist_affinity[doc.artist_id] += weight
            if doc.artist:
                artist_name_affinity[text.normalize(doc.artist)] += weight
            if doc.genre:
                genre_affinity[text.normalize(doc.genre)] += weight
            if doc.category:
                category_affinity[doc.category] += weight

            query = (interaction.get("query") or "").strip()
            if query and kind in ("search_click", "play"):
                query_events += 1
                qvec, qnorm = self._query_vector(query, snapshot)
                if qnorm:
                    for token, value in qvec.items():
                        vector[token] += (value / qnorm) * 0.28

        # Fold per-track vectors cleanly (cap single-song runaway).
        for track_id, weight in per_track_weight.items():
            capped = max(-2.8, min(4.8, weight))
            doc = per_track_docs[track_id]
            if doc.norm <= 0:
                continue
            scale = capped / doc.norm
            for token, value in doc.vector.items():
                vector[token] += value * scale

        # Hydrate from per-account cloud taste seed (bridges fresh devices cleanly).
        vibe = ""
        if cloud_row:
            for name, val in (cloud_row.get("preferred_artists") or {}).items():
                norm_name = text.normalize(str(name))
                if norm_name and isinstance(val, (int, float)):
                    artist_name_affinity[norm_name] += float(val) * 0.65
                    for tok in text.field_tokens(str(name)):
                        vector[tok] += float(val) * 0.25 * snapshot.idf.get(tok, 1.0)
            for gname, val in (cloud_row.get("preferred_genres") or {}).items():
                norm_g = text.normalize(str(gname))
                if norm_g and isinstance(val, (int, float)):
                    genre_affinity[norm_g] += float(val) * 0.65
                    for tok in text.field_tokens(str(gname)):
                        vector[tok] += float(val) * 0.22 * snapshot.idf.get(tok, 1.0)
            for cname, val in (cloud_row.get("listening_patterns") or {}).items():
                if cname and isinstance(val, (int, float)):
                    category_affinity[str(cname)] += float(val) * 0.6
            for tok, val in (cloud_row.get("positive_signals") or {}).items():
                if isinstance(val, (int, float)):
                    for subtok in text.field_tokens(str(tok)):
                        vector[subtok] += float(val) * 0.25 * snapshot.idf.get(subtok, 1.0)
            for tid, val in (cloud_row.get("negative_signals") or {}).items():
                if tid and isinstance(val, (int, float)):
                    negative_track_ids[str(tid)] += float(val) * 0.6
            moods = cloud_row.get("preferred_moods") or {}
            if moods:
                vibe = max(moods.items(), key=lambda item: float(item[1] or 0))[0]

        norm = math.sqrt(sum(v * v for v in vector.values())) or 0.0
        if norm:
            vector = {token: value / norm for token, value in vector.items() if abs(value) > 1e-6}
            norm = 1.0
        top_list = sorted(vector.items(), key=lambda item: item[1], reverse=True)[:24]

        sorted_artists = dict(
            sorted(
                ((k, v) for k, v in artist_affinity.items() if v > 0),
                key=lambda item: item[1],
                reverse=True,
            )[:12]
        )
        sorted_artist_names = dict(
            sorted(
                ((k, v) for k, v in artist_name_affinity.items() if v > 0),
                key=lambda item: item[1],
                reverse=True,
            )[:12]
        )

        result = {
            "accountId": acct,
            "vector": vector,
            "norm": norm,
            "artistAffinity": dict(artist_affinity),
            "artistNameAffinity": dict(artist_name_affinity),
            "genreAffinity": dict(genre_affinity),
            "categoryAffinity": dict(category_affinity),
            "negativeTrackIds": dict(negative_track_ids),
            "artistSkipPenalty": dict(artist_skip_penalty),
            "recentPlayedIds": recent_played_ids,
            "recentTitles": recent_titles,
            "skippedTitles": skipped_titles,
            "topTokens": top_list,
            "topArtistIds": sorted_artists,
            "topArtistNames": sorted_artist_names,
            "interactionCount": acct_interactions,
            "queryEvents": query_events,
            "vibe": vibe,
        }
        with self._lock:
            self._profile_caches[acct] = (snapshot.generation, acct_interactions, cloud_updated, result)
        return result

    # ---------------------------------------------------------- recommendations
    def recommend(
        self,
        limit: int = 12,
        exclude_ids: Iterable[str] | None = None,
        *,
        account_id: str = "local",
        extra_docs: list[dict[str, Any]] | None = None,
        collab_ids: Iterable[str] | None = None,
    ) -> list[dict[str, Any]]:
        acct = self._clean_account(account_id)
        snapshot = self.snapshot()
        profile = self.profile(account_id=acct)
        exclude = set(exclude_ids or [])
        collab_set = {str(cid) for cid in (collab_ids or []) if cid}
        now = time.time()
        current_year = time.localtime().tm_year

        # Merge local played docs + ephemeral verified catalog/chart docs.
        pool_docs: dict[str, Document] = dict(snapshot.documents)
        for raw in extra_docs or []:
            tid = str(raw.get("id") or "")
            if not tid or tid in pool_docs:
                continue
            pool_docs[tid] = _doc_from_row(raw, snapshot.idf, max(1, snapshot.max_plays))

        # Check cached silent AI rerank boosts and refresh silently in background.
        ai_boosts: dict[str, float] = {}
        if self.ai_advisor is not None and len(pool_docs) >= 3:
            taste_summary = {
                "topArtists": list((profile.get("topArtistNames") or {}).keys())[:8],
                "topGenres": [
                    g for g, w in sorted((profile.get("genreAffinity") or {}).items(), key=lambda x: x[1], reverse=True)
                    if w > 0
                ][:8],
                "topCategories": [
                    c for c, w in sorted((profile.get("categoryAffinity") or {}).items(), key=lambda x: x[1], reverse=True)
                    if w > 0
                ][:4],
                "recentTracks": profile.get("recentTitles") or [],
                "skippedTracks": profile.get("skippedTitles") or [],
                "vibe": profile.get("vibe") or "",
                "timeOfDay": self.ai_advisor.time_of_day_bucket(),
            }
            candidate_payloads = [
                {
                    "id": doc.track_id,
                    "title": doc.title,
                    "artist": doc.artist,
                    "genre": doc.genre,
                    "category": doc.category,
                }
                for doc in list(pool_docs.values())[:40]
                if doc.track_id not in exclude and is_current_hit(doc, current_year)
            ]
            ai_boosts = self.ai_advisor.get_cached_boosts(acct, taste_summary, candidate_payloads)
            if not ai_boosts:
                self.ai_advisor.schedule_background_rerank(
                    acct,
                    taste_summary,
                    candidate_payloads,
                    limit=max(limit, 16),
                )

        max_artist_id_aff = max((v for v in profile["artistAffinity"].values() if v > 0), default=1.0)
        max_artist_name_aff = max((v for v in profile["artistNameAffinity"].values() if v > 0), default=1.0)
        max_genre_aff = max((v for v in profile["genreAffinity"].values() if v > 0), default=1.0)
        max_cat_aff = max((v for v in profile["categoryAffinity"].values() if v > 0), default=1.0)
        recent_set = set((profile.get("recentPlayedIds") or [])[:8])
        negatives = profile.get("negativeTrackIds") or {}
        artist_skips = profile.get("artistSkipPenalty") or {}
        rnd = random.Random(f"{acct}:{int(now // 300)}")

        candidates: list[tuple[Document, float]] = []
        for doc in pool_docs.values():
            if doc.track_id in exclude or not is_current_hit(doc, current_year):
                continue

            semantic = self._cosine(profile["vector"], profile["norm"], doc.vector, doc.norm)
            by_id = profile["artistAffinity"].get(doc.artist_id, 0.0) / max_artist_id_aff
            by_name = profile["artistNameAffinity"].get(text.normalize(doc.artist), 0.0) / max_artist_name_aff
            artist_score = max(0.0, min(1.0, max(by_id, by_name)))

            genre_score = 0.0
            if doc.genre:
                genre_score = max(0.0, min(1.0, profile["genreAffinity"].get(text.normalize(doc.genre), 0.0) / max_genre_aff))
            cat_score = 0.0
            if doc.category:
                cat_score = max(0.0, min(1.0, profile["categoryAffinity"].get(doc.category, 0.0) / max_cat_aff))
            genre_cat_score = genre_score * 0.65 + cat_score * 0.35

            collab_score = 1.0 if doc.track_id in collab_set else 0.0
            ai_score = ai_boosts.get(doc.track_id, 0.0)
            freshness = max(doc.popularity, 0.25 if doc.source == "charts" else 0.0) * 0.65 + self._recency(doc) * 0.35
            exploration = rnd.uniform(0.0, 1.0)

            score = (
                semantic * 0.28
                + artist_score * 0.18
                + collab_score * 0.14
                + genre_cat_score * 0.12
                + ai_score * 0.12
                + freshness * 0.10
                + exploration * 0.06
            )

            # Skip penalty (track + artist dampening) & cooldown on recently played tracks
            neg = negatives.get(doc.track_id, 0.0)
            if neg > 0:
                score *= max(0.2, 1.0 - min(0.75, neg * 0.22))
            art_skip = max(
                float(artist_skips.get(doc.artist_id, 0.0)),
                float(artist_skips.get(text.normalize(doc.artist), 0.0)),
            )
            if art_skip > 0:
                score *= max(0.55, 1.0 - min(0.45, art_skip * 0.08))
            if doc.track_id in recent_set:
                score *= 0.45
            elif doc.last_played_at:
                elapsed_days = (now - doc.last_played_at) / 86400.0
                if elapsed_days < 2:
                    score *= 0.65
                elif elapsed_days < 7:
                    score *= 0.85

            if score > 0:
                candidates.append((doc, score))

        if not candidates:
            candidates = [
                (doc, max(doc.popularity, 0.1) + (0.14 if doc.source == "charts" else 0.0))
                for doc in pool_docs.values()
                if doc.track_id not in exclude and is_current_hit(doc, current_year)
            ]
        if not candidates:
            candidates = [(doc, max(doc.popularity, 0.1)) for doc in pool_docs.values() if doc.track_id not in exclude]

        # BaRT exploitation-exploration (80/20) + strict artist diversity cap:
        # enforce max 1 track per primary artist whenever enough unique artists exist.
        candidates.sort(key=lambda item: item[1], reverse=True)
        selected: list[tuple[Document, float]] = []
        artist_count: Counter[str] = Counter()
        pool = candidates[: max(120, limit * 8)]
        unique_artists = {
            (doc.artist_id or text.normalize(doc.artist.split(",")[0]))
            for doc, _ in pool
        }
        artist_cap = 1 if len(unique_artists) >= limit else 2

        while pool and len(selected) < limit:
            best_index = 0
            best_value = -math.inf
            eligible = False
            for index, (doc, relevance) in enumerate(pool):
                artist_key = doc.artist_id or text.normalize(doc.artist.split(",")[0])
                if artist_count[artist_key] >= artist_cap:
                    continue
                redundancy = 0.0
                for chosen, _ in selected[:6]:
                    redundancy = max(
                        redundancy,
                        self._cosine(doc.vector, doc.norm, chosen.vector, chosen.norm),
                    )
                value = relevance - redundancy * 0.24
                if value > best_value:
                    best_value = value
                    best_index = index
                    eligible = True
            if not eligible and artist_cap == 1:
                for index, (doc, relevance) in enumerate(pool):
                    artist_key = doc.artist_id or text.normalize(doc.artist.split(",")[0])
                    if artist_count[artist_key] >= 2:
                        continue
                    best_index = index
                    eligible = True
                    break
            if not eligible:
                best_index = max(range(len(pool)), key=lambda idx: pool[idx][1])
            doc, relevance = pool.pop(best_index)
            artist_key = doc.artist_id or text.normalize(doc.artist.split(",")[0])
            artist_count[artist_key] += 1
            selected.append((doc, relevance))

        return [
            {
                "trackId": doc.track_id,
                "score": round(float(score), 5),
                "reasons": self._reasons(doc, profile),
            }
            for doc, score in selected
        ]

    # --------------------------------------------------------------- insights
    def insights(self, account_id: str = "local") -> dict[str, Any]:
        acct = self._clean_account(account_id)
        snapshot = self.snapshot()
        profile = self.profile(account_id=acct)
        interactions = self.db.interactions(days=365, account_id=acct)
        kind_counts = Counter(i.get("kind") for i in interactions)
        artist_ids = list(profile["topArtistIds"].keys())[:10]
        artists = []
        for artist_id in artist_ids:
            artist = self.db.get_artist(artist_id)
            if artist:
                artists.append(
                    {
                        "id": artist_id,
                        "name": artist.get("name"),
                        "cover": artist.get("cover"),
                        "weight": round(profile["artistAffinity"].get(artist_id, 0.0), 4),
                    }
                )
        if not artists:
            for norm_name, weight in list((profile.get("topArtistNames") or {}).items())[:10]:
                artists.append(
                    {
                        "id": f"name:{norm_name}",
                        "name": norm_name.title(),
                        "cover": "",
                        "weight": round(float(weight), 4),
                    }
                )
        recent_queries = []
        seen = set()
        for interaction in interactions[:200]:
            query = (interaction.get("query") or "").strip()
            if query and query.lower() not in seen:
                seen.add(query.lower())
                recent_queries.append(query)
            if len(recent_queries) >= 8:
                break
        return {
            "accountId": acct,
            "interactionCount": profile["interactionCount"],
            "trackCount": self.db.count_played_tracks(acct) or snapshot.track_count,
            "modelGeneration": snapshot.generation,
            "kindCounts": dict(kind_counts),
            "topTokens": [
                {"token": token.replace("_", " "), "weight": round(weight, 4)}
                for token, weight in profile["topTokens"][:10]
                if weight > 0
            ],
            "topArtists": artists,
            "recentQueries": recent_queries,
            "recommendationMode": "personalized",
        }
