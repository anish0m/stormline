"""Checkpoint sampling along a route polyline (SRS SR-CP-1..4, PRD FR-3).

Pure module: no Django or network imports. Coordinates are (lon, lat) as in GeoJSON.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

EARTH_RADIUS_MI = 3958.7613
ALLOWED_INTERVALS_MI = (10, 25, 50)
_EXACT_MULTIPLE_TOL_MI = 1e-6

LonLat = tuple[float, float]
Step = tuple[int, int, float]  # (first vertex index, last vertex index, duration in seconds)


@dataclass(frozen=True, slots=True)
class Checkpoint:
    idx: int
    mile: float
    lon: float
    lat: float
    segment_mi: float
    eta: datetime


def haversine_mi(a: LonLat, b: LonLat) -> float:
    """Great-circle distance in miles between two (lon, lat) points."""
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_MI * math.asin(math.sqrt(h))


def cumulative_miles(coords: Sequence[LonLat]) -> list[float]:
    """Haversine distance from the first vertex to every vertex."""
    cum = [0.0]
    for a, b in zip(coords, coords[1:], strict=False):
        cum.append(cum[-1] + haversine_mi(a, b))
    return cum


def vertex_seconds(cum_mi: Sequence[float], steps: Sequence[Step]) -> list[float]:
    """Cumulative provider seconds at every vertex.

    Each provider step covers vertices first..last and has its own duration. Inside a
    step the time is spread by distance, so the speed changes from step to step
    (FR-3.3: no constant average speed for the whole trip).
    """
    if not steps or steps[0][0] != 0 or steps[-1][1] != len(cum_mi) - 1:
        raise ValueError("steps must cover the polyline from the first to the last vertex")
    seconds = [0.0] * len(cum_mi)
    elapsed = 0.0
    previous_last = 0
    for first, last, duration_s in steps:
        if first != previous_last or last < first:
            raise ValueError("steps must be contiguous and ordered")
        span_mi = cum_mi[last] - cum_mi[first]
        for v in range(first + 1, last + 1):
            share = (cum_mi[v] - cum_mi[first]) / span_mi if span_mi > 0 else 1.0
            seconds[v] = elapsed + duration_s * share
        elapsed += duration_s
        previous_last = last
    return seconds


def checkpoint_miles(length_mi: float, interval_mi: int) -> list[float]:
    """SR-CP-1: {0, d, 2d, ..., floor(L/d)*d} plus L, without repeating L on an exact multiple."""
    if interval_mi not in ALLOWED_INTERVALS_MI:
        raise ValueError(f"interval_mi must be one of {ALLOWED_INTERVALS_MI}")
    if length_mi < 0:
        raise ValueError("length_mi must not be negative")
    miles = [float(k * interval_mi) for k in range(math.floor(length_mi / interval_mi) + 1)]
    if length_mi - miles[-1] > _EXACT_MULTIPLE_TOL_MI:
        miles.append(length_mi)
    return miles


def segment_miles(miles: Sequence[float]) -> list[float]:
    """SR-CP-4: m_i = (x_(i+1) - x_(i-1)) / 2 with the ends clamped; the sum equals L."""
    last = len(miles) - 1
    return [(miles[min(i + 1, last)] - miles[max(i - 1, 0)]) / 2 for i in range(len(miles))]


def _interpolate(cum_mi: Sequence[float], mile: float) -> tuple[int, float]:
    """Index j and fraction t so that mile lies between vertex j and j + 1."""
    j = min(max(bisect_right(cum_mi, mile) - 1, 0), len(cum_mi) - 2)
    span = cum_mi[j + 1] - cum_mi[j]
    t = (mile - cum_mi[j]) / span if span > 0 else 0.0
    return j, min(max(t, 0.0), 1.0)


def sample_route(
    coords: Sequence[LonLat],
    cum_seconds: Sequence[float],
    departure_at: datetime,
    interval_mi: int,
) -> list[Checkpoint]:
    """Place checkpoints along a route (SR-CP-1..4).

    coords: the route polyline as (lon, lat) vertices.
    cum_seconds: the provider's cumulative seconds at each vertex (see vertex_seconds).
    """
    if len(coords) < 2 or len(cum_seconds) != len(coords):
        raise ValueError("need at least 2 vertices and one cumulative time per vertex")
    if departure_at.tzinfo is None:
        raise ValueError("departure_at must be timezone-aware")

    cum_mi = cumulative_miles(coords)
    miles = checkpoint_miles(cum_mi[-1], interval_mi)
    segments = segment_miles(miles)

    checkpoints = []
    for idx, (mile, segment_mi) in enumerate(zip(miles, segments, strict=True)):
        j, t = _interpolate(cum_mi, mile)
        (lon0, lat0), (lon1, lat1) = coords[j], coords[j + 1]
        seconds = cum_seconds[j] + t * (cum_seconds[j + 1] - cum_seconds[j])
        checkpoints.append(
            Checkpoint(
                idx=idx,
                mile=mile,
                lon=lon0 + t * (lon1 - lon0),
                lat=lat0 + t * (lat1 - lat0),
                segment_mi=segment_mi,
                eta=departure_at + timedelta(seconds=seconds),
            )
        )
    return checkpoints
