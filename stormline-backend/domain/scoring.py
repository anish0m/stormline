"""Route scoring and recommendation (SRS SR-SC-1..5, PRD FR-6).

Pure module: no Django or network imports. The caller classifies each checkpoint first
(domain.risk) and passes None for checkpoints with no forecast.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from domain.risk import RiskLevel

STATUS_OK = "ok"
STATUS_NO_SAFE_ROUTE = "no_safe_route"
NO_SAFE_ROUTE_TEXT = "No safe route at this departure time"

CheckpointRisk = tuple[float, RiskLevel | None]  # (segment miles, level or None = no forecast)
RankKey = tuple[float, float, float, float, str]


@dataclass(frozen=True, slots=True)
class RouteRisk:
    """Scorer input: one route with the classified risk of each checkpoint."""

    label: str
    duration_s: float
    checkpoints: tuple[CheckpointRisk, ...]


@dataclass(frozen=True, slots=True)
class RouteSummary:
    """SR-SC-1 totals for one route. avg_risk and worst are None when no forecast exists."""

    label: str
    duration_s: float
    no_travel_mi: float
    severe_mi: float
    high_mi: float
    avg_risk: float | None
    unknown_mi: float
    worst: RiskLevel | None

    @property
    def eligible(self) -> bool:
        """SR-SC-2: no No Travel miles and weather available."""
        return self.no_travel_mi == 0 and self.avg_risk is not None


@dataclass(frozen=True, slots=True)
class Recommendation:
    status: str
    recommended: str | None
    explanation: str
    ranking: tuple[str, ...]  # labels, best first (rank = position + 1)
    summaries: tuple[RouteSummary, ...]  # same order as the input routes


def summarize(route: RouteRisk) -> RouteSummary:
    """SR-SC-1: miles per level, mile-weighted average risk and unknown miles."""
    if not math.isfinite(route.duration_s) or route.duration_s < 0:
        raise ValueError("duration_s must be a non-negative number")
    miles = {level: 0.0 for level in RiskLevel}
    unknown_mi = 0.0
    scores: list[int] = []
    for segment_mi, level in route.checkpoints:
        if not math.isfinite(segment_mi) or segment_mi < 0:
            raise ValueError("segment miles must be non-negative numbers")
        if level is None:
            unknown_mi += segment_mi
        else:
            miles[level] += segment_mi
            scores.append(level)
    forecast_mi = sum(miles.values())
    avg_risk: float | None
    if not scores:
        avg_risk = None
    elif forecast_mi > 0:
        avg_risk = sum(level * mi for level, mi in miles.items()) / forecast_mi
    else:  # zero-length route: plain mean of the checkpoint scores
        avg_risk = sum(scores) / len(scores)
    return RouteSummary(
        label=route.label,
        duration_s=route.duration_s,
        no_travel_mi=miles[RiskLevel.NO_TRAVEL],
        severe_mi=miles[RiskLevel.SEVERE],
        high_mi=miles[RiskLevel.HIGH],
        avg_risk=avg_risk,
        unknown_mi=unknown_mi,
        worst=RiskLevel(max(scores)) if scores else None,
    )


def rank_key(summary: RouteSummary) -> RankKey:
    """SR-SC-3: (severe@0.1, high@0.1, avg_risk@0.01, duration_s, label), smallest first."""
    avg = math.inf if summary.avg_risk is None else round(summary.avg_risk, 2)
    return (
        round(summary.severe_mi, 1),
        round(summary.high_mi, 1),
        avg,
        summary.duration_s,
        summary.label,
    )


def _ineligible_key(summary: RouteSummary) -> tuple[bool, float, RankKey]:
    """SR-SC-4: fewest No Travel miles first; routes without weather go last."""
    return (summary.avg_risk is None, round(summary.no_travel_mi, 1), rank_key(summary))


def _hours_minutes(seconds: float) -> str:
    minutes = round(seconds / 60)
    return f"{minutes // 60} h {minutes % 60:02d} min"


def only_eligible(winner: RouteSummary, others: Sequence[RouteSummary]) -> str:
    """Why the one eligible route wins: name what rules the other routes out."""
    if not others:
        return f"Route {winner.label}: only route found"
    reasons = []
    if any(s.no_travel_mi > 0 for s in others):
        reasons.append("No Travel conditions")
    if any(s.avg_risk is None for s in others):
        reasons.append("missing weather")
    return f"Route {winner.label}: only route without {' or '.join(reasons)}"


def explain(winner: RouteSummary, runner_up: RouteSummary) -> str:
    """SR-SC-5: name the first key element that separates the two routes, with both values."""
    a, b = rank_key(winner), rank_key(runner_up)
    w, r = winner.label, runner_up.label
    if a[0] != b[0]:
        return f"Route {w}: {a[0]:.1f} Severe miles vs {b[0]:.1f} on Route {r}"
    if a[1] != b[1]:
        return f"Route {w}: {a[1]:.1f} High miles vs {b[1]:.1f} on Route {r} (Severe miles tied)"
    if a[2] != b[2]:
        return (
            f"Route {w}: average risk {a[2]:.2f} vs {b[2]:.2f} on Route {r} "
            "(Severe and High miles tied)"
        )
    if a[3] != b[3]:
        return (
            f"Route {w}: {_hours_minutes(a[3])} vs {_hours_minutes(b[3])} on Route {r} "
            "(risk tied, faster route wins)"
        )
    return f"Route {w}: ties Route {r} on every criterion (picked by label)"


def recommend(routes: Sequence[RouteRisk]) -> Recommendation:
    """FR-6: score every route, rank them and pick the recommendation (SR-SC-2..5)."""
    if not routes:
        raise ValueError("need at least one route")
    if len({route.label for route in routes}) != len(routes):
        raise ValueError("route labels must be unique")

    summaries = tuple(summarize(route) for route in routes)
    eligible = sorted((s for s in summaries if s.eligible), key=rank_key)
    ineligible = sorted((s for s in summaries if not s.eligible), key=_ineligible_key)
    ranking = tuple(s.label for s in (*eligible, *ineligible))

    if not eligible:
        top = ineligible[0]
        if top.avg_risk is None:
            explanation = f"{NO_SAFE_ROUTE_TEXT}: no weather data for any route"
        else:
            explanation = (
                f"{NO_SAFE_ROUTE_TEXT}: Route {top.label} has the fewest No Travel miles "
                f"({top.no_travel_mi:.1f})"
            )
        return Recommendation(STATUS_NO_SAFE_ROUTE, None, explanation, ranking, summaries)

    winner = eligible[0]
    if len(eligible) == 1:
        explanation = only_eligible(winner, ineligible)
    else:
        explanation = explain(winner, eligible[1])
    return Recommendation(STATUS_OK, winner.label, explanation, ranking, summaries)
