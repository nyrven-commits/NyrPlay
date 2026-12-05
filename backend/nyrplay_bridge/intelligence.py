"""Content-based filtering and the self-learning taste model.

The model is a field-weighted TF-IDF vector space. Tracks are documents,
queries are short documents, and the listener profile is a decayed Rocchio
centroid built from every explicit and implicit signal we receive.

Nothing here depends on a remote AI service: the model keeps improving as
the local library and interaction log grow.
"""

from __future__ import annotations

import math
import threading
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any, Iterable

from . import text

FIELD_WEIGHTS = {
    "title": 3.0,
    "artist": 2.7,
    "album": 1.35,
    "tags": 1.15,
    "year": 0.35,
}

SIGNAL_WEIGHTS = {
    "play": 0.7,
    "complete": 1.8,
    "like": 2.6,
    "unlike": -2.6,
    "skip": -0.85,
    "queue": 1.0,
    "playlist_add": 2.0,
    "search_click": 1.15,
    "replay": 2.2,
    "open_lyrics": 0.5,
    "dislike": -3.0,
}

HALF_LIFE_DAYS = 30.0


def _decay(created_at: float, now: float) -> float:
    age_days = max(0.0, (now - created_at) / 86400.0)
    return 0.5 ** (age_days / HALF_LIFE_DAYS)


STALE_GENRES = ("dangdut", "keroncong", "campursari", "koplo")


def is_current_hit(doc: "Document", current_year: int) -> bool:
    """Recommendations stay recent; old or regional-genre tracks remain searchable."""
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


class RecommendationEngine:
    def __init__(self, db):
        self.db = db
        self._lock = threading.RLock()
        self._snapshot: ModelSnapshot | None = None
        self._generation = 0
        self._profile_cache: tuple[int, int, dict[str, float], dict[str, float], list[dict[str, Any]]] | None = None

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
        for row, counts in tokenized:
            vector: dict[str, float] = {}
            for token, weighted_tf in counts.items():
                tf = 1.0 + math.log(weighted_tf) if weighted_tf > 0 else 0.0
                vector[token] = tf * idf.get(token, 1.0)
            norm = math.sqrt(sum(v * v for v in vector.values())) or 1.0
            plays = int(row.get("plays") or 0)
            documents[row["id"]] = Document(
                track_id=row["id"],
                vector=vector,
                norm=norm,
                title=row.get("title") or "",
                artist=row.get("artist") or "",
                artist_id=row.get("artist_id") or "",
                album=row.get("album") or "",
                year=str(row.get("year") or ""),
                genre=str(row.get("genre") or ""),
                tags=str(row.get("tags") or ""),
                source=str(row.get("source") or ""),
                popularity=(math.log1p(plays) / math.log1p(max_plays)) if max_plays else 0.0,
                added_at=float(row.get("added_at") or 0),
                last_played_at=float(row.get("last_played_at") or 0),
            )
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
            # IDF has to follow the corpus. Play counters do not require a rebuild.
            if current.track_count != self.db.count_tracks():
                self._snapshot = self._build_snapshot()
            return self._snapshot

    def invalidate(self) -> None:
        with self._lock:
            self._snapshot = None
            self._profile_cache = None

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
        """Persist one learning signal and refresh the online profile view."""
        if kind not in SIGNAL_WEIGHTS:
            raise ValueError(f"Unknown learning signal: {kind}")
        weight = max(0.05, min(5.0, float(weight or 1.0)))
        self.db.add_interaction(
            track_id,
            kind,
            weight,
            query=query,
            position_sec=position_sec,
            duration_sec=duration_sec,
            account_id=account_id,
        )
        if kind in ("play", "complete", "replay"):
            self.db.bump_track_play(track_id)
        with self._lock:
            if self._snapshot is not None:
                self._snapshot.interaction_count = self.db.interaction_count()
            self._profile_cache = None
        return {"kind": kind, "weight": weight, "trackId": track_id}

    # -------------------------------------------------------------- scoring
    @staticmethod
    def _cosine(a: dict[str, float], a_norm: float, b: dict[str, float], b_norm: float) -> float:
        if a_norm <= 0 or b_norm <= 0:
            return 0.0
        # Iterate the smaller sparse vector.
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
    ) -> list[dict[str, Any]]:
        snapshot = self.snapshot()
        qvec, qnorm = self._query_vector(query, snapshot)
        profile = self.profile()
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
            # Empty query: rank by personal relevance and popularity.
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
            return self._shape(scored[:limit], snapshot, profile)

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
            # Strong artist page mode: anything by the artist is relevant.
            if resolved_artist_id and doc.artist_id == resolved_artist_id and focus_artist:
                score = max(score, 0.34 + cosine * 0.4 + doc.popularity * 0.08)
            if score > 0.015:
                scored.append((doc, score))
        scored.sort(key=lambda item: item[1], reverse=True)
        return self._shape(scored[:limit], snapshot, profile)

    def _shape(
        self,
        scored: list[tuple[Document, float]],
        snapshot: ModelSnapshot,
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
            reasons.append(f"Matches your taste for {pretty}")
        if doc.artist_id and doc.artist_id in (profile.get("topArtistIds") or {}):
            reasons.append(f"You keep coming back to {doc.artist}")
        if doc.popularity > 0.55:
            reasons.append("Popular in your library")
        if not reasons:
            reasons.append("Fresh discovery")
        return reasons[:2]

    @staticmethod
    def _recency(doc: Document) -> float:
        if not doc.added_at:
            return 0.0
        age_days = max(0.0, (time.time() - doc.added_at) / 86400.0)
        return 0.5 ** (age_days / 45.0)

    # --------------------------------------------------------------- profile
    def profile(self) -> dict[str, Any]:
        snapshot = self.snapshot()
        key = (snapshot.generation, snapshot.interaction_count)
        with self._lock:
            if self._profile_cache and self._profile_cache[0] == key[0] and self._profile_cache[1] == key[1]:
                _, _, vector, artist_affinity, top_list = self._profile_cache
                norm = math.sqrt(sum(v * v for v in vector.values())) or 0.0
                return {
                    "vector": vector,
                    "norm": norm,
                    "artistAffinity": artist_affinity,
                    "topTokens": top_list,
                    "topArtistIds": dict(
                        sorted(artist_affinity.items(), key=lambda item: item[1], reverse=True)[:8]
                    ),
                    "interactionCount": snapshot.interaction_count,
                }

        interactions = self.db.interactions(days=730)
        now = time.time()
        vector: dict[str, float] = defaultdict(float)
        artist_affinity: dict[str, float] = defaultdict(float)
        per_track_weight: dict[str, float] = defaultdict(float)
        per_track_docs: dict[str, Document] = {}
        query_events = 0

        for interaction in interactions:
            kind = interaction.get("kind") or "play"
            base = SIGNAL_WEIGHTS.get(kind, 0.0)
            if base == 0.0:
                continue
            stored_weight = float(interaction.get("weight") or 1.0)
            weight = base * stored_weight * _decay(float(interaction.get("created_at") or now), now)
            track_id = interaction.get("track_id") or ""
            doc = snapshot.documents.get(track_id)
            if doc is None:
                continue
            per_track_weight[track_id] += weight
            per_track_docs[track_id] = doc
            if doc.artist_id:
                artist_affinity[doc.artist_id] += weight
            query = (interaction.get("query") or "").strip()
            if query and kind in ("search_click", "play"):
                query_events += 1
                qvec, qnorm = self._query_vector(query, snapshot)
                if qnorm:
                    for token, value in qvec.items():
                        vector[token] += (value / qnorm) * 0.28

        # Cap runaway repeats of a single track and fold track vectors in.
        for track_id, weight in per_track_weight.items():
            capped = max(-2.5, min(4.5, weight))
            doc = per_track_docs[track_id]
            if doc.norm <= 0:
                continue
            scale = capped / doc.norm
            for token, value in doc.vector.items():
                vector[token] += value * scale

        norm = math.sqrt(sum(v * v for v in vector.values())) or 0.0
        if norm:
            vector = {token: value / norm for token, value in vector.items() if abs(value) > 1e-6}
            norm = 1.0
        top_list = sorted(vector.items(), key=lambda item: item[1], reverse=True)[:24]

        with self._lock:
            self._profile_cache = (
                snapshot.generation,
                snapshot.interaction_count,
                dict(vector),
                dict(artist_affinity),
                top_list,
            )
        return {
            "vector": vector,
            "norm": norm,
            "artistAffinity": dict(artist_affinity),
            "topTokens": top_list,
            "topArtistIds": dict(
                sorted(artist_affinity.items(), key=lambda item: item[1], reverse=True)[:8]
            ),
            "interactionCount": snapshot.interaction_count,
            "queryEvents": query_events,
        }

    # ---------------------------------------------------------- recommendations
    def recommend(self, limit: int = 12, exclude_ids: Iterable[str] | None = None) -> list[dict[str, Any]]:
        snapshot = self.snapshot()
        profile = self.profile()
        exclude = set(exclude_ids or [])
        candidates: list[tuple[Document, float]] = []
        now = time.time()
        current_year = time.localtime().tm_year
        for doc in snapshot.documents.values():
            if doc.track_id in exclude or not is_current_hit(doc, current_year):
                continue
            semantic = self._cosine(profile["vector"], profile["norm"], doc.vector, doc.norm)
            artist_affinity = profile["artistAffinity"].get(doc.artist_id, 0.0)
            affinity_score = 0.0
            if artist_affinity > 0:
                max_affinity = max(profile["artistAffinity"].values(), default=1.0)
                affinity_score = min(1.0, artist_affinity / max_affinity)
            score = (
                semantic * 0.52
                + affinity_score * 0.15
                + doc.popularity * 0.20
                + self._recency(doc) * 0.08
                + (0.14 if doc.source == "charts" else 0.0)
            )
            # Gently counter endless repeats of the same song.
            if doc.last_played_at:
                elapsed_days = (now - doc.last_played_at) / 86400.0
                if elapsed_days < 2:
                    score *= 0.55
                elif elapsed_days < 7:
                    score *= 0.82
            if score > 0:
                candidates.append((doc, score))

        if not candidates:
            candidates = [
                (doc, doc.popularity + (0.14 if doc.source == "charts" else 0.0))
                for doc in snapshot.documents.values()
                if is_current_hit(doc, current_year)
            ]
        if not candidates:
            candidates = [(doc, doc.popularity) for doc in snapshot.documents.values()]

        # MMR: relevant, but not twelve copies of the same vibe.
        candidates.sort(key=lambda item: item[1], reverse=True)
        selected: list[tuple[Document, float]] = []
        artist_count: Counter[str] = Counter()
        pool = candidates[: max(120, limit * 8)]
        while pool and len(selected) < limit:
            best_index = 0
            best_value = -math.inf
            eligible = False
            for index, (doc, relevance) in enumerate(pool):
                if artist_count[doc.artist_id] >= 3:
                    continue
                redundancy = 0.0
                for chosen, _ in selected[:6]:
                    redundancy = max(
                        redundancy,
                        self._cosine(doc.vector, doc.norm, chosen.vector, chosen.norm),
                    )
                value = relevance - redundancy * 0.22
                if value > best_value:
                    best_value = value
                    best_index = index
                    eligible = True
            if not eligible:
                # Everything left is from saturated artists; fill by relevance.
                best_index = max(range(len(pool)), key=lambda idx: pool[idx][1])
            doc, relevance = pool.pop(best_index)
            artist_count[doc.artist_id] += 1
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
    def insights(self) -> dict[str, Any]:
        snapshot = self.snapshot()
        profile = self.profile()
        interactions = self.db.interactions(days=365)
        kind_counts = Counter(i.get("kind") for i in interactions)
        artist_ids = list(profile["artistAffinity"].keys())[:10]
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
            "interactionCount": snapshot.interaction_count,
            "trackCount": snapshot.track_count,
            "modelGeneration": snapshot.generation,
            "kindCounts": dict(kind_counts),
            "topTokens": [
                {"token": token.replace("_", " "), "weight": round(weight, 4)}
                for token, weight in profile["topTokens"][:10]
                if weight > 0
            ],
            "topArtists": artists,
            "recentQueries": recent_queries,
            "recommendationMode": "field-weighted TF-IDF + cosine (CBF)",
        }
