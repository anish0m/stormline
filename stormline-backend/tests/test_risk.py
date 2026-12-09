"""Risk classifier tests: PRD 4.2 cases 1-15 plus every Appendix A boundary (NFR-3)."""

import math

import pytest

from domain.risk import (
    Classification,
    RiskLevel,
    classify,
    load_adjusted_wind_level,
    rain_level,
    snow_level,
    wind_level,
)

L, M, H, S, NT = (
    RiskLevel.LOW,
    RiskLevel.MODERATE,
    RiskLevel.HIGH,
    RiskLevel.SEVERE,
    RiskLevel.NO_TRAVEL,
)


# PRD Section 4.2, cases 1-15: (wind mph, rain in/hr, snow in/hr, load lb) -> level
@pytest.mark.parametrize(
    ("case", "wind", "rain", "snow", "load", "expected"),
    [
        (1, 24.9, 0, 0, 10_000, L),
        (2, 25, 0, 0, 10_000, M),
        (3, 35, 0, 0, 40_000, H),
        (4, 35, 0, 0, 40_001, S),
        (5, 44.9, 0, 0, 45_000, S),
        (6, 45, 0, 0, 30_000, S),
        (7, 45, 0, 0, 30_001, NT),
        (8, 55, 0, 0, 0, NT),
        (9, 10, 0.25, 0, 10_000, H),
        (10, 10, 1.00, 0, 10_000, S),
        (11, 10, 1.01, 0, 10_000, NT),
        (12, 10, 0, 3.0, 10_000, S),
        (13, 30, 0.30, 2.5, 50_000, S),
        (14, 40, 0.05, 0, 50_000, S),
        (15, 10, 0.60, 0, 50_000, S),
    ],
)
def test_prd_cases(case, wind, rain, snow, load, expected):
    assert classify(wind, rain, snow, load).level == expected, f"PRD case {case}"


def test_levels_are_ordered_scores():
    assert [level.value for level in RiskLevel] == [0, 1, 2, 3, 4]
    assert L < M < H < S < NT


@pytest.mark.parametrize(
    ("mph", "expected"),
    [
        (0, L),
        (24.99, L),
        (25, M),
        (34.99, M),
        (35, H),
        (44.99, H),
        (45, S),
        (54.99, S),
        (55, NT),
        (120, NT),
    ],
)
def test_wind_tiers(mph, expected):
    assert wind_level(mph) == expected


@pytest.mark.parametrize(
    ("in_hr", "expected"),
    [
        (0, L),
        (0.09, L),
        (0.10, M),
        (0.24, M),
        (0.25, H),
        (0.49, H),
        (0.50, S),
        (1.00, S),
        (1.001, NT),
    ],
)
def test_rain_tiers(in_hr, expected):
    assert rain_level(in_hr) == expected


@pytest.mark.parametrize(
    ("in_hr", "expected"),
    [
        (0, L),
        (0.49, L),
        (0.5, M),
        (0.99, M),
        (1.0, H),
        (1.99, H),
        (2.0, S),
        (3.0, S),
        (3.01, NT),
    ],
)
def test_snow_tiers(in_hr, expected):
    assert snow_level(in_hr) == expected


@pytest.mark.parametrize(
    ("mph", "load", "expected", "reason"),
    [
        (55, 0, NT, None),  # rule 1: any load
        (45, 30_000, S, None),
        (45, 30_001, NT, "load 30,001 lb > 30,000"),  # rule 2
        (54.9, 80_000, NT, "load 80,000 lb > 30,000"),
        (35, 40_000, H, None),
        (35, 40_001, S, "load 40,001 lb > 40,000"),  # rule 3
        (44.9, 45_000, S, "load 45,000 lb > 40,000"),
        (34.9, 80_000, M, None),  # below 35 mph no load rule applies
    ],
)
def test_load_rules(mph, load, expected, reason):
    assert load_adjusted_wind_level(mph, load) == (expected, reason)


def test_load_rules_never_touch_rain_or_snow():
    assert classify(0, 0.60, 0, 80_000).level == S
    assert classify(0, 0, 2.5, 80_000).level == S


def test_load_rules_only_raise():
    for wind in (0, 20, 30, 40, 50, 60):
        light = classify(wind, 0, 0, 0).level
        assert classify(wind, 0, 0, 80_000).level >= light


def test_reasons_for_load_rule():
    assert classify(47, 0, 0, 38_000) == Classification(
        NT, ("wind 47 mph", "load 38,000 lb > 30,000")
    )


def test_reasons_list_every_factor_at_the_final_level():
    result = classify(46, 0.75, 2.5, 10_000)
    assert result == Classification(S, ("wind 46 mph", "rain 0.75 in/hr", "snow 2.5 in/hr"))


def test_reasons_skip_factors_below_the_final_level():
    assert classify(30, 0.30, 2.5, 50_000).reasons == ("snow 2.5 in/hr",)
    assert classify(10, 1.01, 0, 0).reasons == ("rain 1.01 in/hr",)


def test_low_lists_all_three_conditions():
    assert classify(12, 0, 0.2, 10_000).reasons == (
        "wind 12 mph",
        "rain 0.00 in/hr",
        "snow 0.2 in/hr",
    )


def test_classify_is_deterministic():
    assert classify(40, 0.3, 1.2, 42_000) == classify(40, 0.3, 1.2, 42_000)


@pytest.mark.parametrize("field", ["wind", "rain", "snow"])
@pytest.mark.parametrize("bad", [-0.1, math.nan, math.inf])
def test_rejects_bad_weather_values(field, bad):
    values = {"wind": 10.0, "rain": 0.0, "snow": 0.0} | {field: bad}
    with pytest.raises(ValueError, match="non-negative"):
        classify(values["wind"], values["rain"], values["snow"], 10_000)


def test_rejects_negative_load():
    with pytest.raises(ValueError, match="load_lb"):
        classify(10, 0, 0, -1)
