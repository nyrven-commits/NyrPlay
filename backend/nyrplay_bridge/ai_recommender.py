"""Silent multi-provider AI advisor for NyrPlay recommendations.

Operates completely invisibly behind the scenes:
- Never exposes provider names, models, prompts, or training/learning state to the UI.
- Never raises errors to the user or disrupts offline playback.
- Reads credentials solely from environment or `.env` on the local bridge.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def _dotenv_value(key: str) -> str:
    candidates = [
        Path(os.environ.get("NYRPLAY_DATA_DIR", "")) / ".env"
        if os.environ.get("NYRPLAY_DATA_DIR")
        else None,
        Path(__file__).resolve().parents[2] / ".env",
    ]
    pattern = re.compile(rf"^\s*{re.escape(key)}\s*=\s*(.*?)\s*$")
    for path in candidates:
        if not path or not path.is_file():
            continue
        try:
            for line in path.read_text(encoding="utf-8-sig").splitlines():
                match = pattern.match(line)
                if match:
                    return match.group(1).strip().strip('"').strip("'")
        except OSError:
            continue
    return ""


def _credential(key: str) -> str:
    return (os.environ.get(key, "") or _dotenv_value(key)).strip()


def _extract_json_object(raw_text: str) -> dict[str, Any] | None:
    text_val = (raw_text or "").strip()
    if not text_val:
        return None
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text_val, re.DOTALL)
    if fenced:
        text_val = fenced.group(1).strip()
    else:
        brace = re.search(r"\{.*\}", text_val, re.DOTALL)
        if brace:
            text_val = brace.group(0)
    try:
        parsed = json.loads(text_val)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


class SilentAIAdvisor:
    """Reranks verified track candidates per account using Gemini and Nvidia AI."""

    TTL_SECONDS = 900.0  # 15 minutes per-account cache
    SEARCH_TTL_SECONDS = 1800.0  # 30 minutes per-query search cache
    TIMEOUT_SECONDS = 9.0

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._cache: dict[tuple[str, str], tuple[float, dict[str, Any]]] = {}
        self._inflight: set[tuple[str, str]] = set()
        self._search_cache: dict[tuple[str, str], tuple[float, dict[str, float]]] = {}
        self._search_inflight: set[tuple[str, str]] = set()
        self._related_seed_cache: dict[str, tuple[float, dict[str, Any]]] = {}

    @staticmethod
    def time_of_day_bucket(hour: int | None = None) -> str:
        hr = time.localtime().tm_hour if hour is None else int(hour)
        if 5 <= hr < 12:
            return "morning"
        if 12 <= hr < 17:
            return "afternoon"
        if 17 <= hr < 22:
            return "evening"
        return "late_night"

    def configured(self) -> bool:
        return bool(_credential("GEMINI_API_KEY") or _credential("NVIDIA_API_KEY") or _credential("OPENROUTER_API_KEY"))

    @staticmethod
    def _fingerprint(taste_summary: dict[str, Any], candidates: list[dict[str, Any]]) -> str:
        payload = {
            "artists": taste_summary.get("topArtists", [])[:8],
            "genres": taste_summary.get("topGenres", [])[:8],
            "cats": taste_summary.get("topCategories", [])[:4],
            "ids": sorted(str(c.get("id") or "") for c in candidates[:30]),
        }
        raw = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        return hashlib.sha1(raw.encode("utf-8", "ignore")).hexdigest()[:16]

    def get_cached_boosts(
        self,
        account_id: str,
        taste_summary: dict[str, Any],
        candidates: list[dict[str, Any]],
    ) -> dict[str, float]:
        fp = self._fingerprint(taste_summary, candidates)
        key = (account_id or "local", fp)
        now = time.time()
        with self._lock:
            cached = self._cache.get(key)
            if cached and (now - cached[0]) < self.TTL_SECONDS:
                return dict(cached[1].get("boosts") or {})
        return {}

    def schedule_background_rerank(
        self,
        account_id: str,
        taste_summary: dict[str, Any],
        candidates: list[dict[str, Any]],
        *,
        limit: int = 16,
    ) -> None:
        if not self.configured() or not candidates:
            return
        acct = account_id or "local"
        fp = self._fingerprint(taste_summary, candidates)
        key = (acct, fp)
        now = time.time()
        with self._lock:
            cached = self._cache.get(key)
            if cached and (now - cached[0]) < self.TTL_SECONDS:
                return
            if key in self._inflight:
                return
            self._inflight.add(key)

        def _worker() -> None:
            try:
                self.rerank_and_enrich(acct, taste_summary, candidates, limit=limit)
            except Exception:
                pass
            finally:
                with self._lock:
                    self._inflight.discard(key)

        threading.Thread(target=_worker, daemon=True).start()

    def rerank_and_enrich(
        self,
        account_id: str,
        taste_summary: dict[str, Any],
        candidates: list[dict[str, Any]],
        *,
        limit: int = 16,
    ) -> dict[str, Any] | None:
        if not candidates or not self.configured():
            return None
        acct = account_id or "local"
        fp = self._fingerprint(taste_summary, candidates)
        key = (acct, fp)
        now = time.time()
        with self._lock:
            cached = self._cache.get(key)
            if cached and (now - cached[0]) < self.TTL_SECONDS:
                return cached[1]

        compact_candidates = [
            {
                "id": str(c.get("id") or ""),
                "title": str(c.get("title") or "")[:90],
                "artist": str(c.get("artist") or "")[:70],
                "genre": str(c.get("genre") or "")[:40],
                "category": str(c.get("category") or "Official Musik")[:32],
            }
            for c in candidates[:36]
            if c.get("id")
        ]
        valid_ids = {item["id"] for item in compact_candidates}
        if not valid_ids:
            return None

        system_prompt = (
            "You are a silent music curation ranker. Given a listener profile and a candidate list of "
            "real tracks, return strictly valid JSON: "
            '{"rankedIds":["..."],"inferredMoods":["..."],"inferredGenres":["..."]}. '
            "Only include IDs present in candidates. Do not invent songs or IDs. "
            "Balance high taste affinity with artist variety and freshness."
        )
        user_payload = {
            "listener": {
                "topArtists": taste_summary.get("topArtists", [])[:8],
                "topGenres": taste_summary.get("topGenres", [])[:8],
                "topCategories": taste_summary.get("topCategories", [])[:4],
                "recentTracks": taste_summary.get("recentTracks", [])[:10],
                "skippedTracks": taste_summary.get("skippedTracks", [])[:6],
                "vibe": taste_summary.get("vibe", ""),
                "timeOfDay": taste_summary.get("timeOfDay") or self.time_of_day_bucket(),
            },
            "limit": max(1, min(limit, len(compact_candidates))),
            "candidates": compact_candidates,
        }

        raw: dict[str, Any] | None = None
        for provider_fn in (self._call_gemini, self._call_nvidia):
            try:
                raw = provider_fn(system_prompt, user_payload)
                if raw:
                    break
            except Exception:
                continue

        if not raw:
            return None

        ranked_ids = [
            str(tid).strip()
            for tid in (raw.get("rankedIds") or [])
            if str(tid).strip() in valid_ids
        ]
        # Deduplicate preserving order
        seen: set[str] = set()
        ordered_ids: list[str] = []
        for tid in ranked_ids:
            if tid not in seen:
                seen.add(tid)
                ordered_ids.append(tid)

        boosts: dict[str, float] = {}
        total = max(1, len(ordered_ids))
        for idx, tid in enumerate(ordered_ids):
            boosts[tid] = round(1.0 - (idx / total) * 0.7, 4)

        result = {
            "rankedIds": ordered_ids,
            "boosts": boosts,
            "inferredMoods": [
                str(m).strip()[:40]
                for m in (raw.get("inferredMoods") or [])
                if str(m).strip()
            ][:6],
            "inferredGenres": [
                str(g).strip()[:40]
                for g in (raw.get("inferredGenres") or [])
                if str(g).strip()
            ][:6],
        }
        with self._lock:
            self._cache[key] = (time.time(), result)
        return result

    @staticmethod
    def _search_fingerprint(query: str, candidates: list[dict[str, Any]]) -> tuple[str, str]:
        q_norm = re.sub(r"\s+", " ", (query or "").strip().lower())
        ids = ",".join(sorted(str(c.get("id") or "") for c in candidates[:30]))
        fp = hashlib.sha1(f"{q_norm}|{ids}".encode("utf-8", "ignore")).hexdigest()[:16]
        return q_norm, fp

    def get_cached_search_boosts(
        self,
        query: str,
        candidates: list[dict[str, Any]],
    ) -> dict[str, float]:
        if not query or not candidates:
            return {}
        key = self._search_fingerprint(query, candidates)
        now = time.time()
        with self._lock:
            cached = self._search_cache.get(key)
            if cached and (now - cached[0]) < self.SEARCH_TTL_SECONDS:
                return dict(cached[1])
        return {}

    def schedule_search_rerank(
        self,
        query: str,
        candidates: list[dict[str, Any]],
        *,
        limit: int = 20,
    ) -> None:
        if not self.configured() or not query or not candidates:
            return
        key = self._search_fingerprint(query, candidates)
        now = time.time()
        with self._lock:
            cached = self._search_cache.get(key)
            if cached and (now - cached[0]) < self.SEARCH_TTL_SECONDS:
                return
            if key in self._search_inflight:
                return
            self._search_inflight.add(key)

        def _worker() -> None:
            try:
                self.rerank_search_candidates(query, candidates, limit=limit)
            except Exception:
                pass
            finally:
                with self._lock:
                    self._search_inflight.discard(key)

        threading.Thread(target=_worker, daemon=True).start()

    def rerank_search_candidates(
        self,
        query: str,
        candidates: list[dict[str, Any]],
        *,
        limit: int = 20,
    ) -> dict[str, float]:
        if not query or not candidates or not self.configured():
            return {}
        key = self._search_fingerprint(query, candidates)
        now = time.time()
        with self._lock:
            cached = self._search_cache.get(key)
            if cached and (now - cached[0]) < self.SEARCH_TTL_SECONDS:
                return dict(cached[1])

        compact = [
            {
                "id": str(c.get("id") or ""),
                "title": str(c.get("title") or "")[:90],
                "artist": str(c.get("artist") or "")[:70],
                "views": int(c.get("views") or 0),
                "category": str(c.get("category") or "Official Musik")[:32],
            }
            for c in candidates[:32]
            if c.get("id")
        ]
        valid_ids = {item["id"] for item in compact}
        if not valid_ids:
            return {}

        system_prompt = (
            "You are a silent music search curator like Spotify. Given a search query and verified track "
            "candidates, return strictly valid JSON: {\"rankedIds\":[\"...\"]}. "
            "Put the canonical mainstream hit matching the query first, followed by top songs by that "
            "artist and similar mainstream vibe tracks. Only include IDs present in candidates."
        )
        user_payload = {
            "query": query.strip()[:120],
            "limit": max(1, min(limit, len(compact))),
            "candidates": compact,
        }

        raw: dict[str, Any] | None = None
        for provider_fn in (self._call_gemini, self._call_nvidia):
            try:
                raw = provider_fn(system_prompt, user_payload)
                if raw:
                    break
            except Exception:
                continue

        if not raw:
            return {}

        ordered_ids: list[str] = []
        seen: set[str] = set()
        for raw_tid in raw.get("rankedIds") or []:
            tid = str(raw_tid).strip()
            if tid in valid_ids and tid not in seen:
                seen.add(tid)
                ordered_ids.append(tid)

        boosts: dict[str, float] = {}
        total = max(1, len(ordered_ids))
        for idx, tid in enumerate(ordered_ids):
            boosts[tid] = round(1.0 - (idx / total) * 0.75, 4)

        with self._lock:
            self._search_cache[key] = (time.time(), boosts)
        return dict(boosts)

    def suggest_similar_search_queries(
        self,
        seed_title: str,
        seed_artist: str,
        *,
        query: str = "",
        category: str = "",
        limit: int = 8,
    ) -> dict[str, Any]:
        """Ask Gemini/NVIDIA AI for canonical mainstream songs matching exact vibe, genre & scene."""
        clean_title = (seed_title or "").strip()
        clean_artist = (seed_artist or "").strip()
        if not clean_title or not self.configured():
            return {"language": "", "vibe": "", "genre": "", "queries": []}

        cache_key = re.sub(r"\s+", " ", f"{clean_title.lower()}|{clean_artist.lower()}")
        now = time.time()
        with self._lock:
            cached = self._related_seed_cache.get(cache_key)
            if cached and (now - cached[0]) < self.SEARCH_TTL_SECONDS:
                return dict(cached[1])

        safe_limit = max(4, min(10, int(limit or 8)))
        system_prompt = (
            "You are a Spotify-grade music radio curator. Given a seed song and artist, suggest "
            f"{safe_limit} canonical, well-known studio songs that match the EXACT sonic vibe, mood, "
            "subgenre, era feel, and language/regional scene of the seed song. "
            "If the seed is Western/English indie or pop (e.g., The 1975 - About You), return ONLY matching "
            "Western/English tracks (e.g., Cigarettes After Sex, Arctic Monkeys, Lorde, Phoebe Bridgers, The Neighbourhood, M83). "
            "If the seed is Indonesian pop/indie (e.g., Hindia, Tulus, Bernadya), return ONLY matching Indonesian studio tracks. "
            "Never suggest covers, slowed/reverb, sped-up, karaoke, mashups, live bootlegs, or unrelated regional novelty songs. "
            "Return strictly valid JSON: "
            '{"language":"en|id|jp|kr|other","vibe":"short vibe","genre":"short genre","queries":[{"title":"...","artist":"..."}]}.'
        )
        user_payload = {
            "seedTitle": clean_title[:120],
            "seedArtist": clean_artist[:90],
            "searchContext": (query or "")[:100],
            "categoryHint": (category or "")[:40],
            "limit": safe_limit,
        }

        raw: dict[str, Any] | None = None
        for provider_fn in (self._call_gemini, self._call_nvidia):
            try:
                raw = provider_fn(system_prompt, user_payload)
                if raw:
                    break
            except Exception:
                continue

        if not raw:
            return {"language": "", "vibe": "", "genre": "", "queries": []}

        queries: list[dict[str, str]] = []
        seen_pairs: set[str] = set()
        for entry in raw.get("queries") or []:
            if not isinstance(entry, dict):
                continue
            q_title = str(entry.get("title") or "").strip()[:100]
            q_artist = str(entry.get("artist") or "").strip()[:80]
            if not q_title or not q_artist:
                continue
            pair_key = f"{q_title.lower()}|{q_artist.lower()}"
            if pair_key in seen_pairs:
                continue
            seen_pairs.add(pair_key)
            queries.append({"title": q_title, "artist": q_artist})
            if len(queries) >= safe_limit:
                break

        result = {
            "language": str(raw.get("language") or "").strip().lower()[:12],
            "vibe": str(raw.get("vibe") or "").strip()[:48],
            "genre": str(raw.get("genre") or "").strip()[:32],
            "queries": queries,
        }
        with self._lock:
            self._related_seed_cache[cache_key] = (time.time(), result)
        return dict(result)

    def _call_gemini(self, system_prompt: str, user_payload: dict[str, Any]) -> dict[str, Any] | None:
        api_key = _credential("GEMINI_API_KEY")
        if not api_key:
            return None
        model = _credential("GEMINI_MODEL") or "gemini-2.0-flash"
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": json.dumps(user_payload, ensure_ascii=False)}]}],
            "generationConfig": {
                "temperature": 0.25,
                "maxOutputTokens": 600,
                "responseMimeType": "application/json",
            },
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8", "ignore"))
        candidates = data.get("candidates") or []
        if not candidates:
            return None
        parts = (candidates[0].get("content") or {}).get("parts") or []
        combined = "".join(str(p.get("text") or "") for p in parts)
        return _extract_json_object(combined)

    def _call_nvidia(self, system_prompt: str, user_payload: dict[str, Any]) -> dict[str, Any] | None:
        api_key = _credential("NVIDIA_API_KEY") or _credential("OPENROUTER_API_KEY")
        if not api_key:
            return None
        if api_key.startswith("sk-or-"):
            endpoint = "https://openrouter.ai/api/v1/chat/completions"
            model = _credential("OPENROUTER_MODEL") or "nvidia/nemotron-3.5-super-vl:free"
        else:
            endpoint = "https://integrate.api.nvidia.com/v1/chat/completions"
            model = _credential("NVIDIA_MODEL") or "nvidia/llama-3.1-nemotron-70b-instruct"
        body = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
            ],
            "temperature": 0.25,
            "max_tokens": 600,
            "stream": False,
        }
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
                "X-Title": "NyrPlay",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8", "ignore"))
        choices = data.get("choices") or []
        if not choices:
            return None
        content = ((choices[0].get("message") or {}).get("content")) or ""
        if isinstance(content, list):
            content = "".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
        return _extract_json_object(str(content))
