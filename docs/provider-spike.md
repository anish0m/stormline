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
