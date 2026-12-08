# Provider spike (E0-2)

Date: 2026-12-07 · Script: [`stormline-backend/scripts/provider_spike.py`](../stormline-backend/scripts/provider_spike.py)

The spike tested both external providers before any adapter code was written. It settled two open questions: whether long truck trips get real alternative routes, and whether the weather API can serve a whole plan in one request.

## Routing: OpenRouteService (HeiGIT)

| Check | Result |
|---|---|
| Endpoint | `POST https://api.heigit.org/openrouteservice/v2/directions/driving-hgv/geojson` (`api.openrouteservice.org` is deprecated) |
| Auth | `Authorization: <ORS_API_KEY>` header |
| Quota (free) | Directions: 2000 requests/day, 40/min |
| Alternatives, 60 km trip | 3 routes (45.7 / 43.8 / 49.2 mi) |
| Alternatives, 145 km and 1600 km trips | HTTP 400, error 2004: route must be ≤ 100 km for the alternative-routes algorithm |
| Latency | 10.8 s for the 3-alternative request; about 0.2 s for a rejected request |

**Decision:**
- Trips of 100 km or less use ORS `alternative_routes` (target 3).
- Longer trips use synthetic alternatives: a direct route plus two routes through a waypoint offset left and right of the midpoint. That's 3 ORS calls, and near-duplicate routes are dropped.
- HERE isn't needed.
- The adapter timeout is about 30 s, with one retry.

**Synthetic alternatives verified on a 500+ mi trip** (Chicago→Denver; waypoint offset 15% of the straight-line length, perpendicular to it at the midpoint; `radiuses: -1` so ORS snaps the waypoint to the nearest road):

| Route | Waypoint | Distance | Duration |
|---|---|---|---|
| direct | none | 1004.1 mi | 19.12 h |
| via left | Kansas (38.20, −95.99) | 1199.9 mi | 24.15 h |
| via right | South Dakota (43.41, −96.63) | 1239.7 mi | 24.14 h |

All three return HTTP 200 and follow clearly different corridors. A 15% offset adds about 20–23% distance; the `synthetic-alternatives` story tunes it to about 8–10% so the alternatives stay realistic.

## Weather: Open-Meteo

| Check | Result |
|---|---|
| Endpoint | `GET https://api.open-meteo.com/v1/forecast`, no key |
| Units | `wind_speed_unit=mph` gives `mp/h`; `precipitation_unit=inch` gives inches for precipitation, rain **and snowfall**, so no conversion is needed |
| Horizon | `forecast_hours=49` gives 49 hourly values (0–48 h), `timezone=GMT` |
| Multi-coordinate | 10 / 50 / 100 / 300 locations in one GET: all HTTP 200, 0.2–0.6 s, URL ≤ 4.8k chars |
| Grid | Coordinates come back snapped to the model grid (e.g. 41.9063, −87.6459) |

**Decision:**
- One Open-Meteo request per plan, with checkpoints from all routes deduplicated at 0.1°.
- The heatmap is capped at 300 cells, which is also one request.
- Responses are cached for 30 minutes (Django `DatabaseCache`). The free tier counts each location as a call, so caching keeps us well under its limits.

## Recorded fixtures

`python scripts/provider_spike.py --record` (run from `stormline-backend/`) saves real responses to `stormline-backend/tests/fixtures/`, so adapter tests run offline and never spend API quota.

| File | Contents | Used by |
|---|---|---|
| `ors_short_alternatives.json` | Chicago→Joliet, 3 real alternatives with segments/steps | routing adapter |
| `ors_error_2004.json` | 400 body when alternatives are requested above 100 km | routing adapter (fallback trigger) |
| `ors_long_direct.json` | Chicago→Denver direct, 1 segment / 21 steps | routing adapter, checkpoint sampler |
| `ors_long_via_left.json` / `ors_long_via_right.json` | Synthetic alternatives, 2 segments each (split at the waypoint) | synthetic alternatives |
| `open_meteo_5_points.json` | 5 corridor points × 49 hourly values, mph/inch | weather adapter |

Note: truck steps on interstates are long (21 steps over 1004 mi), so the checkpoint sampler interpolates time **within** a step by distance, using the provider's step durations, never a constant speed.
