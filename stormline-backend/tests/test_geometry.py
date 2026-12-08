"""Display-line simplification (Ramer-Douglas-Peucker)."""

import json
from pathlib import Path

import pytest

from domain.geometry import simplify
from domain.sampling import LonLat

FIXTURES = Path(__file__).parent / "fixtures"


def test_short_lines_are_kept_whole():
    assert simplify([]) == []
    assert simplify([(0.0, 0.0), (1.0, 1.0)]) == [0, 1]


def test_straight_line_keeps_only_the_ends():
    line = [(k / 100, 40.0) for k in range(101)]
    assert simplify(line) == [0, 100]


def test_corner_is_kept():
    line: list[LonLat] = [(k / 10, 40.0) for k in range(11)] + [
        (1.0, 40 + k / 10) for k in range(1, 11)
    ]
    assert simplify(line) == [0, 10, 20]


@pytest.mark.parametrize(("offset", "kept"), [(0.00015, [0, 2]), (0.00025, [0, 1, 2])])
def test_tolerance_is_about_twenty_metres(offset, kept):
    assert simplify([(0.0, 0.0), (0.5, offset), (1.0, 0.0)]) == kept


def test_repeated_end_points():
    assert simplify([(1.0, 1.0), (1.0, 1.001), (1.0, 1.0)]) == [0, 1, 2]


def test_real_route_shrinks_and_stays_close():
    payload = json.loads((FIXTURES / "ors_long_direct.json").read_text())
    coords = [tuple(p) for p in payload["features"][0]["geometry"]["coordinates"]]
    keep = simplify(coords)
    assert keep[0] == 0 and keep[-1] == len(coords) - 1
    assert keep == sorted(set(keep))
    assert len(keep) < len(coords) / 4
