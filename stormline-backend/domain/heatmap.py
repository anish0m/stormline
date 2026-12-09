"""Corridor heatmap grid and compact layers (SRS SR-HM-1..4, amendment A4).

Pure module. The corridor is the bounding box of every route widened by 50 mi; it is
covered by a regular lat/lon grid whose spacing keeps the cell count within one
Open-Meteo request. Each layer is a flat array of cells x hours, row-major by hour
(index = hour * cell_count + cell), so the client can recolour one hour without decoding.
"""

from __future__ import annotations

import base64
import math
import struct
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from domain.risk import classify
from domain.sampling import EARTH_RADIUS_MI, LonLat

CORRIDOR_PAD_MI = 50.0  # SR-HM-1
SPACINGS_DEG = (0.25, 0.5, 1.0, 2.0, 3.0)  # SR-HM-2, plus coarser fallbacks for the A4 cap
MAX_CELLS = 300  # A4: one Open-Meteo request
HOURS = 49  # forecast hours 0..48 after departure (SR-HM-3)

RISK_MISSING = 255  # Uint8 value for "no forecast"
RAW_MISSING = 65535  # Uint16 value for "no forecast"
RAW_MAX = 65534
WIND_SCALE = 10  # mph x 10
RAIN_SCALE = 1000  # in/hr x 1000
SNOW_SCALE = 100  # in/hr x 100

_MI_PER_DEG = EARTH_RADIUS_MI * math.pi / 180
_MAX_LAT = 89.0

Weather = tuple[float, float, float]  # (wind_mph, rain_in_hr, snow_in_hr)


@dataclass(frozen=True, slots=True)
class Grid:
    spacing_deg: float
    cells: list[LonLat]  # south to north, west to east within a row


@dataclass(frozen=True, slots=True)
class Layers:
    """Base64 strings of the little-endian arrays described in SR-HM-4."""

    risk: str
    wind: str
    rain: str
    snow: str


def corridor(routes: Iterable[Sequence[LonLat]]) -> tuple[float, float, float, float]:
    """SR-HM-1: (west, south, east, north) of all routes, widened by 50 mi on each side."""
    points = [point for route in routes for point in route]
    if not points:
        raise ValueError("at least one route point is needed")
    lat_pad = CORRIDOR_PAD_MI / _MI_PER_DEG
    south = max(-_MAX_LAT, min(lat for _, lat in points) - lat_pad)
    north = min(_MAX_LAT, max(lat for _, lat in points) + lat_pad)
    # Pad longitude at the edge nearest a pole, where a degree is shortest.
    lon_pad = lat_pad / math.cos(math.radians(max(abs(south), abs(north))))
    west = min(lon for lon, _ in points) - lon_pad
    east = max(lon for lon, _ in points) + lon_pad
    return west, south, east, north


def _axis(low: float, high: float, spacing: float) -> list[float]:
    """Multiples of spacing covering [low, high], rounded outwards."""
    first, last = math.floor(low / spacing), math.ceil(high / spacing)
    return [round(k * spacing, 4) for k in range(first, last + 1)]


def make_grid(routes: Iterable[Sequence[LonLat]]) -> Grid:
    """SR-HM-2: the finest spacing that keeps the grid within MAX_CELLS (coarsest as last resort)."""
    west, south, east, north = corridor(routes)
    for spacing in SPACINGS_DEG:
        lats, lons = _axis(south, north, spacing), _axis(west, east, spacing)
        if len(lats) * len(lons) <= MAX_CELLS:
            break
    return Grid(spacing, [(lon, lat) for lat in lats for lon in lons])


def _risk(weather: Weather | None, load_lb: int) -> int:
    if weather is None:
        return RISK_MISSING
    try:
        return int(classify(*weather, load_lb).level)
    except ValueError:  # negative or non-finite value from the provider: treat as missing
        return RISK_MISSING


def _fixed(value: float | None, scale: int) -> int:
    if value is None or not math.isfinite(value) or value < 0:
        return RAW_MISSING
    return min(RAW_MAX, round(value * scale))


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def build_layers(samples: Sequence[Sequence[Weather | None]], load_lb: int) -> Layers:
    """SR-HM-3/4: risk (Uint8) and raw values (Uint16 fixed point) for samples[cell][hour]."""
    if any(len(hours) != HOURS for hours in samples):
        raise ValueError(f"every cell needs {HOURS} hourly samples")
    by_hour = [samples[cell][hour] for hour in range(HOURS) for cell in range(len(samples))]

    def uint16(index: int, scale: int) -> str:
        values = [_fixed(None if w is None else w[index], scale) for w in by_hour]
        return _b64(struct.pack(f"<{len(values)}H", *values))

    return Layers(
        risk=_b64(bytes(_risk(w, load_lb) for w in by_hour)),
        wind=uint16(0, WIND_SCALE),
        rain=uint16(1, RAIN_SCALE),
        snow=uint16(2, SNOW_SCALE),
    )
