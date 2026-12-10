# Stormline — Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest route. It weighs forecast weather at the truck's ETA, the load weight and the travel time.

- **Live app:** https://stormline-web.onrender.com
- **API:** https://stormline-api-eu.onrender.com/api/health
- **Walkthrough video:** _Loom link_

> The API runs on Render's free tier and sleeps after 15 minutes without traffic. The first request after a pause can take 30–50 s; after that it is fast.

## What it does

Given an origin, a destination, a departure time (now to 48 h ahead) and a load weight, Stormline:

1. gets **3 truck route options** from openrouteservice's heavy-goods-vehicle profile
2. places **checkpoints every 10 / 25 / 50 miles** along each route, each with an ETA
3. fetches the **forecast at each checkpoint's ETA** (wind, gusts, rain, snow)
4. classifies each checkpoint's **risk** from the wind / rain / snow thresholds and the load rules
5. **recommends the safest route** and says why
6. shows routes, checkpoints, risk levels, ETAs and summaries on a **map**, with a **0–48 h corridor weather heatmap**, a forecast slider and a truck marker

## How it works

```
Browser (React + MapLibre + deck.gl)
   │  POST /api/trips/plan        GET /api/geocode?q=…        GET /api/heatmap/{id}
   ▼
Django REST API
   ├── providers/   adapters: openrouteservice (routes), Pelias (places), Open-Meteo (weather)
   ├── domain/      pure Python: sampling, risk, scoring, alternatives, heatmap grid
   └── api/         validation, planner, background heatmap job, errors, rate limits
          │
          └── Django DatabaseCache (SQLite) — plans, weather and heatmaps for 30 min
```

- **Routes.** openrouteservice only returns alternative routes for trips up to 100 km. Longer trips get two extra routes through a waypoint offset left and right of the midpoint (3 calls in parallel). Routes that double back on themselves or duplicate another route are dropped.
- **Checkpoints.** At `{0, d, 2d, …}` plus the destination, interpolated along the route geometry with haversine distances. The ETA comes from the provider's cumulative travel times along the route, not from a constant speed. Each checkpoint covers half the distance to each neighbour, so the segments add up to the route length.
- **Weather.** One Open-Meteo request per plan for all checkpoints of all routes (deduplicated at 0.1°). Each checkpoint uses the forecast hour nearest to its ETA.
- **Heatmap.** Computed after the plan response in a background thread, cached, and polled by the frontend. Up to 300 grid cells × 49 hours are sent as compact base64 byte arrays and drawn as a single bitmap layer.

## Risk rules

| Level | Wind (mph) | Rain (in/hr) | Snow (in/hr) |
|---|---|---|---|
| Low | < 25 | < 0.10 | < 0.5 |
| Moderate | 25 – < 35 | 0.10 – < 0.25 | 0.5 – < 1.0 |
| High | 35 – < 45 | 0.25 – < 0.50 | 1.0 – < 2.0 |
| Severe | 45 – < 55 | 0.50 – 1.00 | 2.0 – 3.0 |
| No Travel | ≥ 55 | > 1.00 | > 3.0 |

**Load rules** (wind only; they can only raise the risk):

- wind ≥ 55 mph → No Travel
- wind 45 – < 55 mph and load > 30,000 lb → No Travel
- wind 35 – < 45 mph and load > 40,000 lb → Severe

A checkpoint's risk is the highest of rain, snow and load-adjusted wind. Every rating keeps its reasons, so the UI can explain it.

**Recommendation.** A route with any No Travel miles, or with checkpoints that have no forecast, is not eligible. Eligible routes are ranked by fewest Severe miles → fewest High miles → lowest average risk → shortest duration. The explanation names the first factor that separates the top two routes, with both values. If no route is eligible, the plan returns `no_safe_route` and the UI shows a No Travel warning instead of a recommendation.

### Decisions and assumptions

- Ranges are half-open, so a value on a boundary goes to the higher level (e.g. 25 mph is Moderate).
- Sustained wind is classified. Gusts are shown for information only.
- Missing forecast data is marked `no_forecast`. It is left out of the risk totals and reported as unknown miles.
- The departure time must be between now − 5 min and now + 48 h, the length of the forecast.
- Weather comes from Open-Meteo (no API key; one request covers up to 300 points). Routing and place search come from openrouteservice and Pelias via HeiGIT.
- Caching uses Django's database cache instead of Redis. One less service to run, and fast enough for this load.

## Performance

Measured on the local Docker setup (laptop, home connection) on 2026-12-10:

| What | Result |
|---|---|
| Plan, short trip (Denver → Boulder, real alternatives, 10 mi checkpoints) | 6.0 s first request · 0.08 s cached |
| Plan, long trip (Denver → Salt Lake City, ~520–660 mi, 3 routes, 75 checkpoints) | 4.5 s first request · 0.38 s cached |
| Heatmap ready after the plan response | ~1 s · 104 KB payload |
| Place search (`/api/geocode`) | 0.76 s |
| Frontend first load (JS, gzip) | 73 KB; the map code (535 KB gzip) is lazy-loaded when the analysis page opens |

Most of the plan time is the routing provider. The alternative-routes call for short trips is the slowest single call.

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | React 19, TypeScript 6 (strict), Vite 8, MapLibre GL, deck.gl (PathLayer, ScatterplotLayer, BitmapLayer via MapboxOverlay), CARTO Positron basemap |
| Backend | Python 3.12, Django 5.2, Django REST Framework, django-cors-headers, httpx, python-dotenv, gunicorn |
| Cache / data | Django cache framework with the database backend (SQLite) |
| External APIs | openrouteservice HGV directions and Pelias geocoding (HeiGIT), Open-Meteo forecast |
| Testing | pytest, pytest-django, pytest-cov · Vitest, React Testing Library, user-event, jsdom, axe-core |
| Code quality | Ruff, Black, mypy (django-stubs, djangorestframework-stubs) · ESLint, typescript-eslint, Prettier |
| Delivery | Docker, Docker Compose, GitHub Actions, Render (Blueprint: Docker web service + static site) |

## Repository layout

```
stormline/
├── stormline-backend/
│   ├── domain/          # pure logic: sampling, risk, scoring, alternatives, heatmap
│   ├── providers/       # routing, geocoding, weather adapters + shared HTTP retry
│   ├── api/             # views, serializers, planner, heatmap job, errors
│   ├── config/          # Django settings and URLs
│   └── tests/
├── stormline-frontend/
│   └── src/
│       ├── features/trip/       # trip planner page and form
│       ├── features/analysis/   # route analysis page, map layers, heatmap, modals
│       ├── components/          # shared UI: modal, bottom sheet, error boundary
│       └── lib/                 # API client, heatmap decoding, route and checkpoint text
├── .github/workflows/   # backend.yml and frontend.yml
├── docker-compose.yml   # runs frontend and backend locally
└── render.yaml          # Render Blueprint for the hosted app
```

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/geocode?q=…` | Place suggestions (contiguous US) |
| POST | `/api/trips/plan` | Plan a trip: `origin`, `destination` (`label`, `lat`, `lon`), `departure_at` (ISO 8601), `load_lb`, `interval_mi` (10, 25 or 50) |
| GET | `/api/heatmap/{id}` | Corridor heatmap for a plan (`pending` → `ready`) |

Errors always come back as `{"code": "...", "message": "..."}` with a message the UI can show as is.

## Getting started

Prerequisites: Docker + Docker Compose v2, and a free openrouteservice API key from https://account.heigit.org/manage/key.

```bash
cp .env.example .env      # set DJANGO_SECRET_KEY (the command to generate one is in the file) and ORS_API_KEY
docker compose up --build
```

- Frontend: http://localhost:5173
- Backend health check: http://localhost:8000/api/health

Every variable is listed and explained in `.env.example`. Secrets only ever live in `.env`, which git ignores.

## Running without Docker

Requires Python 3.12 and Node.js 24.

```bash
# Backend (terminal 1)
cd stormline-backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python manage.py migrate && python manage.py createcachetable
python manage.py runserver

# Frontend (terminal 2)
cd stormline-frontend
npm ci
npm run dev
```

## Quality checks

```bash
# Backend (inside stormline-backend, venv active) — 379 tests, 100% branch coverage
pytest --cov && ruff check . && black --check . && mypy .

# Frontend (inside stormline-frontend) — 141 tests, including axe-core accessibility checks
npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
```

CI runs the same checks on GitHub Actions in two workflows, `backend.yml` and `frontend.yml`. Each runs only when its own folder changes. The backend workflow also builds the Docker image, and the frontend workflow also runs `npm audit` on runtime dependencies.

## Deployment

`render.yaml` is a Render Blueprint with two services:

- **stormline-api-eu**: Docker web service built from `stormline-backend/Dockerfile`, with a health check on `/api/health`
- **stormline-web**: static site built from `stormline-frontend` and served from Render's CDN, with security headers and a single-page-app rewrite

Secrets are set in the Render dashboard, never in git: `ORS_API_KEY`, `CORS_ALLOWED_ORIGINS` (the web app's URL) and `VITE_API_BASE_URL` (the API's URL ending in `/api`). `DJANGO_SECRET_KEY` is generated by Render.

## Known limitations

- **Open-Meteo's free limit is per IP address.** Render's free tier shares outbound IPs between customers, so on a busy day that IP can use up Open-Meteo's daily limit. The API then answers `503 provider_busy` ("Weather service busy") until the limit resets at 00:00 UTC. Local runs use your own IP and are not affected. A paid Open-Meteo key or a host with its own IP would remove this.
- **Some trips have fewer than 3 routes.** When only one sensible road exists (e.g. Los Angeles → Las Vegas on I-15), the synthetic alternatives double back or duplicate the main route and are dropped.
- **Contiguous US only.** The brief uses US units throughout (miles, mph, pounds, inches per hour), so trips are scoped to the contiguous United States: place search and trip validation only accept points inside it. The routing and weather providers work worldwide, so widening it means removing that filter and adding unit conversion.
- **Forecast window.** Departures can be at most 48 h ahead, the length of the forecast used.
