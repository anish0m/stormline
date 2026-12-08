"""Provider spike (E0-2): one-off checks that decide amendments A3 (routing) and A4 (weather).

Run from stormline-backend/ with the venv active:
    python scripts/provider_spike.py
Reads ORS_API_KEY / ORS_BASE_URL / OPEN_METEO_BASE_URL from the repo-root .env.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

ORS_API_KEY = os.environ.get("ORS_API_KEY", "")
ORS_BASE_URL = os.environ.get("ORS_BASE_URL", "https://api.heigit.org").rstrip("/")
OPEN_METEO_BASE_URL = os.environ.get("OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1").rstrip(
    "/"
)

METERS_PER_MILE = 1609.344

# (label, start [lon, lat], end [lon, lat]); ORS expects lon,lat order.
TRIPS: list[tuple[str, list[float], list[float]]] = [
    ("short  Chicago->Joliet (~60 km)", [-87.6298, 41.8781], [-88.0817, 41.5250]),
    ("medium Chicago->Milwaukee (~145 km)", [-87.6298, 41.8781], [-87.9065, 43.0389]),
    ("long   Chicago->Denver (~1600 km)", [-87.6298, 41.8781], [-104.9903, 39.7392]),
]

# The HeiGIT banner says api.openrouteservice.org is deprecated; find the working path.
ORS_PATH_CANDIDATES = [
    "/openrouteservice/v2/directions/driving-hgv/geojson",
    "/v2/directions/driving-hgv/geojson",
]


def section(title: str) -> None:
    print(f"\n{'=' * 70}\n{title}\n{'=' * 70}")


def find_ors_path(client: httpx.Client) -> str | None:
    """Return the first ORS directions path that answers 200 on the short trip."""
    _, start, end = TRIPS[0]
    for path in ORS_PATH_CANDIDATES:
        url = f"{ORS_BASE_URL}{path}"
        resp = client.post(url, json={"coordinates": [start, end]})
        print(f"  probe {url} -> HTTP {resp.status_code}")
        if resp.status_code == 200:
            return path
    return None


def ors_trip(
    client: httpx.Client, path: str, label: str, start: list[float], end: list[float]
) -> None:
    body: dict[str, Any] = {
        "coordinates": [start, end],
        "alternative_routes": {"target_count": 3, "weight_factor": 1.6, "share_factor": 0.6},
        "instructions": False,
    }
    t0 = time.perf_counter()
    resp = client.post(f"{ORS_BASE_URL}{path}", json=body)
    ms = (time.perf_counter() - t0) * 1000
    print(f"\n  {label}: HTTP {resp.status_code} in {ms:.0f} ms")
    if resp.status_code != 200:
        print(f"    error: {resp.text[:300]}")
        return
    features = resp.json().get("features", [])
    print(f"    routes returned: {len(features)}")
    for i, feature in enumerate(features):
        summary = feature["properties"]["summary"]
        segments = feature["properties"].get("segments", [])
        steps = sum(len(s.get("steps", [])) for s in segments)
        coords = len(feature["geometry"]["coordinates"])
        print(
            f"    #{i}: {summary['distance'] / METERS_PER_MILE:.1f} mi, "
            f"{summary['duration'] / 3600:.2f} h, {coords} geometry points, {steps} steps"
        )
    rate = {k: v for k, v in resp.headers.items() if "ratelimit" in k.lower()}
    if rate:
        print(f"    rate headers: {rate}")


def spike_ors() -> None:
    section(f"A3 ROUTING: ORS driving-hgv alternatives ({ORS_BASE_URL})")
    if not ORS_API_KEY:
        print("  ORS_API_KEY is empty in .env - skipping")
        return
    headers = {"Authorization": ORS_API_KEY, "Accept": "application/geo+json"}
    with httpx.Client(headers=headers, timeout=30.0) as client:
        path = find_ors_path(client)
        if path is None:
            print("  no working ORS path found")
            return
        print(f"  working path: {path}")
        for label, start, end in TRIPS:
            ors_trip(client, path, label, start, end)


def corridor_points(n: int) -> tuple[list[float], list[float]]:
    """n points spread along the Chicago->Denver straight line, snapped to 0.1 deg."""
    (lon0, lat0), (lon1, lat1) = TRIPS[2][1], TRIPS[2][2]
    lats = [round(lat0 + (lat1 - lat0) * i / max(n - 1, 1), 1) for i in range(n)]
    lons = [round(lon0 + (lon1 - lon0) * i / max(n - 1, 1), 1) for i in range(n)]
    return lats, lons


def spike_open_meteo() -> None:
    section(f"A4 WEATHER: Open-Meteo multi-coordinate ({OPEN_METEO_BASE_URL})")
    with httpx.Client(timeout=30.0) as client:
        for n in (10, 50, 100, 300):
            lats, lons = corridor_points(n)
            params: dict[str, str | int] = {
                "latitude": ",".join(map(str, lats)),
                "longitude": ",".join(map(str, lons)),
                "hourly": "wind_speed_10m,wind_gusts_10m,precipitation,rain,snowfall",
                "wind_speed_unit": "mph",
                "precipitation_unit": "inch",
                "forecast_hours": 49,
                "timezone": "GMT",
            }
            t0 = time.perf_counter()
            resp = client.get(f"{OPEN_METEO_BASE_URL}/forecast", params=params)
            ms = (time.perf_counter() - t0) * 1000
            print(
                f"\n  {n} coords: HTTP {resp.status_code} in {ms:.0f} ms, url {len(str(resp.url))} chars"
            )
            if resp.status_code != 200:
                print(f"    error: {resp.text[:300]}")
                continue
            data = resp.json()
            items = data if isinstance(data, list) else [data]
            first = items[0]
            print(f"    locations returned: {len(items)}")
            print(f"    hourly_units: {first.get('hourly_units')}")
            print(
                f"    hours per location: {len(first['hourly']['time'])}, first {first['hourly']['time'][0]}"
            )
            print(f"    first point snapped to: {first['latitude']}, {first['longitude']}")
            time.sleep(1)


FIXTURES_DIR = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
ORS_PATH = ORS_PATH_CANDIDATES[0]


def synthetic_via(
    start: list[float], end: list[float], side: int, frac: float = 0.15
) -> list[float]:
    """Waypoint offset from the straight-line midpoint, perpendicular (side=+1 left, -1 right)."""
    mid_lon, mid_lat = (start[0] + end[0]) / 2, (start[1] + end[1]) / 2
    d_lon, d_lat = end[0] - start[0], end[1] - start[1]
    return [round(mid_lon - side * d_lat * frac, 4), round(mid_lat + side * d_lon * frac, 4)]


def save(name: str, payload: Any) -> None:
    FIXTURES_DIR.mkdir(parents=True, exist_ok=True)
    path = FIXTURES_DIR / name
    path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    print(
        f"  saved {path.relative_to(FIXTURES_DIR.parents[1])} ({path.stat().st_size / 1024:.0f} KB)"
    )


def record_fixtures() -> None:
    """Record real provider responses as offline test fixtures (tests/fixtures/*.json)."""
    section("RECORD FIXTURES")
    if not ORS_API_KEY:
        print("  ORS_API_KEY is empty in .env - cannot record")
        return
    url = f"{ORS_BASE_URL}{ORS_PATH}"
    headers = {"Authorization": ORS_API_KEY, "Accept": "application/geo+json"}
    _, s_start, s_end = TRIPS[0]
    _, l_start, l_end = TRIPS[2]
    alternatives = {"target_count": 3, "weight_factor": 1.6, "share_factor": 0.6}
    with httpx.Client(headers=headers, timeout=60.0) as client:
        resp = client.post(
            url, json={"coordinates": [s_start, s_end], "alternative_routes": alternatives}
        )
        save("ors_short_alternatives.json", resp.json())

        resp = client.post(
            url, json={"coordinates": [l_start, l_end], "alternative_routes": alternatives}
        )
        print(f"  long + alternatives -> HTTP {resp.status_code}")
        save("ors_error_2004.json", resp.json())

        routes = {
            "direct": [l_start, l_end],
            "via_left": [l_start, synthetic_via(l_start, l_end, +1), l_end],
            "via_right": [l_start, synthetic_via(l_start, l_end, -1), l_end],
        }
        for name, coords in routes.items():
            body = {"coordinates": coords, "radiuses": [-1] * len(coords)}
            resp = client.post(url, json=body)
            summary = (
                resp.json()["features"][0]["properties"]["summary"]
                if resp.status_code == 200
                else {}
            )
            print(
                f"  long {name} via {coords[1:-1]} -> HTTP {resp.status_code}, "
                f"{summary.get('distance', 0) / METERS_PER_MILE:.1f} mi, "
                f"{summary.get('duration', 0) / 3600:.2f} h"
            )
            save(f"ors_long_{name}.json", resp.json())

    lats, lons = corridor_points(5)
    params: dict[str, str | int] = {
        "latitude": ",".join(map(str, lats)),
        "longitude": ",".join(map(str, lons)),
        "hourly": "wind_speed_10m,wind_gusts_10m,precipitation,rain,snowfall",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "forecast_hours": 49,
        "timezone": "GMT",
    }
    resp = httpx.get(f"{OPEN_METEO_BASE_URL}/forecast", params=params, timeout=30.0)
    save("open_meteo_5_points.json", resp.json())


if __name__ == "__main__":
    if "--record" in sys.argv:
        record_fixtures()
    else:
        spike_ors()
        spike_open_meteo()
