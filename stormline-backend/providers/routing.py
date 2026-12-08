"""OpenRouteService (HeiGIT) driving-hgv adapter (SRS SR-RTE-1..2, amendment A3).

Turns ORS GeoJSON into ProviderRoute objects that domain.sampling can use directly.
Real ORS alternatives only work up to 100 km; longer trips get synthetic ones (E2-2).
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import httpx
from django.conf import settings

from domain.sampling import LonLat, Step

logger = logging.getLogger(__name__)

DIRECTIONS_PATH = "/openrouteservice/v2/directions/driving-hgv/geojson"
ALTERNATIVES_MAX_M = 100_000  # HeiGIT limit for the alternative_routes algorithm
ALTERNATIVES = {"target_count": 3, "share_factor": 0.6, "weight_factor": 1.6}
ERROR_ALTERNATIVES_TOO_LONG = 2004
_RETRY_STATUS = {502, 503, 504}


@dataclass(frozen=True, slots=True)
class ProviderRoute:
    coords: tuple[LonLat, ...]
    steps: tuple[Step, ...]  # (first vertex, last vertex, seconds), contiguous
    distance_m: float
    duration_s: float


class RoutingError(Exception):
    """ORS failed or answered with something we cannot use."""

    def __init__(self, message: str, *, status: int | None = None, code: int | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


class AlternativesTooLongError(RoutingError):
    """ORS error 2004: the trip is too long for real alternatives (use synthetic ones)."""


def parse_routes(payload: Any) -> list[ProviderRoute]:
    """ORS GeoJSON FeatureCollection -> one ProviderRoute per feature, in ORS order."""
    try:
        features = payload["features"]
        routes = [_parse_feature(feature) for feature in features]
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise RoutingError(f"unexpected ORS response: {exc!r}") from exc
    if not routes:
        raise RoutingError("ORS returned no routes")
    return routes


def _parse_feature(feature: dict[str, Any]) -> ProviderRoute:
    coords = tuple((float(p[0]), float(p[1])) for p in feature["geometry"]["coordinates"])
    props = feature["properties"]
    steps = tuple(
        (int(s["way_points"][0]), int(s["way_points"][1]), float(s["duration"]))
        for segment in props["segments"]
        for s in segment["steps"]
    )
    if len(coords) < 2 or not steps:
        raise ValueError("route needs at least 2 coordinates and 1 step")
    summary = props["summary"]
    return ProviderRoute(
        coords=coords,
        steps=steps,
        distance_m=float(summary.get("distance", 0.0)),  # ORS omits 0 values
        duration_s=float(summary.get("duration", 0.0)),
    )


def _raise_for_error(response: httpx.Response) -> None:
    try:
        error = response.json().get("error", {})
        code, message = error.get("code"), error.get("message", response.text)
    except (ValueError, AttributeError):
        code, message = None, response.text
    cls = AlternativesTooLongError if code == ERROR_ALTERNATIVES_TOO_LONG else RoutingError
    raise cls(f"ORS {response.status_code}: {message}", status=response.status_code, code=code)


def make_client() -> httpx.Client:
    """httpx client with the ORS key header and timeout from settings (key never logged)."""
    if not settings.ORS_API_KEY:
        raise RoutingError("ORS_API_KEY is not set")
    return httpx.Client(
        base_url=settings.ORS_BASE_URL,
        headers={"Authorization": settings.ORS_API_KEY, "Accept": "application/geo+json"},
        timeout=settings.ORS_TIMEOUT_S,
    )


def fetch_routes(
    client: httpx.Client,
    start: LonLat,
    end: LonLat,
    *,
    via: Sequence[LonLat] = (),
    alternatives: bool = False,
) -> list[ProviderRoute]:
    """POST one directions request (1 retry on network errors and 502/503/504)."""
    coordinates = [list(start), *(list(p) for p in via), list(end)]
    body: dict[str, Any] = {"coordinates": coordinates}
    if via:
        body["radiuses"] = [-1] * len(coordinates)  # snap via points to the nearest road
    if alternatives:
        body["alternative_routes"] = ALTERNATIVES

    for attempt in (1, 2):
        try:
            response = client.post(DIRECTIONS_PATH, json=body)
        except httpx.HTTPError as exc:
            if attempt == 2:
                raise RoutingError(f"ORS request failed: {exc!r}") from exc
            logger.warning("ORS request failed (%r), retrying once", exc)
            continue
        if response.status_code in _RETRY_STATUS and attempt == 1:
            logger.warning("ORS answered %s, retrying once", response.status_code)
            continue
        if response.status_code != 200:
            _raise_for_error(response)
        try:
            payload = response.json()
        except ValueError as exc:
            raise RoutingError("ORS returned invalid JSON") from exc
        return parse_routes(payload)
    raise AssertionError("unreachable")  # pragma: no cover
