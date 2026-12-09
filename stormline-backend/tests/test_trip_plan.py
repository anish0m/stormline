"""POST /api/trips/plan: validation (SR-IN-1..5), contract (SRS 3.3.2), errors and logs."""

import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from django.core.cache import cache
from django.urls import reverse
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle

from api import heatmap
from api import serializers as msg
from api.exceptions import _first_message, exception_handler
from providers.weather import HOURLY

FIXTURES = Path(__file__).parent / "fixtures"
CHICAGO = {"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298}
JOLIET = {"label": "Joliet, IL", "lat": 41.525, "lon": -88.0817}
MOUNTAIN = timezone(timedelta(hours=-7))

Weather = Callable[[float, float], dict[str, float | None]]


def calm(lat: float, lon: float) -> dict[str, float | None]:
    return {
        "wind_speed_10m": 8.0,
        "wind_gusts_10m": 15.0,
        "rain": 0.0,
        "showers": 0.0,
        "snowfall": 0.0,
    }


def gale(lat: float, lon: float) -> dict[str, float | None]:
    return calm(lat, lon) | {"wind_speed_10m": 47.0, "wind_gusts_10m": 60.0}


def ors_reply(status: int = 200, payload: Any = None) -> httpx.Response:
    if payload is None:
        payload = json.loads((FIXTURES / "ors_short_alternatives.json").read_text())
    return httpx.Response(status, json=payload)


class Providers:
    """Fake ORS and Open-Meteo behind the real adapters (no network)."""

    def __init__(self) -> None:
        self.ors: list[httpx.Response] = []
        self.weather: Weather = calm
        self.weather_status = 200
        self.hours_from = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
        self.ors_calls = 0
        self.weather_calls = 0

    def ors_handler(self, request: httpx.Request) -> httpx.Response:
        self.ors_calls += 1
        return self.ors.pop(0) if self.ors else ors_reply()

    def weather_handler(self, request: httpx.Request) -> httpx.Response:
        self.weather_calls += 1
        if self.weather_status != 200:
            return httpx.Response(self.weather_status, json={"error": True, "reason": "down"})
        lats = [float(v) for v in request.url.params["latitude"].split(",")]
        lons = [float(v) for v in request.url.params["longitude"].split(",")]
        times = [self.hours_from + timedelta(hours=h) for h in range(49)]
        locations = []
        for lat, lon in zip(lats, lons, strict=True):
            values = self.weather(lat, lon)
            hourly: dict[str, Any] = {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in times]}
            hourly |= {name: [values[name]] * len(times) for name in HOURLY}
            locations.append({"hourly": hourly})
        return httpx.Response(200, json=locations)


@pytest.fixture(autouse=True)
def memory_cache(settings):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    cache.clear()


@pytest.fixture
def providers(monkeypatch: pytest.MonkeyPatch) -> Providers:
    fake = Providers()
    monkeypatch.setattr(
        "api.views.routing.make_client",
        lambda: httpx.Client(
            base_url="https://ors.test", transport=httpx.MockTransport(fake.ors_handler)
        ),
    )
    monkeypatch.setattr(
        "api.views.weather.make_client",
        lambda: httpx.Client(
            base_url="https://wx.test", transport=httpx.MockTransport(fake.weather_handler)
        ),
    )
    return fake


def trip(**changes: Any) -> dict[str, Any]:
    departure = datetime.now(MOUNTAIN).replace(microsecond=0) + timedelta(hours=1)
    body = {
        "origin": CHICAGO,
        "destination": JOLIET,
        "departure_at": departure.isoformat(),
        "load_lb": 38_000,
        "interval_mi": 10,
    }
    return body | changes


def post(body: Any) -> Any:
    return APIClient().post(reverse("trip-plan"), body, format="json")


# --- SR-IN-1..5 validation -----------------------------------------------------------------


def in_hours(hours: float) -> str:
    return (datetime.now(UTC) + timedelta(hours=hours)).isoformat()


@pytest.mark.parametrize(
    ("changes", "field", "message"),
    [
        ({"origin": {"lat": 51.5, "lon": -0.12}}, "origin", msg.MSG_PLACES),  # London
        ({"origin": {"lat": 41.9}}, "origin", msg.MSG_PLACES),
        ({"origin": "Chicago"}, "origin", msg.MSG_PLACES),
        ({"origin": None}, "origin", msg.MSG_PLACES),
        ({"destination": {"lat": 41.88, "lon": -87.63}}, "destination", msg.MSG_PLACES),  # < 1 mi
        ({"departure_at": "2026-12-08T10:00:00"}, "departure_at", msg.MSG_DEPARTURE_FORMAT),
        ({"departure_at": "tomorrow"}, "departure_at", msg.MSG_DEPARTURE_FORMAT),
        ({"departure_at": in_hours(-0.2)}, "departure_at", msg.MSG_DEPARTURE),
        ({"departure_at": in_hours(48.1)}, "departure_at", msg.MSG_DEPARTURE),
        ({"load_lb": -1}, "load_lb", msg.MSG_LOAD),
        ({"load_lb": 80_001}, "load_lb", msg.MSG_LOAD),
        ({"load_lb": 1.5}, "load_lb", msg.MSG_LOAD),
        ({"load_lb": "heavy"}, "load_lb", msg.MSG_LOAD),
        ({"interval_mi": 30}, "interval_mi", msg.MSG_INTERVAL),
        ({"interval_mi": None}, "interval_mi", msg.MSG_INTERVAL),
    ],
)
def test_each_input_rule_is_enforced_on_the_server(providers, changes, field, message):
    response = post(trip(**changes))
    assert response.status_code == 400
    body = response.json()
    assert (body["code"], body["message"]) == ("validation_error", message)
    assert field in body["detail"]
    assert providers.ors_calls == providers.weather_calls == 0


def test_missing_fields_are_all_reported():
    body = post({}).json()
    assert body["code"] == "validation_error"
    assert set(body["detail"]) == {
        "origin",
        "destination",
        "departure_at",
        "load_lb",
        "interval_mi",
    }


def test_malformed_json_is_a_validation_error():
    response = APIClient().post(reverse("trip-plan"), "{oops", content_type="application/json")
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"


@pytest.mark.parametrize(
    "changes",
    [
        {"load_lb": 0},
        {"load_lb": 80_000},
        {"interval_mi": 50},
        {"departure_at": in_hours(-0.06)},  # 3.6 min ago
        {"departure_at": in_hours(47.9)},
        {"origin": CHICAGO | {"label": ""}},
    ],
)
def test_boundary_values_are_accepted(providers, changes):
    assert post(trip(**changes)).status_code == 200


# --- SRS 3.3.2 response contract --------------------------------------------------------------


def test_plan_response_contract(providers):
    body = post(trip()).json()
    assert set(body) == {"plan_id", "status", "recommended", "explanation", "routes", "heatmap"}
    assert body["plan_id"].startswith("pl_")
    assert body["heatmap"] == {"id": "hm_" + body["plan_id"][3:], "status": "pending"}
    assert body["status"] == "ok"
    assert [r["label"] for r in body["routes"]] == ["A", "B", "C"]
    assert sorted(r["rank"] for r in body["routes"]) == [1, 2, 3]
    assert body["recommended"] == "A"  # all calm: the fastest route wins
    assert body["explanation"].startswith("Route A: ")
    for route in body["routes"]:
        assert route["synthetic"] is False and route["eligible"] is True
        assert route["geometry"]["type"] == "LineString"
        assert len(route["cum_s"]) == len(route["geometry"]["coordinates"])
        assert route["cum_s"][0] == 0 and route["cum_s"] == sorted(route["cum_s"])
        assert route["cum_s"][-1] == pytest.approx(route["duration_s"], abs=1)
        assert route["summary"] == {
            "no_travel_mi": 0.0,
            "severe_mi": 0.0,
            "high_mi": 0.0,
            "avg_risk": 0.0,
            "unknown_mi": 0.0,
            "worst": "LOW",
        }
        assert datetime.fromisoformat(route["arrival_at"]).utcoffset() == timedelta(hours=-7)


def test_checkpoint_fields(providers):
    checkpoints = post(trip()).json()["routes"][0]["checkpoints"]
    first = checkpoints[0]
    assert set(first) == {
        "idx", "mile", "lat", "lon", "segment_mi", "eta", "forecast_hour",
        "wind_mph", "gust_mph", "rain_in_hr", "snow_in_hr", "risk", "reasons",
    }  # fmt: skip
    assert [c["idx"] for c in checkpoints] == list(range(len(checkpoints)))
    assert [c["mile"] for c in checkpoints[:3]] == [0.0, 10.0, 20.0]
    assert sum(c["segment_mi"] for c in checkpoints) == pytest.approx(
        checkpoints[-1]["mile"], abs=0.05
    )
    assert datetime.fromisoformat(first["eta"]).utcoffset() == timedelta(hours=-7)
    assert first["forecast_hour"].endswith(":00:00Z")
    assert (first["wind_mph"], first["gust_mph"], first["risk"]) == (8.0, 15.0, "LOW")
    assert first["reasons"] == ["wind 8 mph", "rain 0.00 in/hr", "snow 0.0 in/hr"]


def test_plan_is_cached_under_its_id(providers):
    body = post(trip()).json()
    assert cache.get(f"plan:{body['plan_id']}") == body


def test_load_rule_makes_every_route_no_travel(providers):
    providers.weather = gale  # 47 mph with 38,000 lb > 30,000 -> No Travel
    body = post(trip()).json()
    assert (body["status"], body["recommended"]) == ("no_safe_route", None)
    assert body["explanation"].startswith("No safe route at this departure time")
    checkpoint = body["routes"][0]["checkpoints"][0]
    assert checkpoint["risk"] == "NO_TRAVEL"
    assert checkpoint["reasons"] == ["wind 47 mph", "load 38,000 lb > 30,000"]
    assert all(r["eligible"] is False for r in body["routes"])


def test_light_load_in_the_same_gale_is_only_severe(providers):
    providers.weather = gale
    body = post(trip(load_lb=30_000)).json()
    assert body["status"] == "ok"
    assert body["routes"][0]["summary"]["worst"] == "SEVERE"


def test_missing_forecast_is_no_forecast_not_zero(providers):
    providers.weather = lambda lat, lon: calm(lat, lon) | {"rain": None}
    body = post(trip()).json()
    checkpoint = body["routes"][0]["checkpoints"][0]
    assert (checkpoint["risk"], checkpoint["reasons"], checkpoint["wind_mph"]) == (
        None,
        ["no_forecast"],
        None,
    )
    assert body["routes"][0]["summary"]["avg_risk"] is None
    assert body["routes"][0]["summary"]["unknown_mi"] > 0
    assert body["status"] == "no_safe_route"


def test_eta_past_the_horizon_is_no_forecast(providers):
    providers.hours_from -= timedelta(hours=48)  # forecast ends before departure
    checkpoint = post(trip()).json()["routes"][0]["checkpoints"][0]
    assert checkpoint["reasons"] == ["no_forecast"]


def test_second_plan_reuses_cached_routes_and_weather(providers):
    post(trip())
    post(trip(load_lb=10_000))
    assert (providers.ors_calls, providers.weather_calls) == (1, 1)


def test_structured_plan_log(providers, caplog):
    with caplog.at_level(logging.INFO, logger="api.planner"):
        body = post(trip()).json()
    record = next(r for r in caplog.records if r.name == "api.planner")
    log = json.loads(record.getMessage().removeprefix("plan "))
    assert log["plan_id"] == body["plan_id"]
    assert (log["routes"], log["routing_requests"], log["weather_requests"]) == (3, 1, 1)
    assert log["routes_cached"] is False
    assert {"routing_ms", "weather_ms", "total_ms", "checkpoints", "weather_points"} <= set(log)


# --- error mapping (SRS 3.3.2) -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("ors", "status", "code"),
    [
        (
            [ors_reply(404, {"error": {"code": 2009, "message": "Route could not be found"}})],
            422,
            "no_route",
        ),
        (
            [ors_reply(404, {"error": {"code": 2010, "message": "Could not find point"}})],
            422,
            "no_route",
        ),
        ([ors_reply(500, {"error": {"code": 2099, "message": "Unknown"}})], 502, "provider_error"),
        ([ors_reply(503, {}), ors_reply(503, {})], 502, "provider_error"),
        ([ors_reply(429, {"error": "Rate limit exceeded"})] * 2, 503, "provider_busy"),
    ],
)
def test_routing_errors(providers, ors, status, code):
    providers.ors = ors
    response = post(trip())
    assert response.status_code == status
    body = response.json()
    assert body["code"] == code
    assert set(body) == {"code", "message"}
    assert "ORS" not in body["message"]  # no provider internals


def test_weather_outage_is_a_provider_error(providers):
    providers.weather_status = 503
    response = post(trip())
    assert (response.status_code, response.json()["code"]) == (502, "provider_error")
    assert providers.weather_calls == 2  # one retry


def test_weather_rate_limit_is_busy(providers):
    providers.weather_status = 429
    body = post(trip()).json()
    assert (body["code"], body["message"]) == (
        "provider_busy",
        "Weather service busy, try again in a minute",
    )


def test_missing_routing_key_is_a_provider_error(settings):
    settings.ORS_API_KEY = ""
    response = post(trip())
    assert (response.status_code, response.json()["code"]) == (502, "provider_error")


def test_rate_limit_per_ip(providers, monkeypatch):
    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"plan": "2/min"})
    assert [post(trip()).status_code for _ in range(3)] == [200, 200, 429]
    assert post(trip()).json()["code"] == "rate_limited"


def test_other_api_errors_keep_the_shape():
    response = APIClient().get(reverse("trip-plan"))
    assert response.status_code == 405
    assert response.json() == {"code": "method_not_allowed", "message": 'Method "GET" not allowed.'}


def test_unexpected_errors_are_left_to_django():
    assert exception_handler(ValueError("boom"), {}) is None


def test_first_message_handles_empty_details():
    assert _first_message({}) == ""
    assert _first_message([]) == ""
    assert _first_message(ValidationError({"a": [{"b": ["deep"]}]}).detail) == "deep"


def test_plan_queues_its_heatmap_over_the_route_lines(providers, heatmap_jobs):
    request = trip(load_lb=25_000)
    body = post(request).json()
    [(job, (heatmap_id, lines, departure_at, load_lb))] = heatmap_jobs.jobs
    assert job is heatmap.run
    assert heatmap_id == body["heatmap"]["id"]
    assert lines == [route["geometry"]["coordinates"] for route in body["routes"]]
    assert departure_at == datetime.fromisoformat(request["departure_at"])
    assert load_lb == 25_000
    assert heatmap.get(heatmap_id) == {"status": "pending"}  # polling never sees a 404
