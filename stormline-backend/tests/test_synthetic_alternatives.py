"""Synthetic alternatives geometry and duplicate detection (SRS SR-RTE-3..5)."""

import json
import logging
import math
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import httpx
import pytest

from domain.alternatives import (
    MIN_OFFSET_MI,
    backtrack_share,
    bearing,
    destination,
    distinct_by_duration,
    is_duplicate,
    is_spur,
    offset_waypoints,
    point_at,
    resample,
)
from domain.sampling import LonLat, cumulative_miles, haversine_mi
from providers.routing import (
    ENDPOINT_SNAP_M,
    RETRY_OFFSET_SCALES,
    PlannedRoute,
    RoutingError,
    parse_routes,
    plan_routes,
)

FIXTURES = Path(__file__).parent / "fixtures"
CHICAGO, JOLIET, DENVER = (-87.6298, 41.8781), (-88.0817, 41.525), (-104.9903, 39.7392)
LAT = 40.0
MI_PER_LON_DEG = haversine_mi((0.0, LAT), (1.0, LAT))  # about 53 mi at 40 N
MI_PER_LAT_DEG = haversine_mi((0.0, LAT), (0.0, LAT + 1))


def line(miles: float, north_mi: float = 0.0, start_mi: float = 0.0) -> list[LonLat]:
    """Straight west-to-east polyline at about 40 N, shifted north by north_mi."""
    lat = LAT + north_mi / MI_PER_LAT_DEG
    lons = [-100 + (start_mi + miles * k / 10) / MI_PER_LON_DEG for k in range(11)]
    return [(lon, lat) for lon in lons]


def load(name: str) -> Any:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def fixture_line(name: str) -> list[LonLat]:
    return [tuple(p) for p in load(name)["features"][0]["geometry"]["coordinates"]]


# --- point_at / resample ----------------------------------------------------------------


def test_point_at_interpolates_and_clamps():
    coords = [(0.0, 0.0), (1.0, 0.0), (2.0, 0.0)]
    cum = cumulative_miles(coords)
    assert point_at(coords, cum, cum[1] / 2) == pytest.approx((0.5, 0.0))
    assert point_at(coords, cum, -5) == coords[0]
    assert point_at(coords, cum, cum[-1] + 5) == pytest.approx(coords[-1])


def test_point_at_skips_repeated_vertices():
    coords = [(0.0, 0.0), (0.0, 0.0), (1.0, 0.0)]
    assert point_at(coords, cumulative_miles(coords), 0.0) == (0.0, 0.0)


def test_resample_every_mile_plus_last_vertex():
    points = resample(line(10.5))
    assert len(points) == 12  # miles 0..10 and the end at 10.5
    assert points[-1] == line(10.5)[-1]
    gaps = [haversine_mi(a, b) for a, b in zip(points, points[1:-1], strict=False)]
    assert gaps == pytest.approx([1.0] * 10, abs=1e-6)


def test_resample_does_not_repeat_the_end_on_an_exact_mile():
    coords = [(0.0, 0.0), (destination((0.0, 0.0), math.pi / 2, 3.0)[0], 0.0)]
    assert len(resample(coords)) == 4


def test_resample_needs_two_vertices():
    with pytest.raises(ValueError, match="2 vertices"):
        resample([(0.0, 0.0)])


# --- bearing / destination --------------------------------------------------------------


def test_bearing_compass_directions():
    assert bearing((0, 0), (0, 1)) == pytest.approx(0.0)
    assert bearing((0, 0), (1, 0)) == pytest.approx(math.pi / 2)
    assert bearing((0, 0), (-1, 0)) == pytest.approx(-math.pi / 2)


@pytest.mark.parametrize("heading", [0.0, 1.0, math.pi / 2, -2.5])
def test_destination_is_distance_away_on_the_bearing(heading):
    start = (-96.0, 41.0)
    end = destination(start, heading, 80.0)
    assert haversine_mi(start, end) == pytest.approx(80.0, rel=1e-9)
    assert bearing(start, end) == pytest.approx(heading, abs=1e-9)


# --- SR-RTE-3 offset waypoints ----------------------------------------------------------


def test_offset_is_eight_percent_of_long_routes():
    coords = line(400)
    length_mi = cumulative_miles(coords)[-1]
    mid = point_at(coords, cumulative_miles(coords), length_mi / 2)
    left, right = offset_waypoints(coords)
    assert haversine_mi(mid, left) == pytest.approx(0.08 * length_mi, rel=1e-9)
    assert haversine_mi(mid, right) == pytest.approx(0.08 * length_mi, rel=1e-9)
    assert left[1] > LAT > right[1]  # heading east: left is north


def test_offset_is_at_least_fifteen_miles():
    coords = line(50)
    left, _ = offset_waypoints(coords)
    mid = point_at(coords, cumulative_miles(coords), 25)
    assert haversine_mi(mid, left) == pytest.approx(MIN_OFFSET_MI, rel=1e-6)


def test_offset_scale_widens_or_narrows_the_offset():
    coords = line(400)
    mid = point_at(coords, cumulative_miles(coords), cumulative_miles(coords)[-1] / 2)
    base = haversine_mi(mid, offset_waypoints(coords)[0])
    for scale in (2.0, 0.5):
        left, right = offset_waypoints(coords, scale)
        assert haversine_mi(mid, left) == pytest.approx(scale * base, rel=1e-9)
        assert haversine_mi(mid, right) == pytest.approx(scale * base, rel=1e-9)


def test_offset_on_real_route_chicago_to_denver():
    coords = fixture_line("ors_long_direct")
    left, right = offset_waypoints(coords)
    mid = point_at(coords, cumulative_miles(coords), cumulative_miles(coords)[-1] / 2)
    assert left[1] < mid[1] < right[1]  # heading west: left is south
    assert haversine_mi(mid, left) == pytest.approx(0.08 * cumulative_miles(coords)[-1])


@pytest.mark.parametrize(
    ("coords", "message"),
    [([(0.0, 0.0)], "2 vertices"), ([(1.0, 1.0), (1.0, 1.0)], "zero length")],
)
def test_offset_rejects_degenerate_routes(coords, message):
    with pytest.raises(ValueError, match=message):
        offset_waypoints(coords)


# --- SR-RTE-4 duplicates ----------------------------------------------------------------


def test_same_route_is_duplicate():
    points = resample(line(100))
    assert is_duplicate(points, points)


def test_parallel_route_within_half_a_mile_is_duplicate():
    assert is_duplicate(resample(line(100)), resample(line(100, north_mi=0.4)))


def test_parallel_route_beyond_half_a_mile_is_distinct():
    assert not is_duplicate(resample(line(100)), resample(line(100, north_mi=0.6)))


@pytest.mark.parametrize(("shared_mi", "expected"), [(95, True), (85, False)])
def test_ninety_percent_threshold(shared_mi, expected):
    a = resample(line(100))
    b = resample(line(shared_mi)) + resample(line(100 - shared_mi, 5.0, start_mi=shared_mi))
    assert is_duplicate(a, b) is expected


def test_real_via_routes_are_not_duplicates_of_the_direct_route():
    direct, left, right = (
        resample(fixture_line(name))
        for name in ("ors_long_direct", "ors_long_via_left", "ors_long_via_right")
    )
    assert not is_duplicate(direct, left)
    assert not is_duplicate(direct, right)
    assert not is_duplicate(left, right)


# --- SR-RTE-4/5 keep the faster route, order by duration ---------------------------------


# --- out-and-back detours ---------------------------------------------------------------


def spur(miles: float, at_mi: float, spur_mi: float) -> list[LonLat]:
    """line(miles) with a detour spur_mi north and straight back at mile at_mi."""
    base = line(miles)
    lon = -100 + at_mi / MI_PER_LON_DEG
    tip = (lon, LAT + spur_mi / MI_PER_LAT_DEG)
    head = [p for p in base if p[0] < lon]
    return [*head, (lon, LAT), tip, (lon, LAT), *(p for p in base if p[0] > lon)]


def test_straight_route_never_doubles_back():
    assert backtrack_share(line(100)) == 0.0
    assert not is_spur(line(100))


def test_out_and_back_detour_is_a_spur():
    coords = spur(100, 50, 10)  # 120 mi driven, 10 mi of it twice
    assert backtrack_share(coords) == pytest.approx(8 / 121, abs=0.02)
    assert is_spur(coords)


def test_short_detour_is_not_a_spur():
    assert not is_spur(spur(100, 50, 3))  # 3 mi out and back: under 5% of the route


def test_points_closer_than_three_miles_along_do_not_count():
    hairpin = spur(100, 50, 1.0)  # out and back within 2 mi: under the 3 mi gap
    assert backtrack_share(hairpin) == 0.0


def test_real_via_routes_are_not_spurs():
    for name in ("ors_long_direct", "ors_long_via_left", "ors_long_via_right"):
        assert not is_spur(fixture_line(name))


def test_distinct_drops_the_slower_duplicate_and_orders_by_duration():
    a, near_a, far = line(100), line(100, north_mi=0.3), line(100, north_mi=5)
    assert distinct_by_duration([near_a, far, a], [3600, 3000, 3500]) == [1, 2]


def test_distinct_keeps_input_order_on_equal_durations():
    assert distinct_by_duration([line(100), line(100, north_mi=0.3)], [60, 60]) == [0]


def test_distinct_on_ors_short_alternatives_keeps_all_three():
    payload = load("ors_short_alternatives")
    lines = [[tuple(p) for p in f["geometry"]["coordinates"]] for f in payload["features"]]
    durations = [f["properties"]["summary"]["duration"] for f in payload["features"]]
    assert distinct_by_duration(lines, durations) == [0, 1, 2]


def test_distinct_needs_one_duration_per_route():
    with pytest.raises(ValueError, match="one duration"):
        distinct_by_duration([line(10)], [])


# --- plan_routes: SR-RTE-1..5 end to end on recorded ORS responses -----------------------

Reply = tuple[int, Any]  # (HTTP status, JSON body), built fresh for every request
ERROR_2004 = (400, load("ors_error_2004"))


def ors(
    *,
    alternatives: Reply | None = None,
    direct: Reply | None = None,
    left: Reply | None = None,
    right: Reply | None = None,
    retries: Mapping[float, tuple[Reply | None, Reply | None]] | None = None,
) -> tuple[httpx.Client, list[dict[str, Any]]]:
    """Fake ORS that answers by request kind (via calls run in parallel, so not by order).

    retries maps an offset scale to its (left, right) replies.
    """
    bodies: list[dict[str, Any]] = []

    def via_reply(via: list[float]) -> Reply | None:
        main = parse_routes((direct or alternatives or (0, None))[1])[0]
        sides = {1.0: (left, right), **(retries or {})}
        for scale, replies in sides.items():
            for point, reply in zip(offset_waypoints(main.coords, scale), replies, strict=True):
                if via == list(point):
                    return reply
        return None

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        bodies.append(body)
        if "alternative_routes" in body:
            reply = alternatives
        elif len(body["coordinates"]) == 2:
            reply = direct
        else:
            reply = via_reply(body["coordinates"][1])
        assert reply is not None, f"unexpected ORS call: {body}"
        return httpx.Response(reply[0], json=reply[1])

    client = httpx.Client(base_url="https://ors.test", transport=httpx.MockTransport(handler))
    return client, bodies


NO_ROAD: Reply = (404, {"error": {"code": 2010, "message": "Could not find routable point"}})
NO_RETRY_ROUTES = {scale: (NO_ROAD, NO_ROAD) for scale in RETRY_OFFSET_SCALES}


def with_spur(name: str, spur_mi: float) -> Reply:
    """A recorded route with an out-and-back detour north from its middle vertex."""
    payload = load(name)
    feature = payload["features"][0]
    coords = feature["geometry"]["coordinates"]
    mid = len(coords) // 2
    lon, lat = coords[mid]
    detour = [[lon, lat + spur_mi / MI_PER_LAT_DEG], [lon, lat]]
    feature["geometry"]["coordinates"] = [*coords[: mid + 1], *detour, *coords[mid + 1 :]]
    feature["properties"]["segments"] = [
        {"steps": [{"way_points": [0, len(coords) + 1], "duration": 1.0}]}
    ]
    feature["properties"]["summary"]["duration"] += 1000.0
    return (200, payload)


def ok(name: str) -> Reply:
    return (200, load(name))


def summary(planned: list[PlannedRoute]) -> list[tuple[str, bool, float]]:
    return [(p.label, p.synthetic, p.route.duration_s) for p in planned]


def test_short_trip_uses_three_real_alternatives():
    client, bodies = ors(alternatives=ok("ors_short_alternatives"))
    planned = plan_routes(client, CHICAGO, JOLIET)
    assert summary(planned) == [("A", False, 3496.0), ("B", False, 3700.0), ("C", False, 3881.5)]
    assert len(bodies) == 1


def test_long_trip_skips_alternatives_and_adds_two_synthetic_routes():
    client, bodies = ors(
        direct=ok("ors_long_direct"),
        left=ok("ors_long_via_left"),
        right=ok("ors_long_via_right"),
    )
    planned = plan_routes(client, CHICAGO, DENVER)
    assert summary(planned) == [
        ("A", False, 68845.0),
        ("B", True, 86917.9),  # via right
        ("C", True, 86954.9),  # via left
    ]
    assert not any("alternative_routes" in body for body in bodies)
    vias = sorted(tuple(body["coordinates"][1]) for body in bodies[1:])
    assert vias == sorted(offset_waypoints(planned[0].route.coords))
    assert all(body["radiuses"] == [ENDPOINT_SNAP_M, -1, ENDPOINT_SNAP_M] for body in bodies[1:])


def test_error_2004_falls_back_to_the_direct_route():
    client, bodies = ors(
        alternatives=ERROR_2004,
        direct=ok("ors_long_direct"),
        left=ok("ors_long_via_left"),
        right=ok("ors_long_via_right"),
    )
    assert [p.label for p in plan_routes(client, CHICAGO, JOLIET)] == ["A", "B", "C"]
    assert len(bodies) == 4


def test_only_the_missing_routes_are_made_up():
    two = load("ors_short_alternatives")
    two["features"] = two["features"][:2]
    client, bodies = ors(alternatives=(200, two), left=ok("ors_long_via_left"))
    planned = plan_routes(client, CHICAGO, JOLIET)
    assert [p.synthetic for p in planned] == [False, False, True]
    assert len(bodies) == 2  # one via call, to the left waypoint


def test_synthetic_duplicate_of_the_main_route_is_dropped():
    client, bodies = ors(
        direct=ok("ors_long_direct"),
        left=ok("ors_long_direct"),
        right=ok("ors_long_via_right"),
        retries=NO_RETRY_ROUTES,
    )
    assert summary(plan_routes(client, CHICAGO, DENVER)) == [
        ("A", False, 68845.0),
        ("B", True, 86917.9),
    ]
    assert len(bodies) == 7  # direct, 2 vias, then 2 wider and 2 closer retries


def test_failed_via_call_costs_only_that_route(caplog):
    client, _ = ors(
        direct=ok("ors_long_direct"),
        left=NO_ROAD,
        right=ok("ors_long_via_right"),
        retries=NO_RETRY_ROUTES,
    )
    with caplog.at_level(logging.WARNING, logger="providers.routing"):
        planned = plan_routes(client, CHICAGO, DENVER)
    assert [(p.label, p.synthetic) for p in planned] == [("A", False), ("B", True)]
    assert "synthetic route via" in caplog.text


def test_out_and_back_via_route_is_dropped_and_retried_wider(caplog):
    client, bodies = ors(
        direct=ok("ors_long_direct"),
        left=with_spur("ors_long_via_left", 120),
        right=ok("ors_long_via_right"),
        retries={2.0: (ok("ors_long_via_left"), NO_ROAD)},
    )
    with caplog.at_level(logging.INFO, logger="providers.routing"):
        planned = plan_routes(client, CHICAGO, DENVER)
    assert summary(planned) == [("A", False, 68845.0), ("B", True, 86917.9), ("C", True, 86954.9)]
    assert "doubles back on itself" in caplog.text
    assert len(bodies) == 5  # no closer retry once all three routes are found


def test_closer_retry_runs_when_the_wider_one_finds_nothing():
    client, bodies = ors(
        direct=ok("ors_long_direct"),
        left=ok("ors_long_direct"),
        right=ok("ors_long_direct"),
        retries={2.0: (NO_ROAD, NO_ROAD), 0.5: (ok("ors_long_via_left"), ok("ors_long_via_right"))},
    )
    assert [(p.label, p.synthetic) for p in plan_routes(client, CHICAGO, DENVER)] == [
        ("A", False),
        ("B", True),
        ("C", True),
    ]
    assert len(bodies) == 7


def test_no_retry_when_the_first_vias_fill_the_routes():
    client, bodies = ors(
        direct=ok("ors_long_direct"),
        left=ok("ors_long_via_left"),
        right=ok("ors_long_via_right"),
    )
    plan_routes(client, CHICAGO, DENVER)
    assert len(bodies) == 3


def test_zero_length_route_gets_no_synthetic_alternatives():
    point = list(CHICAGO)
    step = {"way_points": [0, 1], "duration": 0}
    feature = {
        "geometry": {"coordinates": [point, point]},
        "properties": {"summary": {}, "segments": [{"steps": [step]}]},  # ORS omits zeros
    }
    client, bodies = ors(alternatives=(200, {"features": [feature]}))
    assert summary(plan_routes(client, CHICAGO, CHICAGO)) == [("A", False, 0.0)]
    assert len(bodies) == 1


def test_real_route_errors_propagate():
    client, _ = ors(direct=(400, {"error": {"code": 2010, "message": "no point"}}))
    with pytest.raises(RoutingError, match="2010|no point"):
        plan_routes(client, CHICAGO, DENVER)
