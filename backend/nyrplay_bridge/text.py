"""Text normalisation shared by search, dedupe and the learning model."""

from __future__ import annotations

import re
import time
import unicodedata
from difflib import SequenceMatcher

# English + Indonesian filler words that carry no genre/artist signal.
STOPWORDS = {
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by",
    "from", "at", "is", "are", "was", "be", "this", "that", "it", "its", "as",
    "my", "me", "i", "you", "your", "we", "our", "he", "she", "they",
    "lagu", "musik", "music", "song", "songs", "track", "tracks", "audio",
    "video", "official", "lyric", "lyrics", "lirik", "full", "album", "feat",
    "ft", "milik", "dari", "dan", "yang", "di", "ke", "untuk", "dengan",
    "pada", "ini", "itu", "aku", "kamu", "dia", "kita", "semua", "playlist",
    "terbaru", "baru", "best", "top", "hits", "version", "versi",
}

# Noise removed only for duplicate detection, never for display/search text.
_DEDUPE_NOISE = re.compile(
    r"\((?:[^()]*(?:remaster(?:ed)?|deluxe|bonus|explicit|clean|official|"
    r"audio|video|visuali[sz]er|lyrics?|hd|hq|4k|mv)[^()]*)\)"
    r"|\[(?:[^\[\]]*(?:remaster(?:ed)?|deluxe|bonus|official|audio|video|lyrics?)[^\[\]]*)\]",
    re.IGNORECASE,
)
_VERSION_PATTERNS = (
    ("live", re.compile(r"\b(live|concert)\b", re.IGNORECASE)),
    ("remix", re.compile(r"\b(remix|rmx|bootleg|flip)\b", re.IGNORECASE)),
    ("acoustic", re.compile(r"\b(acoustic|unplugged)\b", re.IGNORECASE)),
    ("instrumental", re.compile(r"\b(instrumental|karaoke|off\s*vocal)\b", re.IGNORECASE)),
    ("extended", re.compile(r"\b(extended|club\s*mix)\b", re.IGNORECASE)),
    ("slowed", re.compile(r"\b(slowed|reverb|sped\s*up|nightcore)\b", re.IGNORECASE)),
    ("demo", re.compile(r"\b(demo|early\s*version)\b", re.IGNORECASE)),
    ("cover", re.compile(r"\b(cover|tribute)\b", re.IGNORECASE)),
)

_WHITESPACE = re.compile(r"\s+")
_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)
_ID_SUFFIXES = ("kah", "lah", "nya", "kan", "an", "i", "mu", "ku", "pun")


def strip_diacritics(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def normalize(value: str) -> str:
    value = strip_diacritics(value or "").lower()
    value = value.replace("&", " and ")
    value = _NON_WORD.sub(" ", value)
    return _WHITESPACE.sub(" ", value).strip()


def stem(token: str) -> str:
    """Very light bilingual stemmer. Deliberately conservative so names survive."""
    if len(token) <= 3 or token.isdigit():
        return token
    for suffix in _ID_SUFFIXES:
        if token.endswith(suffix) and len(token) - len(suffix) >= 3:
            # Do not butcher common English words ending in -i / -an.
            if suffix in ("i", "an") and token.endswith(("tion", "sion", "ing")):
                break
            token = token[: -len(suffix)]
            break
    if token.endswith("ies") and len(token) > 4:
        token = token[:-3] + "y"
    elif token.endswith("es") and len(token) > 4:
        token = token[:-2]
    elif (
        token.endswith("s")
        and len(token) > 3
        and not token.endswith(("ss", "is", "us", "ics"))
    ):
        token = token[:-1]
    return token


def tokenize(value: str, *, keep_stopwords: bool = False) -> list[str]:
    tokens: list[str] = []
    for raw in normalize(value).split():
        if len(raw) < 2 and not raw.isdigit():
            continue
        if not keep_stopwords and raw in STOPWORDS:
            continue
        tokens.append(stem(raw))
    return tokens


def field_tokens(value: str) -> list[str]:
    """Tokens plus joined bigrams. Bigrams keep multi-word artist names coherent."""
    tokens = tokenize(value)
    if len(tokens) < 2:
        return tokens
    return tokens + [f"{tokens[i]}_{tokens[i + 1]}" for i in range(len(tokens) - 1)]


def char_ngrams(value: str, size: int = 3) -> set[str]:
    value = f"  {normalize(value)}  "
    if len(value) <= size:
        return {value}
    return {value[i : i + size] for i in range(len(value) - size + 1)}


def jaccard(left: set[str], right: set[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


def similarity(left: str, right: str) -> float:
    """Blend character trigram Jaccard and edit similarity (0..1)."""
    a, b = normalize(left), normalize(right)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    ng = jaccard(char_ngrams(a), char_ngrams(b))
    seq = SequenceMatcher(None, a, b).ratio()
    containment = 0.0
    if a in b or b in a:
        containment = min(len(a), len(b)) / max(len(a), len(b))
    return max(ng * 0.55 + seq * 0.45, containment * 0.92)


def version_tag(title: str) -> str:
    tags = [name for name, pattern in _VERSION_PATTERNS if pattern.search(title or "")]
    return "+".join(tags)


def dedupe_key(title: str, artist: str, duration_sec: int = 0) -> str:
    clean = _DEDUPE_NOISE.sub(" ", title or "")
    clean = re.sub(r"\b(remaster(?:ed)?|deluxe(?:\s+edition)?|bonus\s+track)\b", " ", clean, flags=re.I)
    tag = version_tag(title)
    return "|".join(
        part
        for part in (
            normalize(clean),
            normalize(artist.split(",")[0] if artist else ""),
            tag,
        )
        if part
    )


def duration_label(seconds: int) -> str:
    seconds = max(0, int(seconds or 0))
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def relative_time(timestamp: float | int | None) -> str:
    if not timestamp:
        return "Just now"
    delta = max(0, time.time() - float(timestamp))
    if delta < 60:
        return "Just now"
    if delta < 3600:
        return f"{int(delta // 60)}m ago"
    if delta < 86400:
        return f"{int(delta // 3600)}h ago"
    if delta < 86400 * 7:
        return f"{int(delta // 86400)}d ago"
    if delta < 86400 * 30:
        return f"{int(delta // (86400 * 7))}w ago"
    return time.strftime("%b %d", time.localtime(timestamp))


def parse_duration(value: object) -> int:
    if isinstance(value, (int, float)) and value > 0:
        return int(value)
    if not isinstance(value, str):
        return 0
    parts = value.strip().split(":")
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return 0
    seconds = 0
    for num in nums:
        seconds = seconds * 60 + num
    return seconds
