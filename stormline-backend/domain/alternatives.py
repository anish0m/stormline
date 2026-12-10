"""Synthetic alternatives and duplicate detection (SRS SR-RTE-3..5).

Pure module: no Django or network imports. Coordinates are (lon, lat) as in GeoJSON.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Sequence

from domain.sampling import EARTH_RADIUS_MI, LonLat, cumulative_miles, haversine_mi

MIN_OFFSET_MI = 15.0  # SR-RTE-3: offset = max(15 mi, 8% of the route length)
OFFSET_SHARE = 0.08
SAMPLE_STEP_MI = 1.0  # SR-RTE-4: compare routes on points every 1 mi
NEAR_MI = 0.5
DUPLICATE_SHARE = 0.9
SPUR_GAP_MI = 3.0  # a route passing the same spot again this much later has doubled back
SPUR_SHARE = 0.05  # more than 5% of the route driven twice = an out-and-back detour
_MI_PER_DEG = EARTH_RADIUS_MI * math.pi / 180

Cell = tuple[int, int]


def point_at(coords: Sequence[LonLat], cum_mi: Sequence[float], mile: float) -> LonLat:
    """Point at a given mile along the polyline (linear between vertices)."""
    j = min(max(bisect_right(cum_mi, mile) - 1, 0), len(cum_mi) - 2)
    span = cum_mi[j + 1] - cum_mi[j]
    t = min(max((mile - cum_mi[j]) / span, 0.0), 1.0) if span > 0 else 0.0
    (lon0, lat0), (lon1, lat1) = coords[j], coords[j + 1]
    return (lon0 + t * (lon1 - lon0), lat0 + t * (lat1 - lat0))


def resample(coords: Sequence[LonLat], step_mi: float = SAMPLE_STEP_MI) -> list[LonLat]:
    """Points every step_mi along the polyline, plus the last vertex."""
    if len(coords) < 2:
        raise ValueError("need at least 2 vertices")
    cum_mi = cumulative_miles(coords)
    count = math.floor(cum_mi[-1] / step_mi)
    points = [point_at(coords, cum_mi, k * step_mi) for k in range(count + 1)]
    if cum_mi[-1] - count * step_mi > 1e-9:
        points.append(coords[-1])
    return points


def bearing(a: LonLat, b: LonLat) -> float:
    """Initial great-circle bearing from a to b, in radians clockwise from north."""
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    y = math.sin(lon2 - lon1) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(lon2 - lon1)
    return math.atan2(y, x)


def destination(start: LonLat, heading: float, distance_mi: float) -> LonLat:
    """Point distance_mi from start along the great circle with the given bearing."""
    lon1, lat1 = map(math.radians, start)
    d = distance_mi / EARTH_RADIUS_MI
    lat2 = math.asin(
        math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(heading)
    )
    lon2 = lon1 + math.atan2(
        math.sin(heading) * math.sin(d) * math.cos(lat1),
        math.cos(d) - math.sin(lat1) * math.sin(lat2),
    )
    return (math.degrees(lon2), math.degrees(lat2))


def offset_waypoints(coords: Sequence[LonLat], scale: float = 1.0) -> tuple[LonLat, LonLat]:
    """SR-RTE-3: the route midpoint moved left and right, perpendicular to the route.

    The route direction at the midpoint is taken between the points at 40% and 60% of
    the length, so small bends in the road do not swing the offset. scale widens the
    offset for a second try.
    """
    if len(coords) < 2:
        raise ValueError("need at least 2 vertices")
    cum_mi = cumulative_miles(coords)
    length_mi = cum_mi[-1]
    if length_mi <= 0:
        raise ValueError("route has zero length")
    mid = point_at(coords, cum_mi, length_mi / 2)
    heading = bearing(
        point_at(coords, cum_mi, 0.4 * length_mi), point_at(coords, cum_mi, 0.6 * length_mi)
    )
    offset_mi = scale * max(MIN_OFFSET_MI, OFFSET_SHARE * length_mi)
    left = destination(mid, heading - math.pi / 2, offset_mi)
    right = destination(mid, heading + math.pi / 2, offset_mi)
    return left, right


def _cell(point: LonLat) -> Cell:
    """Grid cell about NEAR_MI wide (local equirectangular miles)."""
    lon, lat = point
    x = lon * _MI_PER_DEG * math.cos(math.radians(lat))
    y = lat * _MI_PER_DEG
    return (math.floor(x / NEAR_MI), math.floor(y / NEAR_MI))


def _near_count(points: Sequence[LonLat], others: Sequence[LonLat]) -> int:
    """How many of points lie within NEAR_MI of some point in others."""
    grid: dict[Cell, list[LonLat]] = defaultdict(list)
    for other in others:
        grid[_cell(other)].append(other)
    count = 0
    for point in points:
        cx, cy = _cell(point)
        candidates = (
            q for dx in (-1, 0, 1) for dy in (-1, 0, 1) for q in grid.get((cx + dx, cy + dy), ())
        )
        if any(haversine_mi(point, q) <= NEAR_MI for q in candidates):
            count += 1
    return count


def is_duplicate(a: Sequence[LonLat], b: Sequence[LonLat]) -> bool:
    """SR-RTE-4 on resampled points: more than 90% of all points lie within 0.5 mi."""
    near = _near_count(a, b) + _near_count(b, a)
    return near / (len(a) + len(b)) > DUPLICATE_SHARE


def backtrack_share(coords: Sequence[LonLat]) -> float:
    """Share of the route (on 1 mi points) that it drives over again later.

    A point counts when the route comes back within NEAR_MI of it at least SPUR_GAP_MI
    further along, so neighbouring points and gentle bends do not count.
    """
    points = resample(coords)
    gap = math.ceil(SPUR_GAP_MI / SAMPLE_STEP_MI)
    grid: dict[Cell, list[int]] = defaultdict(list)
    for i, point in enumerate(points):
        grid[_cell(point)].append(i)
    revisited = 0
    for i, point in enumerate(points):
        cx, cy = _cell(point)
        later = (
            j for dx in (-1, 0, 1) for dy in (-1, 0, 1) for j in grid.get((cx + dx, cy + dy), ())
        )
        if any(j >= i + gap and haversine_mi(point, points[j]) <= NEAR_MI for j in later):
            revisited += 1
    return revisited / len(points)


def is_spur(coords: Sequence[LonLat]) -> bool:
    """An out-and-back detour: the route drives more than SPUR_SHARE of itself twice."""
    return backtrack_share(coords) > SPUR_SHARE


def distinct_by_duration(
    lines: Sequence[Sequence[LonLat]], durations: Sequence[float]
) -> list[int]:
    """SR-RTE-4/5: indices of the routes to keep, fastest first.

    Routes are visited by ascending duration (ties keep input order); a route that
    duplicates an already kept (so faster or equal) route is dropped.
    """
    if len(lines) != len(durations):
        raise ValueError("need one duration per route")
    samples = [resample(line) for line in lines]
    kept: list[int] = []
    for i in sorted(range(len(lines)), key=lambda k: durations[k]):
        if not any(is_duplicate(samples[i], samples[k]) for k in kept):
            kept.append(i)
    return kept
