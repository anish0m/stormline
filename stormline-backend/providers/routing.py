"""OpenRouteService (HeiGIT) driving-hgv adapter (SRS SR-RTE-1..5, amendment A3).

Turns ORS GeoJSON into ProviderRoute objects that domain.sampling can use directly.
Real ORS alternatives only work up to 100 km; plan_routes makes up the rest with
synthetic via-routes (SR-RTE-3) and labels the distinct routes A, B, C.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

import httpx
from django.conf import settings

from domain.alternatives import distinct_by_duration, is_spur, offset_waypoints
from domain.sampling import LonLat, Step, haversine_mi
from providers.http import ProviderError, send_with_retry

logger = logging.getLogger(__name__)

DIRECTIONS_PATH = "/openrouteservice/v2/directions/driving-hgv/geojson"
RETRY_OFFSET_SCALES = (2.0, 0.5)  # retries for missing synthetic routes: wider, then closer
ALTERNATIVES_MAX_M = 100_000  # HeiGIT limit for the alternative_routes algorithm
ALTERNATIVES = {"target_count": 3, "share_factor": 0.6, "weight_factor": 1.6}
ERROR_ALTERNATIVES_TOO_LONG = 2004
M_PER_MI = 1609.344
TARGET_ROUTES = 3
LABELS = "ABC"
# ORS snaps to a road within 350 m by default, which misses geocoded area centres (error 2010)
ENDPOINT_SNAP_M = 5_000


@dataclass(frozen=True, slots=True)
class ProviderRoute:
    coords: tuple[LonLat, ...]
    steps: tuple[Step, ...]  # (first vertex, last vertex, seconds), contiguous
    distance_m: float
    duration_s: float


@dataclass(frozen=True, slots=True)
class PlannedRoute:
    label: str  # A, B, C by ascending duration (SR-RTE-5)
    route: ProviderRoute
    synthetic: bool  # made up via an offset waypoint (SR-RTE-3)


class RoutingError(ProviderError):
    """ORS failed or answered with something we cannot use."""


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
    """POST one directions request (retry policy: providers.http.send_with_retry)."""
    coordinates = [list(start), *(list(p) for p in via), list(end)]
    # origin/destination snap within ENDPOINT_SNAP_M; via points snap to the nearest road
    radiuses = [ENDPOINT_SNAP_M, *(-1 for _ in via), ENDPOINT_SNAP_M]
    body: dict[str, Any] = {"coordinates": coordinates, "radiuses": radiuses}
    if alternatives:
        body["alternative_routes"] = ALTERNATIVES

    response = send_with_retry(
        client, "POST", DIRECTIONS_PATH, name="ORS", error=RoutingError, json=body
    )
    if response.status_code != 200:
        _raise_for_error(response)
    try:
        payload = response.json()
    except ValueError as exc:
        raise RoutingError("ORS returned invalid JSON") from exc
    return parse_routes(payload)


def _real_routes(client: httpx.Client, start: LonLat, end: LonLat) -> list[ProviderRoute]:
    """SR-RTE-1: ORS alternatives when the trip can be <= 100 km, else the direct route."""
    if haversine_mi(start, end) * M_PER_MI > ALTERNATIVES_MAX_M:
        return fetch_routes(client, start, end)  # the road is at least this long: skip 2004
    try:
        return fetch_routes(client, start, end, alternatives=True)
    except AlternativesTooLongError:
        return fetch_routes(client, start, end)


def _via_route(
    client: httpx.Client, start: LonLat, end: LonLat, waypoint: LonLat
) -> ProviderRoute | None:
    """One synthetic route; a failure or an out-and-back detour only costs this alternative."""
    try:
        route = fetch_routes(client, start, end, via=[waypoint])[0]
    except RoutingError as exc:
        logger.warning("synthetic route via %s failed: %s", waypoint, exc)
        return None
    if is_spur(route.coords):
        logger.info("synthetic route via %s doubles back on itself, dropped", waypoint)
        return None
    return route


def _via_routes(
    client: httpx.Client, start: LonLat, end: LonLat, waypoints: list[LonLat]
) -> list[ProviderRoute]:
    """The synthetic routes through each waypoint that worked, fetched in parallel."""
    with ThreadPoolExecutor(max_workers=len(waypoints)) as pool:
        routes = list(pool.map(lambda w: _via_route(client, start, end, w), waypoints))
    return [route for route in routes if route is not None]


def _distinct(candidates: list[tuple[ProviderRoute, bool]]) -> list[tuple[ProviderRoute, bool]]:
    """SR-RTE-4: drop the slower of each duplicate pair; result is fastest first."""
    keep = distinct_by_duration(
        [route.coords for route, _ in candidates], [route.duration_s for route, _ in candidates]
    )
    return [candidates[i] for i in keep]


def plan_routes(client: httpx.Client, start: LonLat, end: LonLat) -> list[PlannedRoute]:
    """SR-RTE-1..5: up to 3 distinct routes, labelled A, B, C by ascending duration.

    Missing routes are made up via the fastest route's midpoint offset left, then right.
    Via routes that duplicate another route or double back on themselves are dropped;
    while routes are missing, both sides are tried again at twice, then half, the offset.
    Errors on the real route call propagate.
    """
    candidates = _distinct([(route, False) for route in _real_routes(client, start, end)])
    main = candidates[0][0]
    if main.distance_m > 0:
        first = list(offset_waypoints(main.coords))[: TARGET_ROUTES - len(candidates)]
        retries = [list(offset_waypoints(main.coords, scale)) for scale in RETRY_OFFSET_SCALES]
        for waypoints in (first, *retries):
            if not waypoints or len(candidates) >= TARGET_ROUTES:
                break
            extra = _via_routes(client, start, end, waypoints)
            candidates = _distinct(candidates + [(route, True) for route in extra])
    return [
        PlannedRoute(label, route, synthetic)
        for label, (route, synthetic) in zip(LABELS, candidates[:TARGET_ROUTES], strict=False)
    ]
