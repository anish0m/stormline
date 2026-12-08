"""Open-Meteo adapter tests on a recorded response and generated payloads (no network)."""

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from django.core.cache import cache

from providers.weather import (
    BATCH_SIZE,
    FORECAST_PATH,
    HOURLY,
    WeatherError,
    cache_key,
    fetch_batch,
    fetch_forecasts,
    forecast_hour,
    lookup,
    make_client,
    parse_location,
    snap,
)

FIXTURES = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 12, 8, 8, 20, tzinfo=UTC)
START = "2026-12-08T08:00"


@pytest.fixture(autouse=True)
def memory_cache(settings):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    cache.clear()


def location(hours: int = 3, **series: list[Any]) -> dict[str, Any]:
    """Open-Meteo location with calm weather unless a series is given."""
    times = [f"2026-12-08T{8 + h:02d}:00" for h in range(hours)]
    hourly: dict[str, Any] = {"time": times} | {name: [0.0] * hours for name in HOURLY}
    return {"hourly": hourly | series}


Reply = httpx.Response | Exception | Callable[[httpx.Request], httpx.Response]


def client_for(*replies: Reply) -> tuple[httpx.Client, list[httpx.Request]]:
    """Client answering with the given replies in order; a callable answers every request."""
    seen: list[httpx.Request] = []
    queue = list(replies)

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        reply = queue[0] if callable(queue[0]) else queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, httpx.Response):
            return reply
        return reply(request)

    client = httpx.Client(base_url="https://wx.test", transport=httpx.MockTransport(handler))
    return client, seen


def echo_locations(request: httpx.Request) -> httpx.Response:
    """One calm location per requested latitude."""
    count = len(request.url.params["latitude"].split(","))
    return httpx.Response(200, json=[location() for _ in range(count)])


# --- SR-WX-1 grid / SR-WX-2 forecast hour ------------------------------------------------


@pytest.mark.parametrize(
    ("lon", "lat", "expected"),
    [(-87.6298, 41.8781, (-87.6, 41.9)), (-104.96, 39.74, (-105.0, 39.7)), (0.04, -0.04, (0, 0))],
)
def test_snap_to_tenth_of_a_degree(lon, lat, expected):
    assert snap(lon, lat) == expected


@pytest.mark.parametrize(
    ("eta", "expected_hour"),
    [
        (datetime(2026, 12, 8, 10, 29, 59, tzinfo=UTC), 10),
        (datetime(2026, 12, 8, 10, 30, tzinfo=UTC), 11),  # half-hours round up
        (datetime(2026, 12, 8, 10, 0, tzinfo=UTC), 10),
        (datetime(2026, 12, 8, 4, 45, tzinfo=timezone(timedelta(hours=-7))), 12),  # to UTC
    ],
)
def test_forecast_hour_rounds_to_nearest_utc_hour(eta, expected_hour):
    assert forecast_hour(eta) == datetime(2026, 12, 8, expected_hour, tzinfo=UTC)


def test_forecast_hour_needs_timezone():
    with pytest.raises(ValueError, match="timezone-aware"):
        forecast_hour(datetime(2026, 12, 8, 10))


# --- SR-WX-3 parsing -----------------------------------------------------------------------


def test_parse_recorded_response():
    payload = json.loads((FIXTURES / "open_meteo_3_points.json").read_text())
    forecasts = [parse_location(item) for item in payload]
    assert [len(f) for f in forecasts] == [49, 49, 49]  # now .. now + 48 h
    first = sorted(forecasts[0])
    assert first[0] == datetime(2026, 12, 8, 8, tzinfo=UTC)
    assert first[-1] - first[0] == timedelta(hours=48)
    assert all(w.gust_mph is not None and w.gust_mph >= w.wind_mph for w in forecasts[0].values())


def test_rain_is_rain_plus_showers_and_snow_is_snowfall():
    forecast = parse_location(
        location(
            1,
            wind_speed_10m=[31.5],
            wind_gusts_10m=[44.0],
            rain=[0.1],
            showers=[0.05],
            snowfall=[0.7],
        )
    )
    weather = forecast[datetime(2026, 12, 8, 8, tzinfo=UTC)]
    assert (weather.wind_mph, weather.gust_mph, weather.snow_in_hr) == (31.5, 44.0, 0.7)
    assert weather.rain_in_hr == pytest.approx(0.15)


@pytest.mark.parametrize("name", ["wind_speed_10m", "rain", "showers", "snowfall"])
@pytest.mark.parametrize("missing", [None, "n/a", True])
def test_missing_value_drops_the_hour_never_zero(name, missing):
    forecast = parse_location(location(2, **{name: [missing, 0.0]}))
    assert sorted(forecast) == [datetime(2026, 12, 8, 9, tzinfo=UTC)]


def test_missing_gust_keeps_the_hour():
    forecast = parse_location(location(1, wind_gusts_10m=[None]))
    assert next(iter(forecast.values())).gust_mph is None


def test_short_series_leaves_later_hours_out():
    assert len(parse_location(location(3, snowfall=[0.0]))) == 1


BAD_TIME = location(1)
BAD_TIME["hourly"]["time"] = ["soon"]


@pytest.mark.parametrize("payload", [{}, {"hourly": {"time": [START]}}, BAD_TIME, None])
def test_malformed_location_is_an_error(payload):
    with pytest.raises(WeatherError, match="unexpected Open-Meteo response"):
        parse_location(payload)


# --- fetch_batch ---------------------------------------------------------------------------


def test_batch_request_parameters_and_order():
    client, seen = client_for(httpx.Response(200, json=[location(1), location(2)]))
    forecasts = fetch_batch(client, [(-87.6, 41.9), (-105.0, 39.7)])
    assert [len(f) for f in forecasts] == [1, 2]
    request = seen[0]
    assert (request.method, request.url.path) == ("GET", FORECAST_PATH)
    assert dict(request.url.params) == {
        "latitude": "41.9,39.7",
        "longitude": "-87.6,-105.0",
        "hourly": "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "forecast_hours": "49",
        "timezone": "GMT",
    }


def test_single_point_answer_is_one_object():
    client, _ = client_for(httpx.Response(200, json=location(1)))
    assert len(fetch_batch(client, [(-87.6, 41.9)])) == 1


def test_retries_once_on_503():
    client, seen = client_for(httpx.Response(503), httpx.Response(200, json=location(1)))
    assert len(fetch_batch(client, [(-87.6, 41.9)])) == 1
    assert len(seen) == 2


@pytest.mark.parametrize(
    ("reply", "message"),
    [
        (httpx.Response(400, json={"error": True, "reason": "Latitude out of range"}), "out of"),
        (httpx.Response(400, json=["odd"]), "400: None"),
        (httpx.Response(200, text="<html>"), "invalid JSON"),
        (httpx.Response(200, json=[location(1), location(1)]), "2 locations for 1"),
    ],
)
def test_batch_errors(reply, message):
    client, seen = client_for(reply)
    with pytest.raises(WeatherError, match=message):
        fetch_batch(client, [(-87.6, 41.9)])
    assert len(seen) == 1  # no retry on 4xx or bad payloads


def test_network_failure_after_retry():
    client, seen = client_for(httpx.ConnectError("down"), httpx.ConnectError("down"))
    with pytest.raises(WeatherError, match="request failed"):
        fetch_batch(client, [(-87.6, 41.9)])
    assert len(seen) == 2


def test_make_client_uses_settings(settings):
    settings.OPEN_METEO_BASE_URL = "https://wx.example/v1"
    with make_client() as client:
        assert str(client.base_url) == "https://wx.example/v1/"
        assert client.timeout.read == 15.0


# --- SR-WX-1 batching / SR-WX-5 cache --------------------------------------------------------


def grid(count: int) -> list[tuple[float, float]]:
    return [(round(-100 + k / 10, 1), 40.0) for k in range(count)]


def test_unique_points_in_concurrent_batches_of_100():
    client, seen = client_for(echo_locations)
    points = grid(250)
    forecasts = fetch_forecasts(client, points + points[:10], now=NOW)
    assert set(forecasts) == set(points)
    sizes = sorted(len(r.url.params["latitude"].split(",")) for r in seen)
    assert sizes == [50, BATCH_SIZE, BATCH_SIZE]


def test_second_plan_in_the_same_hour_comes_from_cache():
    client, seen = client_for(echo_locations)
    fetch_forecasts(client, grid(3), now=NOW)
    again = fetch_forecasts(client, grid(4), now=NOW + timedelta(minutes=30))
    assert len(again) == 4
    assert [r.url.params["latitude"] for r in seen] == ["40.0,40.0,40.0", "40.0"]
    assert cache.get(cache_key((-100.0, 40.0), datetime(2026, 12, 8, 8, tzinfo=UTC))) is not None


def test_new_model_hour_fetches_again():
    client, seen = client_for(echo_locations)
    fetch_forecasts(client, grid(2), now=NOW)
    fetch_forecasts(client, grid(2), now=NOW + timedelta(hours=1))
    assert len(seen) == 2


def test_cache_key_format():
    assert cache_key((-87.6, 41.9), NOW) == "wx:41.9:-87.6:20261208T08"


def test_no_points_no_request():
    client, seen = client_for(echo_locations)
    assert fetch_forecasts(client, []) == {}
    assert seen == []


# --- SR-WX-2/4 lookup ---------------------------------------------------------------------


def test_lookup_hit_and_no_forecast():
    client, _ = client_for(httpx.Response(200, json=location(3, wind_speed_10m=[5.0, 6.0, 7.0])))
    forecasts = fetch_forecasts(client, [snap(-87.63, 41.88)], now=NOW)
    hit = lookup(forecasts, -87.63, 41.88, datetime(2026, 12, 8, 9, 40, tzinfo=UTC))
    assert hit is not None and hit.wind_mph == 7.0  # 09:40 -> 10:00
    assert lookup(forecasts, -87.63, 41.88, datetime(2026, 12, 8, 11, 0, tzinfo=UTC)) is None
    assert lookup(forecasts, -90.0, 41.88, datetime(2026, 12, 8, 9, tzinfo=UTC)) is None
