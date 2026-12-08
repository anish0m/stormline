"""Risk classification for one checkpoint (SRS SR-CLS-1..5, PRD FR-5, Appendix A).

Pure module: no Django, no I/O, no clock.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from dataclasses import dataclass
from enum import IntEnum


class RiskLevel(IntEnum):
    """SR-CLS-2: ordered levels; the score of a level is its value."""

    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


# Appendix A, half-open: a value on a boundary goes to the higher tier (D-1).
WIND_BOUNDS_MPH = (25.0, 35.0, 45.0, 55.0)
RAIN_BOUNDS_IN_HR = (0.10, 0.25, 0.50)
RAIN_NO_TRAVEL_ABOVE_IN_HR = 1.00  # exactly 1.00 is still Severe
SNOW_BOUNDS_IN_HR = (0.5, 1.0, 2.0)
SNOW_NO_TRAVEL_ABOVE_IN_HR = 3.0  # exactly 3.0 is still Severe

# Load rules (wind only, they only ever raise a level). Wind >= 55 is No Travel for any load.
SEVERE_WIND_LOAD_LIMIT_LB = 30_000  # 45 <= wind < 55 and load above this -> No Travel
HIGH_WIND_LOAD_LIMIT_LB = 40_000  # 35 <= wind < 45 and load above this -> Severe


@dataclass(frozen=True, slots=True)
class Classification:
    level: RiskLevel
    reasons: tuple[str, ...]


def wind_level(wind_mph: float) -> RiskLevel:
    return RiskLevel(bisect_right(WIND_BOUNDS_MPH, wind_mph))


def rain_level(rain_in_hr: float) -> RiskLevel:
    if rain_in_hr > RAIN_NO_TRAVEL_ABOVE_IN_HR:
        return RiskLevel.NO_TRAVEL
    return RiskLevel(bisect_right(RAIN_BOUNDS_IN_HR, rain_in_hr))


def snow_level(snow_in_hr: float) -> RiskLevel:
    if snow_in_hr > SNOW_NO_TRAVEL_ABOVE_IN_HR:
        return RiskLevel.NO_TRAVEL
    return RiskLevel(bisect_right(SNOW_BOUNDS_IN_HR, snow_in_hr))


def load_adjusted_wind_level(wind_mph: float, load_lb: int) -> tuple[RiskLevel, str | None]:
    """The wind level after the load rules, and the load reason if a rule raised it."""
    level = wind_level(wind_mph)
    if level == RiskLevel.SEVERE and load_lb > SEVERE_WIND_LOAD_LIMIT_LB:
        return RiskLevel.NO_TRAVEL, f"load {load_lb:,} lb > {SEVERE_WIND_LOAD_LIMIT_LB:,}"
    if level == RiskLevel.HIGH and load_lb > HIGH_WIND_LOAD_LIMIT_LB:
        return RiskLevel.SEVERE, f"load {load_lb:,} lb > {HIGH_WIND_LOAD_LIMIT_LB:,}"
    return level, None


def classify(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lb: int) -> Classification:
    """Final level = max(rain, snow, load-adjusted wind); reasons = every factor at that level.

    Missing weather is handled by the caller (no_forecast); every value here must be a real,
    non-negative number.
    """
    for name, value in (
        ("wind_mph", wind_mph),
        ("rain_in_hr", rain_in_hr),
        ("snow_in_hr", snow_in_hr),
    ):
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"{name} must be a finite, non-negative number")
    if load_lb < 0:
        raise ValueError("load_lb must not be negative")

    wind, load_reason = load_adjusted_wind_level(wind_mph, load_lb)
    rain = rain_level(rain_in_hr)
    snow = snow_level(snow_in_hr)
    level = max(wind, rain, snow)

    reasons: list[str] = []
    if wind == level:
        reasons.append(f"wind {wind_mph:g} mph")
        if load_reason:
            reasons.append(load_reason)
    if rain == level:
        reasons.append(f"rain {rain_in_hr:.2f} in/hr")
    if snow == level:
        reasons.append(f"snow {snow_in_hr:.1f} in/hr")
    return Classification(level, tuple(reasons))
