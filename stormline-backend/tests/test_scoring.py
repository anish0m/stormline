"""Route scorer tests: PRD 4.3 cases R1-R7 plus SR-SC-1..5 edge cases (NFR-3)."""

import math

import pytest

from domain.risk import RiskLevel
from domain.scoring import (
    STATUS_NO_SAFE_ROUTE,
    STATUS_OK,
    CheckpointRisk,
    RouteRisk,
    RouteSummary,
    explain,
    rank_key,
    recommend,
    summarize,
)

L, M, H, S, NT = (
    RiskLevel.LOW,
    RiskLevel.MODERATE,
    RiskLevel.HIGH,
    RiskLevel.SEVERE,
    RiskLevel.NO_TRAVEL,
)
HOUR = 3600.0


def route(label: str, duration_s: float, *checkpoints: CheckpointRisk) -> RouteRisk:
    return RouteRisk(label, duration_s, tuple(checkpoints))


def summary(label: str, severe: float = 0.0, high: float = 0.0, avg: float = 0.5) -> RouteSummary:
    return RouteSummary(label, HOUR, 0.0, severe, high, avg, 0.0, L)


# --- PRD 4.3 R1-R7 -----------------------------------------------------------------


def test_r1_fewer_severe_miles_beats_travel_time():
    a = route("A", 5 * HOUR, (10, S), (90, L))
    b = route("B", 7 * HOUR, (100, L))
    result = recommend([a, b])
    assert (result.status, result.recommended, result.ranking) == (STATUS_OK, "B", ("B", "A"))
    assert result.explanation == "Route B: 0.0 Severe miles vs 10.0 on Route A"


def test_r2_equal_severe_fewer_high_miles_wins():
    a = route("A", 6 * HOUR, (10, S), (5, H), (85, L))
    b = route("B", 5 * HOUR, (10, S), (20, H), (70, L))
    result = recommend([a, b])
    assert result.recommended == "A"
    assert result.explanation == "Route A: 5.0 High miles vs 20.0 on Route B (Severe miles tied)"


def test_r3_equal_severe_and_high_lower_average_risk_wins():
    a = route("A", 5 * HOUR, (10, H), (90, M))
    b = route("B", 6 * HOUR, (10, H), (90, L))
    result = recommend([a, b])
    assert result.recommended == "B"
    assert result.explanation == (
        "Route B: average risk 0.20 vs 1.10 on Route A (Severe and High miles tied)"
    )


def test_r4_all_risk_equal_fastest_route_wins():
    routes = [
        route("A", 6 * HOUR, (100, M)),
        route("B", 5 * HOUR + 600, (100, M)),
        route("C", 5 * HOUR, (100, M)),
    ]
    result = recommend(routes)
    assert (result.recommended, result.ranking) == ("C", ("C", "B", "A"))
    assert result.explanation == (
        "Route C: 5 h 00 min vs 5 h 10 min on Route B (risk tied, faster route wins)"
    )


def test_r5_no_travel_route_is_not_eligible():
    a = route("A", 4 * HOUR, (5, NT), (95, L))
    b = route("B", 6 * HOUR, (30, S), (70, L))
    result = recommend([a, b])
    assert (result.status, result.recommended, result.ranking) == (STATUS_OK, "B", ("B", "A"))
    assert result.explanation == "Route B: only route without No Travel conditions"
    assert [s.eligible for s in result.summaries] == [False, True]


def test_r6_every_route_has_no_travel_miles():
    routes = [
        route("A", 4 * HOUR, (20, NT), (80, L)),
        route("B", 6 * HOUR, (5, NT), (95, S)),
        route("C", 5 * HOUR, (5, NT), (95, L)),
    ]
    result = recommend(routes)
    assert (result.status, result.recommended) == (STATUS_NO_SAFE_ROUTE, None)
    assert result.ranking == ("C", "B", "A")  # fewest No Travel miles, then SR-SC-3
    assert result.explanation == (
        "No safe route at this departure time: Route C has the fewest No Travel miles (5.0)"
    )


def test_r7_no_forecast_miles_are_left_out_and_reported():
    a = route("A", 5 * HOUR, (25, H), (50, None), (25, L))
    s = summarize(a)
    assert s.unknown_mi == 50
    assert s.avg_risk == pytest.approx(1.0)  # (25*2 + 25*0) / 50, not / 100
    assert s.eligible
    result = recommend([a, route("B", 5 * HOUR, (100, H))])
    assert result.recommended == "A"


# --- SR-SC-1 summary -----------------------------------------------------------------


def test_summary_totals_and_weighted_average():
    s = summarize(route("A", HOUR, (12.5, NT), (25, S), (25, S), (20, H), (17.5, M), (0, L)))
    assert (s.no_travel_mi, s.severe_mi, s.high_mi, s.unknown_mi) == (12.5, 50, 20, 0)
    assert s.avg_risk == pytest.approx((12.5 * 4 + 50 * 3 + 20 * 2 + 17.5) / 100)
    assert s.worst == NT
    assert not s.eligible


def test_summary_without_any_forecast():
    s = summarize(route("A", HOUR, (50, None), (50, None)))
    assert (s.avg_risk, s.worst, s.unknown_mi, s.eligible) == (None, None, 100, False)


def test_zero_length_route_uses_plain_mean():
    s = summarize(route("A", 0, (0, H), (0, L)))
    assert s.avg_risk == 1.0
    assert s.worst == H


@pytest.mark.parametrize("bad", [-1.0, math.nan, math.inf])
def test_rejects_bad_segment_miles(bad):
    with pytest.raises(ValueError, match="segment miles"):
        summarize(route("A", HOUR, (bad, L)))


@pytest.mark.parametrize("bad", [-1.0, math.nan, math.inf])
def test_rejects_bad_duration(bad):
    with pytest.raises(ValueError, match="duration_s"):
        summarize(route("A", bad, (10, L)))


# --- SR-SC-3 ranking key ----------------------------------------------------------------


def test_rank_key_rounds_miles_to_tenths_and_risk_to_hundredths():
    a = summary("A", severe=10.04, high=3.01, avg=1.234)
    b = summary("B", severe=9.96, high=2.99, avg=1.226)
    assert rank_key(a)[:3] == rank_key(b)[:3] == (10.0, 3.0, 1.23)
    assert rank_key(a) < rank_key(b)  # full tie on every key but the label


def test_tiny_differences_below_precision_do_not_decide():
    a = route("A", 6 * HOUR, (10.01, S), (89.99, L))
    b = route("B", 5 * HOUR, (10.04, S), (89.96, L))
    assert recommend([a, b]).recommended == "B"  # severe ties at 10.0 -> faster wins


def test_full_tie_lower_label_wins():
    routes = [route("B", HOUR, (100, L)), route("A", HOUR, (100, L))]
    result = recommend(routes)
    assert (result.recommended, result.ranking) == ("A", ("A", "B"))
    assert result.explanation == "Route A: ties Route B on every criterion (picked by label)"


def test_summaries_keep_input_order():
    routes = [route("B", HOUR, (10, S)), route("A", HOUR, (10, L))]
    assert [s.label for s in recommend(routes).summaries] == ["B", "A"]


# --- SR-SC-2 / SR-SC-4 eligibility --------------------------------------------------------


def test_route_without_weather_is_not_eligible_and_ranked_last():
    routes = [
        route("A", HOUR, (100, None)),
        route("B", HOUR, (10, NT), (90, L)),
        route("C", HOUR, (100, S)),
    ]
    result = recommend(routes)
    assert (result.recommended, result.ranking) == ("C", ("C", "B", "A"))


def test_no_weather_anywhere_is_no_safe_route():
    result = recommend([route("A", HOUR, (100, None)), route("B", HOUR, (100, None))])
    assert (result.status, result.recommended) == (STATUS_NO_SAFE_ROUTE, None)
    assert result.ranking == ("A", "B")
    assert (
        result.explanation == "No safe route at this departure time: no weather data for any route"
    )


def test_single_route():
    result = recommend([route("A", HOUR, (100, M))])
    assert (result.status, result.recommended, result.ranking) == (STATUS_OK, "A", ("A",))
    assert result.explanation == "Route A: only route found"  # nothing else was ruled out


def test_only_route_with_weather():
    result = recommend([route("A", HOUR, (100, None)), route("B", 2 * HOUR, (100, S))])
    assert (result.recommended, result.ranking) == ("B", ("B", "A"))
    assert result.explanation == "Route B: only route without missing weather"


def test_only_route_names_every_reason_the_others_are_out():
    routes = [route("A", HOUR, (5, NT), (95, L)), route("B", HOUR, (100, None))]
    result = recommend([*routes, route("C", 3 * HOUR, (100, H))])
    assert result.recommended == "C"
    assert result.explanation == (
        "Route C: only route without No Travel conditions or missing weather"
    )


def test_rejects_empty_and_duplicate_labels():
    with pytest.raises(ValueError, match="at least one"):
        recommend([])
    with pytest.raises(ValueError, match="unique"):
        recommend([route("A", HOUR, (1, L)), route("A", HOUR, (1, L))])


# --- SR-SC-5 explanation ---------------------------------------------------------------


def test_explain_uses_rounded_values():
    winner = summary("B", severe=0.04)
    runner_up = summary("A", severe=41.96)
    assert explain(winner, runner_up) == "Route B: 0.0 Severe miles vs 42.0 on Route A"


def test_recommend_is_deterministic_and_order_independent():
    routes = [route("A", HOUR, (10, H), (90, L)), route("B", HOUR, (10, M), (90, L))]
    first, again, reversed_ = recommend(routes), recommend(routes), recommend(routes[::-1])
    assert first == again
    assert (first.recommended, first.ranking, first.explanation) == (
        reversed_.recommended,
        reversed_.ranking,
        reversed_.explanation,
    )
