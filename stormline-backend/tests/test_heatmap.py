"""Corridor heatmap: grid, layers, weather window, job and GET /api/heatmap/{id} (no network)."""

import base64
import logging
import struct
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from django.core.cache import cache
from django.urls import reverse
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle

from api import heatmap
from domain.heatmap import (
    CORRIDOR_PAD_MI,
    HOURS,
    MAX_CELLS,
    RAW_MAX,
    RAW_MISSING,
    RISK_MISSING,
    SPACINGS_DEG,
    _axis,
    build_layers,
    corridor,
    make_grid,
)
from domain.risk import RiskLevel
from domain.sampling import haversine_mi
from providers.weather import HOURLY, fetch_series

DENVER, CHEYENNE = (-104.99, 39.74), (-104.82, 41.14)
CHICAGO, SAN_FRANCISCO, NEW_YORK = (-87.63, 41.88), (-122.42, 37.77), (-74.0, 40.71)
DEPARTURE = datetime(2026, 12, 8, 13, 40, tzinfo=UTC)  # forecast hour 14:00
CALM = (8.0, 0.0, 0.0)
HM_ID = "hm_0123456789ab"


def u8(text: str) -> list[int]:
    return list(base64.b64decode(text))


def u16(text: str) -> list[int]:
    data = base64.b64decode(text)
    return list(struct.unpack(f"<{len(data) // 2}H", data))


@pytest.fixture(autouse=True)
def memory_cache(settings):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    cache.clear()


# --- grid (SR-HM-1/2) ------------------------------------------------------------------------


def test_corridor_is_the_bounding_box_widened_by_50_miles():
    west, south, east, north = corridor([[DENVER, CHEYENNE]])
    assert haversine_mi((DENVER[0], south), DENVER) == pytest.approx(CORRIDOR_PAD_MI)
    assert haversine_mi((CHEYENNE[0], north), CHEYENNE) == pytest.approx(CORRIDOR_PAD_MI)
    # longitude is padded for the edge nearest the pole, where a degree is shortest
    # (a great circle is slightly shorter than the parallel, hence the tolerance)
    pad = pytest.approx(CORRIDOR_PAD_MI, rel=1e-4)
    assert haversine_mi((west, north), (DENVER[0], north)) == pad
    assert haversine_mi((CHEYENNE[0], north), (east, north)) == pad


def test_corridor_needs_points():
    with pytest.raises(ValueError, match="at least one"):
        corridor([[]])


@pytest.mark.parametrize(
    ("route", "spacing"),
    [([DENVER, CHEYENNE], 0.25), ([DENVER, CHICAGO], 1.0), ([SAN_FRANCISCO, NEW_YORK], 2.0)],
)
def test_grid_uses_the_finest_spacing_within_the_cap(route, spacing):
    grid = make_grid([route])
    assert grid.spacing_deg == spacing
    assert len(grid.cells) <= MAX_CELLS
    west, south, east, north = corridor([route])
    for finer in SPACINGS_DEG[: SPACINGS_DEG.index(spacing)]:
        assert len(_axis(west, east, finer)) * len(_axis(south, north, finer)) > MAX_CELLS


def test_grid_cells_cover_the_corridor_on_spacing_multiples():
    routes = [[DENVER, CHEYENNE], [DENVER, (-105.5, 40.5), CHEYENNE]]
    grid = make_grid(routes)
    west, south, east, north = corridor(routes)
    lons = sorted({lon for lon, _ in grid.cells})
    lats = sorted({lat for _, lat in grid.cells})
    assert len(grid.cells) == len(lons) * len(lats)
    assert lons[0] <= west and lons[-1] >= east and lats[0] <= south and lats[-1] >= north
    assert all((v / grid.spacing_deg).is_integer() for v in lons + lats)
    assert grid.cells[:2] == [(lons[0], lats[0]), (lons[1], lats[0])]  # south row, west to east


def test_grid_falls_back_to_the_coarsest_spacing():
    grid = make_grid([[(-170.0, -60.0), (170.0, 60.0)]])
    assert grid.spacing_deg == SPACINGS_DEG[-1]
    assert len(grid.cells) > MAX_CELLS


# --- layers (SR-HM-3/4) ----------------------------------------------------------------------


def test_layers_are_hour_major_with_fixed_point_values():
    first = [CALM] * HOURS
    second = [(47.0, 0.3, 1.25)] + [CALM] * (HOURS - 1)
    layers = build_layers([first, second], load_lb=20_000)
    risk = u8(layers.risk)
    assert len(risk) == 2 * HOURS
    assert risk[:4] == [RiskLevel.LOW, RiskLevel.SEVERE, RiskLevel.LOW, RiskLevel.LOW]
    assert u16(layers.wind)[:2] == [80, 470]
    assert u16(layers.rain)[:2] == [0, 300]
    assert u16(layers.snow)[:2] == [0, 125]


def test_layers_apply_the_load_rules():
    layers = build_layers([[(47.0, 0.0, 0.0)] * HOURS], load_lb=35_000)
    assert set(u8(layers.risk)) == {RiskLevel.NO_TRAVEL}


def test_layers_mark_missing_and_bad_values_and_clamp_large_ones():
    hours: list[Any] = [None, (-1.0, 0.0, 0.0), (float("nan"), 0.0, 0.0), (9999.0, 0.0, 0.0)]
    layers = build_layers([hours + [CALM] * (HOURS - 4)], load_lb=0)
    assert u8(layers.risk)[:4] == [RISK_MISSING, RISK_MISSING, RISK_MISSING, RiskLevel.NO_TRAVEL]
    assert u16(layers.wind)[:4] == [RAW_MISSING, RAW_MISSING, RAW_MISSING, RAW_MAX]
    assert u16(layers.rain)[:2] == [RAW_MISSING, 0]


def test_layers_need_every_hour():
    with pytest.raises(ValueError, match="49 hourly samples"):
        build_layers([[CALM] * (HOURS - 1)], load_lb=0)


# --- weather window --------------------------------------------------------------------------


class OpenMeteo:
    """Fake Open-Meteo: every location gets the same hourly values; some hours can be missing."""

    def __init__(self, values: tuple[float, float, float] = CALM, status: int = 200) -> None:
        self.values, self.status = values, status
        self.skip: set[int] = set()
        self.seen: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        if self.status != 200:
            return httpx.Response(self.status, json={"error": True, "reason": "down"})
        params = request.url.params
        start = datetime.fromisoformat(params["start_hour"])
        times = [start + timedelta(hours=h) for h in range(HOURS) if h not in self.skip]
        wind, rain, snow = self.values
        values = {
            "wind_speed_10m": wind,
            "wind_gusts_10m": wind,
            "rain": rain,
            "showers": 0.0,
            "snowfall": snow,
        }
        hourly: dict[str, Any] = {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in times]}
        hourly |= {name: [values[name]] * len(times) for name in HOURLY}
        count = len(params["latitude"].split(","))
        return httpx.Response(200, json=[{"hourly": hourly}] * count)

    def client(self) -> httpx.Client:
        return httpx.Client(base_url="https://wx.test", transport=httpx.MockTransport(self.handler))


def test_fetch_series_asks_for_49_hours_from_the_departure_hour():
    fake = OpenMeteo()
    fake.skip = {0, 48}
    with fake.client() as client:
        series = fetch_series(client, [(-104.75, 39.25), (-104.5, 39.25)], DEPARTURE)
    params = fake.seen[0].url.params
    assert (params["start_hour"], params["end_hour"]) == ("2026-12-08T14:00", "2026-12-10T14:00")
    assert "forecast_hours" not in params
    assert (params["latitude"], params["longitude"]) == ("39.25,39.25", "-104.75,-104.5")
    assert len(series) == 2 and len(series[0]) == HOURS
    assert series[0][0] is None and series[0][48] is None
    assert series[0][1] is not None and series[0][1].wind_mph == CALM[0]


# --- job and endpoint (SR-HM-5) --------------------------------------------------------------


@pytest.fixture
def open_meteo(monkeypatch: pytest.MonkeyPatch) -> OpenMeteo:
    fake = OpenMeteo()
    monkeypatch.setattr("api.heatmap.weather.make_client", fake.client)
    return fake


def get(heatmap_id: str = HM_ID) -> Any:
    return APIClient().get(reverse("heatmap", args=[heatmap_id]))


def test_heatmap_id_follows_the_plan_id():
    assert heatmap.heatmap_id("pl_0123456789ab") == HM_ID


def test_pending_then_ready(open_meteo, heatmap_jobs):
    heatmap.start(HM_ID, [[DENVER, CHEYENNE]], DEPARTURE, 20_000)
    response = get()
    assert (response.status_code, response.json()) == (202, {"status": "pending"})

    heatmap_jobs.run_all()
    response = get()
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"status", "grid", "hours", "start", "risk", "wind", "rain", "snow"}
    assert (body["status"], body["hours"], body["start"]) == ("ready", 49, "2026-12-08T14:00:00Z")
    cells = body["grid"]["cells"]
    assert body["grid"]["spacing_deg"] == 0.25
    lon, lat = make_grid([[DENVER, CHEYENNE]]).cells[0]
    assert cells[0] == [lat, lon]  # the API sends [lat, lon] (SRS 3.3.2)
    assert len(u8(body["risk"])) == len(cells) * HOURS
    assert {len(u16(body[name])) for name in ("wind", "rain", "snow")} == {len(cells) * HOURS}
    assert set(u8(body["risk"])) == {RiskLevel.LOW}


def test_ready_heatmap_logs_its_size(open_meteo, caplog):
    with caplog.at_level(logging.INFO, logger="api.heatmap"):
        heatmap.run(HM_ID, [[DENVER, CHEYENNE]], DEPARTURE, 0)
    assert "ready" in caplog.text and "cells at 0.25 deg" in caplog.text


@pytest.mark.parametrize(
    ("status", "expected", "code"), [(500, 502, "provider_error"), (429, 503, "provider_busy")]
)
def test_provider_failure_is_reported_on_poll(open_meteo, status, expected, code):
    open_meteo.status = status
    heatmap.run(HM_ID, [[DENVER, CHEYENNE]], DEPARTURE, 0)
    response = get()
    assert response.status_code == expected
    assert response.json()["code"] == code


def test_unexpected_job_error_is_logged_and_reported(monkeypatch, caplog):
    def boom(*args: Any) -> None:
        raise RuntimeError("bug")

    monkeypatch.setattr("api.heatmap.make_grid", boom)
    with caplog.at_level(logging.ERROR, logger="api.heatmap"):
        heatmap.run(HM_ID, [[DENVER, CHEYENNE]], DEPARTURE, 0)
    assert "crashed" in caplog.text
    assert get().json()["code"] == "provider_error"


@pytest.mark.parametrize("heatmap_id", [HM_ID, "hm_unknown"])
def test_unknown_or_expired_heatmap_is_not_found(heatmap_id):
    response = get(heatmap_id)
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_polling_is_throttled(monkeypatch):
    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"heatmap": "1/min"})
    assert get().status_code == 404
    assert get().json()["code"] == "rate_limited"
