"""Trip planning service (SRS UC-1, FR-2..6, SR-OBS-1).

routes (cached) -> checkpoints with ETAs -> weather at each ETA -> risk -> ranking -> JSON.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx
from django.core.cache import cache

from api import heatmap
from domain.geometry import simplify
from domain.risk import Classification, classify
from domain.sampling import Checkpoint, LonLat, cumulative_miles, sample_route, vertex_seconds
from domain.scoring import RouteRisk, RouteSummary, recommend
from providers.routing import M_PER_MI, PlannedRoute, plan_routes
from providers.weather import (
    Forecast,
    GridPoint,
    HourlyWeather,
    fetch_forecasts,
    forecast_hour,
    lookup,
    snap,
)

logger = logging.getLogger(__name__)

NO_FORECAST = "no_forecast"
_COORD_DP = 5  # ~1 m


@dataclass(frozen=True, slots=True)
class Place:
    label: str
    lat: float
    lon: float

    @property
    def lonlat(self) -> LonLat:
        return (self.lon, self.lat)


@dataclass(frozen=True, slots=True)
class TripRequest:
    origin: Place
    destination: Place
    departure_at: datetime
    load_lb: int
    interval_mi: int


@dataclass(frozen=True, slots=True)
class Assessed:
    """One checkpoint with its forecast hour, weather and risk (None = no forecast)."""

    checkpoint: Checkpoint
    hour: datetime
    weather: HourlyWeather | None
    risk: Classification | None


@contextmanager
def counted(client: httpx.Client) -> Iterator[list[httpx.Request]]:
    """Record every request the client sends (retries included) for the plan log."""
    sent: list[httpx.Request] = []
    hooks = client.event_hooks
    hooks["request"] = [*hooks["request"], sent.append]
    client.event_hooks = hooks
    try:
        yield sent
    finally:
        hooks["request"] = [hook for hook in hooks["request"] if hook != sent.append]
        client.event_hooks = hooks


def routes_for(client: httpx.Client, start: LonLat, end: LonLat) -> tuple[list[PlannedRoute], bool]:
    """Routes do not depend on departure time, so they are cached for 30 min (SR-PERF-2)."""
    key = f"rt:{start[0]:.5f},{start[1]:.5f}:{end[0]:.5f},{end[1]:.5f}"
    routes: list[PlannedRoute] | None = cache.get(key)
    if routes is not None:
        return routes, True
    routes = plan_routes(client, start, end)
    cache.set(key, routes)
    return routes, False


def checkpoints_for(planned: PlannedRoute, trip: TripRequest) -> list[Checkpoint]:
    """SR-CP-1..4 with ETAs from the provider's per-step durations (SR-RTE-2)."""
    coords = planned.route.coords
    cum_s = vertex_seconds(cumulative_miles(coords), planned.route.steps)
    return sample_route(coords, cum_s, trip.departure_at, trip.interval_mi)


def assess(checkpoint: Checkpoint, forecasts: dict[GridPoint, Forecast], load_lb: int) -> Assessed:
    """SR-WX-2/4 + SR-CLS-1: weather at the ETA hour, classified with the load rules."""
    hour = forecast_hour(checkpoint.eta)
    weather = lookup(forecasts, checkpoint.lon, checkpoint.lat, checkpoint.eta)
    risk = (
        None
        if weather is None
        else classify(weather.wind_mph, weather.rain_in_hr, weather.snow_in_hr, load_lb)
    )
    return Assessed(checkpoint, hour, weather, risk)


def _round(value: float | None, digits: int) -> float | None:
    return None if value is None else round(value, digits)


def weather_json(weather: HourlyWeather | None) -> dict[str, float | None]:
    if weather is None:
        return dict.fromkeys(("wind_mph", "gust_mph", "rain_in_hr", "snow_in_hr"))
    return {
        "wind_mph": round(weather.wind_mph, 1),
        "gust_mph": _round(weather.gust_mph, 1),
        "rain_in_hr": round(weather.rain_in_hr, 3),
        "snow_in_hr": round(weather.snow_in_hr, 2),
    }


def checkpoint_json(item: Assessed) -> dict[str, Any]:
    cp, risk = item.checkpoint, item.risk
    return {
        "idx": cp.idx,
        "mile": round(cp.mile, 2),
        "lat": round(cp.lat, _COORD_DP),
        "lon": round(cp.lon, _COORD_DP),
        "segment_mi": round(cp.segment_mi, 2),
        "eta": cp.eta.isoformat(timespec="seconds"),
        "forecast_hour": item.hour.strftime("%Y-%m-%dT%H:%M:%SZ"),
        **weather_json(item.weather),
        "risk": risk.level.name if risk else None,
        "reasons": list(risk.reasons) if risk else [NO_FORECAST],
    }


def summary_json(summary: RouteSummary) -> dict[str, Any]:
    return {
        "no_travel_mi": round(summary.no_travel_mi, 1),
        "severe_mi": round(summary.severe_mi, 1),
        "high_mi": round(summary.high_mi, 1),
        "avg_risk": _round(summary.avg_risk, 2),
        "unknown_mi": round(summary.unknown_mi, 1),
        "worst": summary.worst.name if summary.worst is not None else None,
    }


def route_json(
    planned: PlannedRoute,
    assessed: list[Assessed],
    summary: RouteSummary,
    rank: int,
    trip: TripRequest,
) -> dict[str, Any]:
    route = planned.route
    cum_s = vertex_seconds(cumulative_miles(route.coords), route.steps)
    keep = simplify(route.coords)  # display line only; checkpoints used the full one
    arrival = trip.departure_at + timedelta(seconds=route.duration_s)
    return {
        "label": planned.label,
        "synthetic": planned.synthetic,
        "eligible": summary.eligible,
        "rank": rank,
        "geometry": {
            "type": "LineString",
            "coordinates": [
                [round(route.coords[i][0], _COORD_DP), round(route.coords[i][1], _COORD_DP)]
                for i in keep
            ],
        },
        "cum_s": [round(cum_s[i], 1) for i in keep],  # seconds at each geometry vertex
        "distance_mi": round(route.distance_m / M_PER_MI, 1),
        "duration_s": round(route.duration_s),
        "arrival_at": arrival.isoformat(timespec="seconds"),
        "summary": summary_json(summary),
        "checkpoints": [checkpoint_json(item) for item in assessed],
    }


def plan_trip(
    trip: TripRequest, *, routing_client: httpx.Client, weather_client: httpx.Client
) -> dict[str, Any]:
    """UC-1: plan one trip and return the SRS 3.3.2 response body (cached as plan:{id})."""
    started = time.perf_counter()
    plan_id = f"pl_{uuid4().hex[:12]}"
    with counted(routing_client) as routing_calls, counted(weather_client) as weather_calls:
        start, end = trip.origin.lonlat, trip.destination.lonlat
        routes, routes_cached = routes_for(routing_client, start, end)
        routed = time.perf_counter()
        checkpoints = [checkpoints_for(planned, trip) for planned in routes]
        points = [snap(cp.lon, cp.lat) for cps in checkpoints for cp in cps]
        forecasts = fetch_forecasts(weather_client, points)
        weathered = time.perf_counter()

    assessed = [[assess(cp, forecasts, trip.load_lb) for cp in cps] for cps in checkpoints]
    result = recommend(
        [
            RouteRisk(
                planned.label,
                planned.route.duration_s,
                tuple((a.checkpoint.segment_mi, a.risk.level if a.risk else None) for a in items),
            )
            for planned, items in zip(routes, assessed, strict=True)
        ]
    )
    body = {
        "plan_id": plan_id,
        "status": result.status,
        "recommended": result.recommended,
        "explanation": result.explanation,
        "routes": [
            route_json(planned, items, summary, result.ranking.index(planned.label) + 1, trip)
            for planned, items, summary in zip(routes, assessed, result.summaries, strict=True)
        ],
        "heatmap": {"id": heatmap.heatmap_id(plan_id), "status": heatmap.PENDING},
    }
    cache.set(f"plan:{plan_id}", body)
    logger.info(
        "plan %s",
        json.dumps(
            {
                "plan_id": plan_id,
                "status": result.status,
                "routes": len(routes),
                "routes_cached": routes_cached,
                "routing_ms": round((routed - started) * 1000),
                "routing_requests": len(routing_calls),
                "checkpoints": len(points),
                "weather_points": len(forecasts),
                "weather_ms": round((weathered - routed) * 1000),
                "weather_requests": len(weather_calls),
                "total_ms": round((time.perf_counter() - started) * 1000),
                "created_at": datetime.now(UTC).isoformat(timespec="seconds"),
            }
        ),
    )
    return body
