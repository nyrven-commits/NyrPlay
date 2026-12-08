"""Strict music validation and category classification for NyrPlay.

Only verified songs from identifiable artists belonging to:
- Official Musik
- Musik Viral Indo
- Musik Viral Barat
are allowed to enter search results, recommendations, or the library.
"""

from __future__ import annotations

import math
import re
from typing import Any

from . import text

CATEGORY_OFFICIAL = "Official Musik"
CATEGORY_VIRAL_INDO = "Musik Viral Indo"
CATEGORY_VIRAL_BARAT = "Musik Viral Barat"
ALLOWED_CATEGORIES = (
    CATEGORY_OFFICIAL,
    CATEGORY_VIRAL_INDO,
    CATEGORY_VIRAL_BARAT,
)

CATEGORY_ALIASES = {
    "all": "all",
    "": "all",
    "semua": "all",
    "official": CATEGORY_OFFICIAL,
    "official musik": CATEGORY_OFFICIAL,
    "official music": CATEGORY_OFFICIAL,
    "viral_indo": CATEGORY_VIRAL_INDO,
    "viral indo": CATEGORY_VIRAL_INDO,
    "musik viral indo": CATEGORY_VIRAL_INDO,
    "indonesia": CATEGORY_VIRAL_INDO,
    "viral_barat": CATEGORY_VIRAL_BARAT,
    "viral barat": CATEGORY_VIRAL_BARAT,
    "musik viral barat": CATEGORY_VIRAL_BARAT,
    "barat": CATEGORY_VIRAL_BARAT,
}

GENERIC_UNIDENTIFIED_ARTISTS = {
    "unknown",
    "unknown artist",
    "various",
    "various artists",
    "no artist",
    "audio",
    "music",
    "lyrics",
    "lirik",
    "karaoke",
    "podcast",
    "radio",
    "dj mix",
    "nonstop",
    "compilation",
    "playlist",
    "tv",
    "official",
    "channel",
    "topic",
}

NOISE_ARTIST_KEYWORDS = (
    "lyrics",
    "lirik",
    "karaoke",
    "nightcore",
    "8d audio",
    "slowed",
    "reverb",
    "sped up",
    "speed up",
    "bass boosted",
    "tribute",
    "reaction",
    "podcast",
    "tutorial",
    "full album",
    "1 hour",
    "10 hour",
    "10 hours",
    "bootleg",
    "unofficial",
    "fan made",
    "fanmade",
    "ringtone",
    "chipmunk",
    "daycore",
    "cover",
)

BANNED_TITLE_TERMS = (
    "karaoke",
    "instrumental",
    "nightcore",
    "daycore",
    "8d audio",
    "bass boosted",
    "bass boost",
    "earrape",
    "tribute",
    "reaction",
    "podcast",
    "interview",
    "behind the scenes",
    "trailer",
    "tutorial",
    "full album",
    "1 hour",
    "10 hour",
    "10 hours",
    "unofficial",
    "fan made",
    "fanmade",
    "bootleg",
    "ringtone",
    "chipmunk",
    "lyric video",
    "lirik video",
    "cover by",
    "piano cover",
    "guitar cover",
    "acoustic cover",
    "slowed + reverb",
    "slowed and reverb",
    "slowed reverb",
    "slowed",
    "reverbed",
    "sped up",
    "speed up",
    "jerseyclub",
    "jersey club",
    "mashup",
    "mash up",
    "terjemahan",
    "snippet",
    "leak",
    "tiktok",
    "tiktok version",
    "jedag jedug",
    "pargoy",
    "full bass",
    "amv",
    "gmv",
    "audio edit",
    "capcut",
)

STALE_GENRES = ("dangdut", "koplo", "keroncong", "campursari")

_INDO_WORDS = {
    "aku",
    "kamu",
    "cinta",
    "rindu",
    "hati",
    "jiwa",
    "kasih",
    "janji",
    "kenangan",
    "malam",
    "senja",
    "hujan",
    "rasa",
    "sepi",
    "pulang",
    "luka",
    "bahagia",
    "pergi",
    "tanpa",
    "bersama",
    "selamanya",
    "terbaik",
    "bintang",
    "langit",
    "tak",
    "ku",
    "yang",
    "di",
    "dari",
    "untuk",
    "bukan",
    "ingin",
    "satu",
    "duka",
    "abadi",
    "sejati",
    "pilu",
    "syahdu",
    "menunggu",
    "kembali",
    "tertawan",
    "sial",
    "komang",
    "sempurna",
}

_KNOWN_INDO_ARTISTS = {
    "tulus",
    "mahalini",
    "tiara andini",
    "lyodra",
    "ziva magnolya",
    "rizky febian",
    "bernadya",
    "nadin amizah",
    "pamungkas",
    "hindia",
    "feast",
    "fiersa besari",
    "juicy luicy",
    "fabio asher",
    "raisa",
    "isyana sarasvati",
    "afgan",
    "yura yunita",
    "ardhito pramono",
    "kunto aji",
    "sal priadi",
    "sheila on 7",
    "dewa 19",
    "noah",
    "peterpan",
    "rossa",
    "judika",
    "virgoun",
    "budi doremi",
    "andmesh",
    "keisya levronka",
    "azis hedra",
    "nyoman paul",
    "anggi marito",
    "ghea indrawari",
    "maliq & d'essentials",
    "reality club",
    "lomba sihir",
    "fourtwnty",
    "payung teduh",
    "efek rumah kaca",
    "barasuara",
    "perunggu",
    "ran",
    "gigi",
    "padi",
    "ungu",
    "wali",
    "armada",
    "geisha",
    "d'masiv",
    "nidji",
    "vierratale",
    "kangen band",
    "slank",
    "iwan fals",
    "chrisye",
    "glenn fredly",
    "maudy ayunda",
    "stephanie poetri",
    "niki",
    "rich brian",
    "warren hue",
    "weird genius",
    "marion jola",
    "brisa jodie",
    "for revenge",
    "last child",
}


BANNED_SUGGESTION_TERMS = (
    "slowed",
    "sped up",
    "speed up",
    "speedup",
    "reverb",
    "nightcore",
    "daycore",
    "karaoke",
    "instrumental",
    "8d",
    "3d audio",
    "bass boosted",
    "bass boost",
    "earrape",
    "cover",
    "1 hour",
    "10 hour",
    "10 hours",
    "ringtone",
    "bootleg",
    "unofficial",
    "mashup",
    "edit",
    "lyrics",
    "lirik",
    "tribute",
    "reaction",
    "tutorial",
    "podcast",
    "tiktok",
    "terjemahan",
    "arti lagu",
    "chord",
    "slow",
    "remix",
)


def parse_view_count(raw: Any) -> int:
    """Parse YouTube Music view/play count labels such as '113M', '1.2K', '56'."""
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        return max(0, int(raw))
    val = str(raw or "").strip().upper().replace(",", "")
    if not val:
        return 0
    match = re.match(r"^([0-9]+(?:\.[0-9]+)?)\s*([KMB]?)", val)
    if not match:
        return 0
    num = float(match.group(1))
    suffix = match.group(2)
    mult = {"": 1, "K": 1_000, "M": 1_000_000, "B": 1_000_000_000}.get(suffix, 1)
    return int(num * mult)


def is_clean_suggestion(suggestion: str) -> bool:
    """Reject search autocomplete suggestions that push non-official variants."""
    cleaned = (suggestion or "").strip().lower()
    if not cleaned:
        return False
    norm = text.normalize(cleaned)
    for term in BANNED_SUGGESTION_TERMS:
        if _contains_whole_phrase(norm, term) or _contains_whole_phrase(cleaned, term):
            return False
    return True


def normalize_category_filter(value: str | None) -> str:
    raw = (value or "").strip().lower()
    if raw in CATEGORY_ALIASES:
        return CATEGORY_ALIASES[raw]
    for cat in ALLOWED_CATEGORIES:
        if cat.lower() == raw:
            return cat
    return "all"


def matches_category(track_categories: list[str] | str | None, selected: str | None) -> bool:
    normalized = normalize_category_filter(selected)
    if normalized == "all":
        return True
    if isinstance(track_categories, str):
        cats = [c.strip() for c in track_categories.split(",") if c.strip()]
    elif isinstance(track_categories, list):
        cats = [str(c).strip() for c in track_categories if str(c).strip()]
    else:
        cats = []
    if not cats:
        return normalized == CATEGORY_OFFICIAL
    return normalized in cats


def _extract_artists(item: dict[str, Any], album: dict[str, Any] | None = None) -> tuple[list[str], list[str], bool]:
    raw_artists = item.get("artists")
    names: list[str] = []
    ids: list[str] = []
    if isinstance(raw_artists, list):
        for entry in raw_artists:
            if isinstance(entry, dict):
                name = str(entry.get("name") or "").strip()
                aid = str(entry.get("id") or "").strip()
                if name:
                    names.append(name)
                    ids.append(aid)
    elif isinstance(raw_artists, str) and raw_artists.strip():
        names.append(raw_artists.strip())
    single = item.get("artist")
    if not names and isinstance(single, str) and single.strip():
        names.append(single.strip())
    elif not names and isinstance(single, dict):
        name = str(single.get("name") or "").strip()
        aid = str(single.get("id") or "").strip()
        if name:
            names.append(name)
            ids.append(aid)

    has_album_artist = bool(album and album.get("artist"))
    if not names and album:
        alb_artist = str(album.get("artist") or "").strip()
        alb_id = str(album.get("artistId") or "").strip()
        if alb_artist:
            names.append(alb_artist)
            ids.append(alb_id)

    has_real_id = any(bool(aid and not aid.startswith("name:")) for aid in ids)
    if not has_real_id and album and str(album.get("artistId") or "").strip():
        aid = str(album.get("artistId") or "").strip()
        if not aid.startswith("name:"):
            has_real_id = True
    return names, ids, (has_real_id or has_album_artist)


def _contains_whole_phrase(haystack: str, phrase: str) -> bool:
    if not haystack or not phrase:
        return False
    pattern = r"(?<![a-z0-9])" + re.escape(phrase) + r"(?![a-z0-9])"
    return bool(re.search(pattern, haystack))


def _looks_indonesian(title: str, artist: str, genre: str) -> bool:
    artist_parts = [text.normalize(part) for part in re.split(r"[,&/]|\bfeat\.?\b|\bft\.?\b", artist, flags=re.IGNORECASE)]
    for part in artist_parts:
        if not part:
            continue
        if part in _KNOWN_INDO_ARTISTS:
            return True
        for known in _KNOWN_INDO_ARTISTS:
            if len(known) >= 6 and _contains_whole_phrase(part, known):
                return True
    if "indonesia" in genre.lower() or "indonesian" in genre.lower() or "pop indo" in genre.lower():
        return True
    words = set(text.normalize(title).split())
    hits = len(words & _INDO_WORDS)
    return hits >= 2


def validate_and_classify_track(
    item: dict[str, Any],
    *,
    source: str = "search",
    album: dict[str, Any] | None = None,
    chart_country: str = "",
    known_viral_indo: set[str] | None = None,
    known_viral_barat: set[str] | None = None,
) -> dict[str, Any] | None:
    """Validate that a raw track item is clean, verified, and categorized.

    Returns a normalized metadata dict with ``category``, ``categories``,
    and ``verifiedArtist``, or ``None`` if the track must be rejected.
    """
    video_id = str(item.get("videoId") or item.get("video_id") or "").strip()
    if not video_id:
        return None
    if str(item.get("videoType") or "").strip() == "MUSIC_VIDEO_TYPE_UGC":
        return None

    title = str(
        item.get("title")
        or (item.get("videoDetails") or {}).get("title")
        or item.get("name")
        or ""
    ).strip()
    if not title:
        return None

    names, ids, has_verified_channel = _extract_artists(item, album=album)
    primary_artist = names[0].strip() if names else ""
    artist_display = ", ".join(n for n in names if n).strip()
    if not primary_artist or not artist_display:
        return None

    norm_primary = text.normalize(primary_artist)
    if not norm_primary or norm_primary in GENERIC_UNIDENTIFIED_ARTISTS:
        return None

    norm_artist_all = text.normalize(artist_display)
    for kw in NOISE_ARTIST_KEYWORDS:
        if _contains_whole_phrase(norm_artist_all, kw):
            return None

    is_explicit_verified = bool(item.get("verifiedArtist")) or bool(chart_country) or source in ("charts", "album", "artist")
    if not has_verified_channel and not is_explicit_verified:
        return None

    # Duration sanity check (45s..600s when known)
    raw_duration = (
        item.get("duration_seconds")
        if item.get("duration_seconds") is not None
        else item.get("duration")
        or item.get("length")
        or (item.get("videoDetails") or {}).get("lengthSeconds")
        or item.get("durationSec")
    )
    duration_sec = text.parse_duration(raw_duration)
    if duration_sec > 0 and (duration_sec < 45 or duration_sec > 600):
        return None

    norm_title = text.normalize(title)
    lower_title = title.lower()
    for term in BANNED_TITLE_TERMS:
        if term in lower_title or _contains_whole_phrase(norm_title, term):
            return None
    if re.search(r"\bedit\b", norm_title) and not re.search(r"\b(radio|single)\s+edit\b", norm_title):
        return None

    genre = str(item.get("genre") or "").strip()
    tags = str(item.get("tags") or "").strip()
    haystack = text.normalize(f"{title} {artist_display} {genre} {tags}")
    for stale in STALE_GENRES:
        if _contains_whole_phrase(haystack, stale):
            return None

    # Categorization
    categories: list[str] = []
    upper_country = (chart_country or "").strip().upper()
    indo_ids = known_viral_indo or set()
    barat_ids = known_viral_barat or set()
    views = parse_view_count(item.get("views") or item.get("playCount"))

    is_viral_indo = (
        upper_country == "ID"
        or video_id in indo_ids
        or _looks_indonesian(title, artist_display, genre)
    )
    is_viral_barat = (
        upper_country in ("US", "GB", "ZZ")
        or video_id in barat_ids
        or (
            not is_viral_indo
            and (
                bool(upper_country)
                or bool(item.get("isViral"))
                or source == "charts"
                or views >= 5_000_000
            )
        )
    )
    if is_viral_indo and (upper_country == "ID" or video_id in indo_ids or views >= 3_000_000):
        categories.append(CATEGORY_VIRAL_INDO)
    elif is_viral_indo:
        # Still Indonesian official track; put Official Musik primary unless chart/viral verified
        pass
    if is_viral_barat:
        categories.append(CATEGORY_VIRAL_BARAT)
    if is_viral_indo and CATEGORY_VIRAL_INDO not in categories:
        categories.append(CATEGORY_VIRAL_INDO)
    categories.append(CATEGORY_OFFICIAL)

    # Deduplicate preserving priority order
    ordered_cats: list[str] = []
    for cat in categories:
        if cat in ALLOWED_CATEGORIES and cat not in ordered_cats:
            ordered_cats.append(cat)

    primary_category = ordered_cats[0] if ordered_cats else CATEGORY_OFFICIAL
    artist_id = ""
    for aid in ids:
        if aid:
            artist_id = aid
            break
    if album and album.get("artistId"):
        artist_id = str(album["artistId"])
    if not artist_id:
        artist_id = "name:" + norm_primary

    return {
        "videoId": video_id,
        "title": title,
        "artist": artist_display,
        "artistId": artist_id,
        "durationSec": duration_sec,
        "views": views,
        "genre": genre,
        "category": primary_category,
        "categories": ordered_cats,
        "verifiedArtist": True,
    }


def _primary_artist_norm(rec: dict[str, Any]) -> str:
    artist = str(rec.get("artist") or "")
    first = artist.split(",")[0].strip()
    return text.normalize(first)


def _rec_dedupe_key(rec: dict[str, Any]) -> str:
    return str(
        rec.get("dedupeKey")
        or text.dedupe_key(
            str(rec.get("title") or ""),
            str(rec.get("artist") or ""),
            int(rec.get("durationSec") or 0),
        )
    )


def curate_spotify_search_results(
    query: str,
    raw_records: list[dict[str, Any]],
    related_records: list[dict[str, Any]] | None = None,
    *,
    limit: int = 30,
    ai_boosts: dict[str, float] | None = None,
) -> list[dict[str, Any]]:
    """Rank search results like Spotify: canonical hit first, block obscure homonyms,
    and expand with same-artist hits plus verified mainstream similar-vibe tracks.
    """
    if not raw_records and not related_records:
        return []

    norm_query = text.normalize(query)
    query_tokens = [tok for tok in norm_query.split() if len(tok) >= 2]
    related = list(related_records or [])
    boosts = ai_boosts or {}

    # 1. Score raw search candidates to identify the canonical hit cleanly.
    scored_raw: list[tuple[float, int, dict[str, Any]]] = []
    for idx, rec in enumerate(raw_records):
        title = str(rec.get("title") or "")
        artist = str(rec.get("artist") or "")
        views = parse_view_count(rec.get("views"))
        title_sim = text.similarity(norm_query, title)
        if text.normalize(title) == norm_query:
            title_sim = 1.0
        artist_sim = text.similarity(norm_query, artist)
        artist_norm = text.normalize(artist)
        if artist_norm and artist_norm in norm_query:
            artist_sim = 1.0
        pop = math.log10(views + 1) / 9.0 if views > 0 else 0.0
        order_prior = max(0.0, 1.0 - idx * 0.04) * 0.14
        ai_bonus = float(boosts.get(str(rec.get("id") or ""), 0.0)) * 0.16
        score = title_sim * 0.42 + artist_sim * 0.24 + pop * 0.30 + order_prior + ai_bonus
        scored_raw.append((score, idx, rec))

    scored_raw.sort(key=lambda entry: entry[0], reverse=True)
    if not scored_raw:
        return related[:limit]

    canonical = scored_raw[0][2]
    canonical_artist = _primary_artist_norm(canonical)
    canonical_artist_id = str(canonical.get("artistId") or "").strip()
    canonical_title_norm = text.normalize(str(canonical.get("title") or ""))
    canonical_views = parse_view_count(canonical.get("views"))

    def is_same_artist(rec: dict[str, Any]) -> bool:
        aid = str(rec.get("artistId") or "").strip()
        if canonical_artist_id and aid and not canonical_artist_id.startswith("name:") and aid == canonical_artist_id:
            return True
        p_norm = _primary_artist_norm(rec)
        return bool(canonical_artist and p_norm and (p_norm == canonical_artist or canonical_artist in p_norm))

    def artist_explicitly_requested(rec: dict[str, Any]) -> bool:
        p_norm = _primary_artist_norm(rec)
        if not p_norm or not norm_query:
            return False
        if p_norm in norm_query:
            return True
        artist_words = [w for w in p_norm.split() if len(w) >= 3]
        return bool(artist_words and all(w in query_tokens for w in artist_words))

    # 2. Filter out obscure homonyms & low-traction noise from raw search results.
    curated_raw: list[dict[str, Any]] = [canonical]
    seen_keys: set[str] = {_rec_dedupe_key(canonical)}
    homonym_count = 0

    for _, _, rec in scored_raw[1:]:
        dkey = _rec_dedupe_key(rec)
        if dkey in seen_keys:
            continue

        same_art = is_same_artist(rec)
        explicit_art = artist_explicitly_requested(rec)
        rec_views = parse_view_count(rec.get("views"))
        rec_title_norm = text.normalize(str(rec.get("title") or ""))
        same_title = (
            bool(canonical_title_norm and rec_title_norm)
            and (
                rec_title_norm == canonical_title_norm
                or text.similarity(canonical_title_norm, rec_title_norm) >= 0.78
            )
        )

        if not same_art and not explicit_art:
            if same_title:
                # Homonym by a different artist: keep ONLY if it's ALSO a major hit.
                min_homonym_views = max(5_000_000, int(canonical_views * 0.10))
                if rec_views < min_homonym_views or homonym_count >= 1:
                    continue
                homonym_count += 1
            elif canonical_views >= 1_000_000:
                min_other_views = max(500_000, int(canonical_views * 0.05))
                if 0 < rec_views < min_other_views or rec_views == 0:
                    continue
            elif canonical_views >= 100_000 and 0 < rec_views < 50_000:
                continue

        seen_keys.add(dkey)
        curated_raw.append(rec)

    # 3. Partition watch-radio tracks into same-artist hits vs similar-vibe tracks.
    same_artist_pool: list[dict[str, Any]] = []
    similar_pool: list[dict[str, Any]] = []
    extra_raw_pool = curated_raw[1:]

    for rec in related:
        dkey = _rec_dedupe_key(rec)
        if dkey in seen_keys:
            continue
        seen_keys.add(dkey)
        if is_same_artist(rec):
            same_artist_pool.append(rec)
        else:
            similar_pool.append(rec)

    for rec in extra_raw_pool:
        if is_same_artist(rec):
            same_artist_pool.insert(0, rec)
        else:
            similar_pool.append(rec)

    if boosts:
        same_artist_pool.sort(
            key=lambda r: float(boosts.get(str(r.get("id") or ""), 0.0)),
            reverse=True,
        )
        similar_pool.sort(
            key=lambda r: float(boosts.get(str(r.get("id") or ""), 0.0)),
            reverse=True,
        )

    # 4. Assemble Spotify-like ranked list:
    #    #1 canonical track, #2 top same-artist song (e.g. Confident), then balanced mix.
    final: list[dict[str, Any]] = [canonical]
    artist_counts: dict[str, int] = {}
    same_idx = 0
    sim_idx = 0
    max_same_artist = max(2, min(8, int(math.ceil(limit * 0.4))))
    same_added = 0

    if same_idx < len(same_artist_pool) and len(final) < limit:
        final.append(same_artist_pool[same_idx])
        same_idx += 1
        same_added += 1

    turn = 0
    while len(final) < limit and (same_idx < len(same_artist_pool) or sim_idx < len(similar_pool)):
        pick_same = (turn % 3 == 1) and (same_added < max_same_artist) and (same_idx < len(same_artist_pool))
        if not pick_same and sim_idx >= len(similar_pool) and same_idx < len(same_artist_pool):
            pick_same = same_added < max_same_artist + 2

        if pick_same:
            cand = same_artist_pool[same_idx]
            same_idx += 1
            same_added += 1
            final.append(cand)
        elif sim_idx < len(similar_pool):
            cand = similar_pool[sim_idx]
            sim_idx += 1
            a_key = _primary_artist_norm(cand) or str(cand.get("artistId") or "")
            if artist_counts.get(a_key, 0) >= 2:
                continue
            artist_counts[a_key] = artist_counts.get(a_key, 0) + 1
            final.append(cand)
        else:
            break
        turn += 1

    return final[:limit]


def _extract_raw_thumb(item: dict[str, Any]) -> str:
    thumbs = item.get("thumbnails") or item.get("thumbnail") or []
    if isinstance(thumbs, dict):
        thumbs = [thumbs]
    if isinstance(thumbs, list) and thumbs:
        last = thumbs[-1]
        if isinstance(last, dict):
            return str(last.get("url") or "")
    return str(item.get("cover") or "")


def curate_search_artists(
    query: str,
    raw_artists: list[dict[str, Any]],
    curated_tracks: list[dict[str, Any]],
    *,
    limit: int = 8,
) -> list[dict[str, Any]]:
    """Filter Search Artists sidebar so canonical & verified mainstream artists
    appear first and obscure song-title homonyms are never shown."""
    norm_query = text.normalize(query)
    canonical_track = curated_tracks[0] if curated_tracks else None
    canonical_is_song_hit = bool(
        canonical_track
        and parse_view_count(canonical_track.get("views")) >= 1_000_000
        and text.similarity(norm_query, str(canonical_track.get("title") or "")) >= 0.72
    )

    raw_by_id: dict[str, dict[str, Any]] = {}
    raw_by_name: dict[str, dict[str, Any]] = {}
    clean_raw: list[dict[str, Any]] = []
    for item in raw_artists or []:
        aid = str(item.get("browseId") or item.get("channelId") or item.get("id") or "").strip()
        name = str(item.get("artist") or item.get("title") or item.get("name") or "").strip()
        norm_name = text.normalize(name)
        if not aid or aid.startswith("name:") or not name or not norm_name:
            continue
        if norm_name in GENERIC_UNIDENTIFIED_ARTISTS:
            continue
        if any(_contains_whole_phrase(norm_name, kw) for kw in NOISE_ARTIST_KEYWORDS):
            continue
        entry = {
            "id": aid,
            "name": name,
            "norm": norm_name,
            "cover": _extract_raw_thumb(item),
            "subscribers": str(item.get("subscribers") or "").strip(),
            "monthlyListeners": str(item.get("monthlyListeners") or "").strip(),
        }
        raw_by_id[aid] = entry
        raw_by_name.setdefault(norm_name, entry)
        clean_raw.append(entry)

    result: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_names: set[str] = set()
    curated_artist_ids: set[str] = set()
    curated_artist_norms: set[str] = set()

    for tr in curated_tracks or []:
        tr_artist_raw = str(tr.get("artist") or "").strip()
        tr_id = str(tr.get("artistId") or "").strip()
        primary_name = tr_artist_raw.split(",")[0].strip() if tr_artist_raw else ""
        norm_name = text.normalize(primary_name)
        if not norm_name or norm_name in GENERIC_UNIDENTIFIED_ARTISTS:
            continue
        if tr_id and not tr_id.startswith("name:"):
            curated_artist_ids.add(tr_id)
        curated_artist_norms.add(norm_name)

        raw_match = raw_by_id.get(tr_id) or raw_by_name.get(norm_name)
        aid = (raw_match["id"] if raw_match else tr_id) or f"name:{norm_name}"
        if aid in seen_ids or norm_name in seen_names:
            continue
        seen_ids.add(aid)
        seen_names.add(norm_name)
        result.append(
            {
                "id": aid,
                "name": raw_match["name"] if raw_match else primary_name,
                "cover": (raw_match["cover"] if raw_match and raw_match["cover"] else str(tr.get("cover") or "")),
                "subscribers": raw_match["subscribers"] if raw_match else "",
                "monthlyListeners": raw_match["monthlyListeners"] if raw_match else "",
            }
        )
        if len(result) >= limit:
            return result

    for entry in clean_raw:
        if len(result) >= limit:
            break
        aid = entry["id"]
        norm_name = entry["norm"]
        if aid in seen_ids or norm_name in seen_names:
            continue
        audience = max(
            parse_view_count(entry["subscribers"]),
            parse_view_count(entry["monthlyListeners"]),
        )
        in_curated = (aid in curated_artist_ids) or (norm_name in curated_artist_norms)
        if not in_curated:
            if canonical_is_song_hit and audience < 200_000:
                continue
            if curated_artist_norms and audience <= 0:
                continue
        seen_ids.add(aid)
        seen_names.add(norm_name)
        result.append(
            {
                "id": aid,
                "name": entry["name"],
                "cover": entry["cover"],
                "subscribers": entry["subscribers"],
                "monthlyListeners": entry["monthlyListeners"],
            }
        )

    return result[:limit]

