# Stormline — Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest route. It weighs forecast weather at the truck's ETA, the load weight and the travel time.

Given an origin, a destination, a departure time and a load weight, Stormline:

- generates 3 truck route options from a routing API
- samples the weather every 10 / 25 / 50 miles, at the truck's estimated arrival time at each checkpoint
- classifies each checkpoint's risk with the wind / rain / snow thresholds and the load rules
- recommends the safest route (fewest Severe miles → fewest High miles → lowest average risk → shortest time)
- shows routes, checkpoints, risk levels, ETAs and summaries on a map, with a 0–48 h corridor weather heatmap

> 🚧 Work in progress. Architecture, risk-rule decisions, performance numbers, the hosted app and the walkthrough video will be added as the project is completed.

## Tech stack

| Layer    | Stack |
|----------|-------|
| Frontend | React 19, TypeScript, Vite, MapLibre GL, deck.gl |
| Backend  | Python 3.12, Django 5, Django REST Framework |
| Cache    | Django cache framework (database backend) |
| Tooling  | Docker Compose, pytest, ruff, black, mypy, ESLint, Prettier, Vitest |

## Repository layout

```
stormline/
├── stormline-backend/    # Django REST API (domain logic, provider adapters, API)
├── stormline-frontend/   # React + Vite single-page app
└── docker-compose.yml    # Runs frontend and backend locally
```

## Prerequisites

- Docker + Docker Compose v2
- For running without Docker: Python 3.12 and Node.js 22.12+

## Getting started

```bash
cp .env.example .env      # then set DJANGO_SECRET_KEY (generation command is in the file)
docker compose up --build
```

- Frontend: http://localhost:5173
- Backend health check: http://localhost:8000/api/health

## Running without Docker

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
# Backend (inside stormline-backend, venv active)
pytest --cov && ruff check . && black --check . && mypy .

# Frontend (inside stormline-frontend)
npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
```
