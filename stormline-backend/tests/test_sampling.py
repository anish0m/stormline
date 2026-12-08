import json
import math
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest

from domain.sampling import (
    checkpoint_miles,
    cumulative_miles,
    haversine_mi,
    sample_route,
    segment_miles,
    vertex_seconds,
)

FIXTURES = Path(__file__).parent / "fixtures"
DEPART = datetime(2026, 12, 8, 6, 0, tzinfo=UTC)
MILES_PER_DEG_LAT = haversine_mi((0.0, 0.0), (0.0, 1.0))


def meridian(*miles: float) -> list[tuple[float, float]]:
    """Vertices due north along lon -100 at the given miles from lat 40."""
    return [(-100.0, 40.0 + m / MILES_PER_DEG_LAT) for m in miles]


# --- haversine / cumulative distance -------------------------------------------------


def test_haversine_one_degree_of_latitude() -> None:
    assert haversine_mi((-100.0, 40.0), (-100.0, 41.0)) == pytest.approx(69.09, abs=0.01)
    assert haversine_mi((-100.0, 40.0), (-100.0, 40.0)) == 0.0


def test_cumulative_miles_adds_up_legs() -> None:
    cum = cumulative_miles(meridian(0, 10, 25))
    assert cum == pytest.approx([0.0, 10.0, 25.0])


# --- SR-CP-1 checkpoint miles --------------------------------------------------------


@pytest.mark.parametrize(
    ("length", "interval", "expected"),
    [
        (60.0, 25, [0, 25, 50, 60]),
        (50.0, 25, [0, 25, 50]),  # exact multiple: L not repeated
        (50.0 + 1e-9, 25, [0, 25, 50]),  # float noise is not a new checkpoint
        (7.0, 10, [0, 7]),  # shorter than one interval
        (0.0, 50, [0]),  # zero-length route
        (100.0, 50, [0, 50, 100]),
        (35.0, 10, [0, 10, 20, 30, 35]),
    ],
)
def test_checkpoint_miles(length: float, interval: int, expected: list[float]) -> None:
    assert checkpoint_miles(length, interval) == pytest.approx(expected)


@pytest.mark.parametrize("interval", [0, 5, 20, 100, -25])
def test_checkpoint_miles_rejects_other_intervals(interval: int) -> None:
    with pytest.raises(ValueError, match="interval_mi"):
        checkpoint_miles(100.0, interval)


def test_checkpoint_miles_rejects_negative_length() -> None:
    with pytest.raises(ValueError, match="negative"):
        checkpoint_miles(-1.0, 25)


# --- SR-CP-4 segment miles -----------------------------------------------------------


def test_segment_miles_halfway_rule_with_clamped_ends() -> None:
    assert segment_miles([0, 25, 50, 60]) == pytest.approx([12.5, 25.0, 17.5, 5.0])


def test_segment_miles_single_checkpoint() -> None:
    assert segment_miles([0.0]) == [0.0]


@pytest.mark.parametrize("length", [0.0, 7.0, 50.0, 60.0, 999.99, 1004.1])
@pytest.mark.parametrize("interval", [10, 25, 50])
def test_segment_miles_sum_to_length(length: float, interval: int) -> None:
    assert sum(segment_miles(checkpoint_miles(length, interval))) == pytest.approx(length, abs=0.01)


# --- provider step durations -> per-vertex seconds ------------------------------------


def test_vertex_seconds_spreads_each_step_by_distance() -> None:
    cum = cumulative_miles(meridian(0, 10, 20, 30, 40))
    # step 1: 20 mi in 1200 s (60 mph); step 2: 20 mi in 2400 s (30 mph); arrival step
    seconds = vertex_seconds(cum, [(0, 2, 1200.0), (2, 4, 2400.0), (4, 4, 0.0)])
    assert seconds == pytest.approx([0, 600, 1200, 2400, 3600])


def test_vertex_seconds_zero_length_step_takes_its_time_at_the_end() -> None:
    cum = cumulative_miles(meridian(0, 10, 10, 20))  # vertices 1 and 2 are the same point
    seconds = vertex_seconds(cum, [(0, 1, 600.0), (1, 2, 30.0), (2, 3, 600.0)])
    assert seconds == pytest.approx([0, 600, 630, 1230])


@pytest.mark.parametrize(
    "steps",
    [
        [],  # no steps
        [(1, 2, 10.0)],  # does not start at vertex 0
        [(0, 1, 10.0)],  # does not reach the last vertex
        [(0, 1, 10.0), (2, 2, 0.0)],  # gap between steps
        [(0, 2, 10.0), (1, 2, 5.0)],  # overlapping steps
    ],
)
def test_vertex_seconds_rejects_bad_steps(steps: list[tuple[int, int, float]]) -> None:
    with pytest.raises(ValueError, match="steps"):
        vertex_seconds([0.0, 1.0, 2.0], steps)


def test_vertex_seconds_rejects_backwards_step() -> None:
    with pytest.raises(ValueError, match="steps"):
        vertex_seconds([0.0, 1.0, 2.0], [(0, 2, 10.0), (2, 1, 5.0), (1, 2, 5.0)])


# --- sample_route --------------------------------------------------------------------


def test_sample_route_positions_segments_and_etas() -> None:
    coords = meridian(0, 20, 40, 60)
    # 0-40 mi at 40 mph, 40-60 mi at 20 mph: speed changes, so no constant average speed
    seconds = [0.0, 1800.0, 3600.0, 7200.0]
    cps = sample_route(coords, seconds, DEPART, 25)

    assert [cp.idx for cp in cps] == [0, 1, 2, 3]
    assert [cp.mile for cp in cps] == pytest.approx([0, 25, 50, 60])
    assert [cp.segment_mi for cp in cps] == pytest.approx([12.5, 25, 17.5, 5])
    assert cps[0].lat == pytest.approx(40.0)
    assert cps[1].lat == pytest.approx(40.0 + 25 / MILES_PER_DEG_LAT)
    assert cps[-1].lat == pytest.approx(coords[-1][1])
    assert all(cp.lon == pytest.approx(-100.0) for cp in cps)
    assert [cp.eta - DEPART for cp in cps] == [
        timedelta(0),
        timedelta(seconds=2250),  # 25 mi at 40 mph
        timedelta(seconds=5400),  # 40 mi at 40 mph + 10 mi at 20 mph
        timedelta(seconds=7200),
    ]


def test_sample_route_exact_multiple_has_no_duplicate_end() -> None:
    cps = sample_route(meridian(0, 50), [0.0, 3600.0], DEPART, 25)
    assert [cp.mile for cp in cps] == pytest.approx([0, 25, 50])
    assert cps[-1].eta == DEPART + timedelta(hours=1)


def test_sample_route_repeated_last_vertex() -> None:
    cps = sample_route(meridian(0, 30, 30), [0.0, 1800.0, 1800.0], DEPART, 25)
    assert [cp.mile for cp in cps] == pytest.approx([0, 25, 30])
    assert cps[-1].eta == DEPART + timedelta(seconds=1800)
    assert cps[-1].lat == pytest.approx(40.0 + 30 / MILES_PER_DEG_LAT)


def test_sample_route_keeps_departure_timezone() -> None:
    mountain = datetime(2026, 12, 8, 6, 0, tzinfo=timezone(timedelta(hours=-7)))
    cps = sample_route(meridian(0, 10), [0.0, 600.0], mountain, 10)
    assert cps[-1].eta == datetime(2026, 12, 8, 6, 10, tzinfo=timezone(timedelta(hours=-7)))
    assert cps[-1].eta.utcoffset() == timedelta(hours=-7)


@pytest.mark.parametrize(
    ("coords", "seconds"),
    [
        (meridian(0), [0.0]),  # one vertex
        (meridian(0, 10), [0.0]),  # missing time for a vertex
    ],
)
def test_sample_route_rejects_bad_polyline(
    coords: list[tuple[float, float]], seconds: list[float]
) -> None:
    with pytest.raises(ValueError, match="vertices"):
        sample_route(coords, seconds, DEPART, 25)


def test_sample_route_rejects_naive_departure() -> None:
    with pytest.raises(ValueError, match="timezone"):
        sample_route(meridian(0, 10), [0.0, 600.0], datetime(2026, 12, 8, 6, 0), 25)


# --- real ORS fixtures (Chicago -> Denver, direct + synthetic via routes) ------------


@pytest.mark.parametrize(
    "name", ["ors_long_direct.json", "ors_long_via_left.json", "ors_long_via_right.json"]
)
@pytest.mark.parametrize("interval", [10, 25, 50])
def test_sample_route_on_recorded_ors_routes(name: str, interval: int) -> None:
    feature = json.loads((FIXTURES / name).read_text())["features"][0]
    coords = [(p[0], p[1]) for p in feature["geometry"]["coordinates"]]
    steps = [
        (s["way_points"][0], s["way_points"][1], s["duration"])
        for segment in feature["properties"]["segments"]
        for s in segment["steps"]
    ]
    summary = feature["properties"]["summary"]

    cum = cumulative_miles(coords)
    cps = sample_route(coords, vertex_seconds(cum, steps), DEPART, interval)
    length = cum[-1]

    assert length == pytest.approx(summary["distance"] / 1609.344, rel=1e-3)
    assert len(cps) == math.floor(length / interval) + 2  # none of these is an exact multiple
    assert sum(cp.segment_mi for cp in cps) == pytest.approx(length, abs=0.01)
    assert (cps[-1].eta - DEPART).total_seconds() == pytest.approx(summary["duration"], abs=1)
    assert all(a.eta <= b.eta for a, b in zip(cps, cps[1:], strict=False))
    assert (cps[0].lon, cps[0].lat) == pytest.approx(coords[0])
    assert (cps[-1].lon, cps[-1].lat) == pytest.approx(coords[-1])
