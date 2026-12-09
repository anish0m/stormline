"""Corridor heatmap job (SRS SR-HM-3..5, UC-4, amendment A5).

The plan endpoint queues the job and answers at once; a worker thread builds the grid,
fetches 49 hours of weather per cell, encodes the layers and stores the result in the
cache as hm:{id} for 30 minutes. GET /api/heatmap/{id} reads that entry.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

from django.core.cache import cache
from django.db import close_old_connections

from domain.heatmap import HOURS, build_layers, make_grid
from domain.sampling import LonLat
from providers import weather
from providers.http import ProviderError

logger = logging.getLogger(__name__)

PENDING = "pending"
READY = "ready"
FAILED = "failed"
BUSY_STATUS = 429  # provider rate limit -> provider_busy

EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="heatmap")


def heatmap_id(plan_id: str) -> str:
    """pl_<hex> -> hm_<hex>: one heatmap per plan."""
    return "hm_" + plan_id.removeprefix("pl_")


def cache_key(heatmap_id: str) -> str:
    return f"hm:{heatmap_id}"


def build(
    routes: Sequence[Sequence[LonLat]], departure_at: datetime, load_lb: int
) -> dict[str, Any]:
    """SR-HM-1..4: the ready heatmap body for these routes, departure and load."""
    grid = make_grid(routes)
    with weather.make_client() as client:
        series = weather.fetch_series(client, grid.cells, departure_at)
    samples = [
        [None if w is None else (w.wind_mph, w.rain_in_hr, w.snow_in_hr) for w in hours]
        for hours in series
    ]
    layers = build_layers(samples, load_lb)
    return {
        "status": READY,
        "grid": {"spacing_deg": grid.spacing_deg, "cells": [[lat, lon] for lon, lat in grid.cells]},
        "hours": HOURS,
        "start": weather.forecast_hour(departure_at).isoformat().replace("+00:00", "Z"),
        "risk": layers.risk,
        "wind": layers.wind,
        "rain": layers.rain,
        "snow": layers.snow,
    }


def run(
    heatmap_id: str, routes: Sequence[Sequence[LonLat]], departure_at: datetime, load_lb: int
) -> None:
    """Worker body: store the ready heatmap, or a failed marker the endpoint maps to an error."""
    close_old_connections()  # the database cache runs on this thread's own connection
    started = time.perf_counter()
    try:
        body = build(routes, departure_at, load_lb)
        logger.info(
            "heatmap %s ready: %d cells at %s deg in %d ms",
            heatmap_id,
            len(body["grid"]["cells"]),
            body["grid"]["spacing_deg"],
            round((time.perf_counter() - started) * 1000),
        )
    except ProviderError as exc:
        logger.warning("heatmap %s failed: %s (status=%s)", heatmap_id, exc, exc.status)
        code = "provider_busy" if exc.status == BUSY_STATUS else "provider_error"
        body = {"status": FAILED, "code": code}
    except Exception:  # a job thread has no caller to report to: log it and mark it failed
        logger.exception("heatmap %s crashed", heatmap_id)
        body = {"status": FAILED, "code": "provider_error"}
    cache.set(cache_key(heatmap_id), body)
    close_old_connections()


def start(
    heatmap_id: str, routes: Sequence[Sequence[LonLat]], departure_at: datetime, load_lb: int
) -> None:
    """SR-HM-5: mark the heatmap pending (so polling never 404s) and queue the job."""
    cache.set(cache_key(heatmap_id), {"status": PENDING})
    EXECUTOR.submit(run, heatmap_id, routes, departure_at, load_lb)


def get(heatmap_id: str) -> dict[str, Any] | None:
    """The stored heatmap entry, or None if it is unknown or expired."""
    entry: dict[str, Any] | None = cache.get(cache_key(heatmap_id))
    return entry
