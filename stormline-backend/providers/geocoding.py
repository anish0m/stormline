"""HeiGIT Pelias autocomplete adapter (SRS IR-API-3, IR-SW-1, SR-SEC-2).

Uses the same key as routing. Results are limited to the contiguous US (the area the
planner accepts, SR-IN-1) and cached for 30 minutes per normalised query.
"""

from __future__ import annotations

import hashlib
from dataclasses import asdict, dataclass
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

from providers.http import ProviderError, send_with_retry

AUTOCOMPLETE_PATH = "/pelias/v1/autocomplete"
TIMEOUT_S = 3.0  # SR-EXT-3
MAX_RESULTS = 5
US_BOUNDS = {  # contiguous US, same box as SR-IN-1
    "boundary.rect.min_lat": 24.4,
    "boundary.rect.max_lat": 49.4,
    "boundary.rect.min_lon": -124.8,
    "boundary.rect.max_lon": -66.9,
}
_STATES = (  # contiguous US + DC
    "AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM "
    "NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY"
)
STATE_CODES = frozenset(_STATES.split())
WORDS_LIKE_STATES = frozenset({"in", "or", "me", "oh", "ok"})  # "lake in…" is not Indiana


@dataclass(frozen=True, slots=True)
class Suggestion:
    label: str
    lat: float
    lon: float


class GeocodeError(ProviderError):
    """Pelias failed or answered with something we cannot use."""


def make_client() -> httpx.Client:
    """httpx client with the ORS key header (key never logged)."""
    if not settings.ORS_API_KEY:
        raise GeocodeError("ORS_API_KEY is not set")
    return httpx.Client(
        base_url=settings.ORS_BASE_URL,
        headers={"Authorization": settings.ORS_API_KEY},
        timeout=TIMEOUT_S,
    )


def with_state_comma(query: str) -> str:
    """'Cheyenne WY' -> 'Cheyenne, WY': Pelias reads a bare trailing state code as a street
    type ('WY' = 'Way'), so the comma marks it as the state."""
    words = query.split()
    last = words[-1] if words else ""
    is_state = last.upper() in STATE_CODES and last not in WORDS_LIKE_STATES
    if len(words) > 1 and is_state and not words[-2].endswith(","):
        words[-2] += ","
    return " ".join(words)


def normalise(query: str) -> str:
    """Collapse whitespace and case so equal queries share one cache entry."""
    return " ".join(query.split()).lower()


def cache_key(query: str) -> str:
    """Hashed so free text never ends up raw in a cache key."""
    digest = hashlib.sha256(normalise(query).encode()).hexdigest()[:32]
    return f"geo:{digest}"


def parse_suggestions(payload: Any) -> list[Suggestion]:
    """Pelias GeoJSON -> up to MAX_RESULTS suggestions, duplicate labels dropped."""
    try:
        features = payload["features"]
        found: dict[str, Suggestion] = {}
        for feature in features:
            label = str(feature["properties"]["label"])
            lon, lat = (float(v) for v in feature["geometry"]["coordinates"][:2])
            found.setdefault(label, Suggestion(label, round(lat, 6), round(lon, 6)))
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise GeocodeError(f"unexpected Pelias response: {exc!r}") from exc
    return list(found.values())[:MAX_RESULTS]


def search(client: httpx.Client, query: str) -> list[Suggestion]:
    """Autocomplete a free-text place in the contiguous US, served from cache when possible."""
    text = with_state_comma(query)
    key = cache_key(text)
    cached = cache.get(key)
    if cached is not None:
        return [Suggestion(**item) for item in cached]
    params: dict[str, str | int | float] = {
        "text": text,
        "boundary.country": "USA",
        "size": MAX_RESULTS,
        **US_BOUNDS,
    }
    response = send_with_retry(
        client, "GET", AUTOCOMPLETE_PATH, name="Pelias", error=GeocodeError, params=params
    )
    if response.status_code != 200:
        raise GeocodeError(f"Pelias answered {response.status_code}", status=response.status_code)
    try:
        payload = response.json()
    except ValueError as exc:
        raise GeocodeError("Pelias returned invalid JSON", status=200) from exc
    suggestions = parse_suggestions(payload)
    cache.set(key, [asdict(s) for s in suggestions], settings.CACHE_TTL_SECONDS)
    return suggestions
