"""Open-Meteo hourly forecast adapter (SRS SR-WX-1..5, PRD FR-4, amendment A4).

Checkpoints are snapped to a 0.1 degree grid; every unique grid point of a plan is
fetched once (batches of 100, run concurrently) and cached per point for 30 minutes.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

from providers.http import ProviderError, send_with_retry

logger = logging.getLogger(__name__)

FORECAST_PATH = "/forecast"
BATCH_SIZE = 100  # SR-WX-1
FORECAST_HOURS = 49  # now .. now + 48 h
TIMEOUT_S = 15.0
HOURLY = ("wind_speed_10m", "wind_gusts_10m", "rain", "showers", "snowfall")
_HOUR = timedelta(hours=1)

GridPoint = tuple[float, float]  # (lon, lat) snapped to 0.1 degree


@dataclass(frozen=True, slots=True)
class HourlyWeather:
    """SR-WX-3 values for one valid hour. Gust is information only (decision D-5)."""

    wind_mph: float
    gust_mph: float | None
    rain_in_hr: float  # rain + showers
    snow_in_hr: float  # snowfall depth


Forecast = dict[datetime, HourlyWeather]  # valid hour (UTC) -> values; gaps = no forecast


class WeatherError(ProviderError):
    """Open-Meteo failed or answered with something we cannot use."""


def snap(lon: float, lat: float) -> GridPoint:
    """SR-WX-1: nearest 0.1 degree grid point."""
    return (round(lon * 10) / 10, round(lat * 10) / 10)


def forecast_hour(eta: datetime) -> datetime:
    """SR-WX-2: ETA rounded to the nearest UTC hour, half-hours rounding up."""
    if eta.tzinfo is None:
        raise ValueError("eta must be timezone-aware")
    utc = eta.astimezone(UTC)
    hour = utc.replace(minute=0, second=0, microsecond=0)
    return hour + _HOUR if utc - hour >= _HOUR / 2 else hour


def _value(series: Sequence[Any], i: int) -> float | None:
    """Missing or non-numeric values are absent, never 0 (SR-WX-3)."""
    value = series[i] if i < len(series) else None
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return float(value)


def parse_location(location: Any) -> Forecast:
    """One Open-Meteo location -> {valid hour: values}; hours with missing values are left out."""
    try:
        hourly = location["hourly"]
        times = hourly["time"]
        series = {name: hourly[name] for name in HOURLY}
        forecast: Forecast = {}
        for i, stamp in enumerate(times):
            wind, gust, rain, showers, snow = (_value(series[name], i) for name in HOURLY)
            if wind is None or rain is None or showers is None or snow is None:
                continue
            hour = datetime.fromisoformat(stamp).replace(tzinfo=UTC)
            forecast[hour] = HourlyWeather(wind, gust, rain + showers, snow)
    except (KeyError, TypeError, ValueError) as exc:
        raise WeatherError(f"unexpected Open-Meteo response: {exc!r}") from exc
    return forecast


def make_client() -> httpx.Client:
    """httpx client for Open-Meteo (no key needed)."""
    return httpx.Client(base_url=settings.OPEN_METEO_BASE_URL, timeout=TIMEOUT_S)


def _window(start: datetime | None) -> dict[str, Any]:
    """The next 49 hours from now, or the 49 hours from start (a whole UTC hour)."""
    if start is None:
        return {"forecast_hours": FORECAST_HOURS}
    end = start + _HOUR * (FORECAST_HOURS - 1)
    return {"start_hour": f"{start:%Y-%m-%dT%H:%M}", "end_hour": f"{end:%Y-%m-%dT%H:%M}"}


def fetch_batch(
    client: httpx.Client, points: Sequence[GridPoint], *, start: datetime | None = None
) -> list[Forecast]:
    """GET one multi-location forecast; results come back in request order."""
    params = {
        "latitude": ",".join(str(round(lat, 2)) for _, lat in points),
        "longitude": ",".join(str(round(lon, 2)) for lon, _ in points),
        "hourly": ",".join(HOURLY),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "GMT",
        **_window(start),
    }
    response = send_with_retry(
        client, "GET", FORECAST_PATH, name="Open-Meteo", error=WeatherError, params=params
    )
    try:
        payload = response.json()
    except ValueError as exc:
        raise WeatherError("Open-Meteo returned invalid JSON", status=response.status_code) from exc
    if response.status_code != 200:
        reason = payload.get("reason") if isinstance(payload, dict) else None
        raise WeatherError(
            f"Open-Meteo {response.status_code}: {reason}", status=response.status_code
        )
    locations = payload if isinstance(payload, list) else [payload]  # 1 point -> one object
    if len(locations) != len(points):
        raise WeatherError(f"Open-Meteo returned {len(locations)} locations for {len(points)}")
    return [parse_location(location) for location in locations]


def cache_key(point: GridPoint, run_hour: datetime) -> str:
    """SR-WX-5: wx:{lat}:{lon}:{run_hour}."""
    lon, lat = point
    return f"wx:{lat:.1f}:{lon:.1f}:{run_hour:%Y%m%dT%H}"


def fetch_forecasts(
    client: httpx.Client, points: Iterable[GridPoint], *, now: datetime | None = None
) -> dict[GridPoint, Forecast]:
    """SR-WX-1/5: forecasts for every unique grid point, from cache or Open-Meteo."""
    run_hour = (now or datetime.now(UTC)).astimezone(UTC).replace(minute=0, second=0, microsecond=0)
    unique = sorted(set(points))
    keys = {point: cache_key(point, run_hour) for point in unique}
    cached = cache.get_many(list(keys.values()))
    result = {point: cached[key] for point, key in keys.items() if key in cached}
    missing = [point for point in unique if point not in result]
    if missing:
        batches = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
        with ThreadPoolExecutor(max_workers=len(batches)) as pool:
            fetched = list(pool.map(lambda batch: fetch_batch(client, batch), batches))
        fresh = dict(zip(missing, (f for forecasts in fetched for f in forecasts), strict=True))
        cache.set_many({keys[point]: forecast for point, forecast in fresh.items()})
        result.update(fresh)
        logger.info(
            "weather: %d cached, %d fetched in %d batches", len(cached), len(fresh), len(batches)
        )
    return result


def lookup(
    forecasts: dict[GridPoint, Forecast], lon: float, lat: float, eta: datetime
) -> HourlyWeather | None:
    """SR-WX-2/4: values at the checkpoint's forecast hour, or None = no_forecast."""
    return forecasts.get(snap(lon, lat), {}).get(forecast_hour(eta))


def fetch_series(
    client: httpx.Client, points: Sequence[GridPoint], start: datetime
) -> list[list[HourlyWeather | None]]:
    """SR-HM-3: 49 hourly values from start's forecast hour for each heatmap cell, in order.

    The heatmap grid is capped so that all cells fit in one request (amendment A4).
    """
    first = forecast_hour(start)
    hours = [first + _HOUR * h for h in range(FORECAST_HOURS)]
    forecasts = fetch_batch(client, points, start=first)
    return [[forecast.get(hour) for hour in hours] for forecast in forecasts]
