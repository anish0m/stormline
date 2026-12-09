"""ORS routing adapter tests on recorded HeiGIT responses (no network)."""

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from django.test import override_settings

from domain.sampling import cumulative_miles, vertex_seconds
from providers.routing import (
    ALTERNATIVES,
    DIRECTIONS_PATH,
    ENDPOINT_SNAP_M,
    AlternativesTooLongError,
    RoutingError,
    fetch_routes,
    make_client,
    parse_routes,
)

FIXTURES = Path(__file__).parent / "fixtures"
CHICAGO, JOLIET, DENVER = (-87.6298, 41.8781), (-88.0817, 41.525), (-104.9903, 39.7392)


def load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text())


def client_for(*responses: httpx.Response | Exception) -> tuple[httpx.Client, list[httpx.Request]]:
    """Client whose transport answers with the given responses in order, recording requests."""
    seen: list[httpx.Request] = []
    queue = list(responses)

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        item = queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    client = httpx.Client(base_url="https://ors.test", transport=httpx.MockTransport(handler))
    return client, seen


def ok(name: str) -> httpx.Response:
    return httpx.Response(200, json=load(name))


# --- parsing ---------------------------------------------------------------------------


def test_parse_short_trip_alternatives() -> None:
    routes = parse_routes(load("ors_short_alternatives.json"))
    assert len(routes) == 3
    for route in routes:
        assert route.coords[0] == pytest.approx(CHICAGO, abs=0.01)
        assert route.steps[0][0] == 0 and route.steps[-1][1] == len(route.coords) - 1
        assert sum(s[2] for s in route.steps) == pytest.approx(route.duration_s, abs=1)


@pytest.mark.parametrize(
    "name", ["ors_long_direct.json", "ors_long_via_left.json", "ors_long_via_right.json"]
)
def test_parsed_steps_feed_the_sampler(name: str) -> None:
    (route,) = parse_routes(load(name))
    # vertex_seconds raises if the steps are not contiguous
    seconds = vertex_seconds(cumulative_miles(route.coords), route.steps)
    assert seconds[-1] == pytest.approx(route.duration_s, abs=1)
    assert route.distance_m > 1_600_000  # 1000+ mi Chicago -> Denver


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"features": []},
        {"features": [{"geometry": {"coordinates": [[0, 0]]}}]},
        {"features": [{"geometry": {"coordinates": [[0, 0], [1, 1]]}, "properties": {}}]},
        {
            "features": [
                {
                    "geometry": {"coordinates": [[0, 0], [1, 1]]},
                    "properties": {"segments": [{"steps": []}], "summary": {}},
                }
            ]
        },
        None,
    ],
)
def test_parse_rejects_malformed_payloads(payload: Any) -> None:
    with pytest.raises(RoutingError):
        parse_routes(payload)


def test_parse_defaults_missing_summary_values_to_zero() -> None:
    payload = load("ors_long_direct.json")
    payload["features"][0]["properties"]["summary"] = {}
    (route,) = parse_routes(payload)
    assert (route.distance_m, route.duration_s) == (0.0, 0.0)


# --- requests --------------------------------------------------------------------------


def test_request_body_for_alternatives() -> None:
    client, seen = client_for(ok("ors_short_alternatives.json"))
    routes = fetch_routes(client, CHICAGO, JOLIET, alternatives=True)
    assert len(routes) == 3
    assert seen[0].url.path == DIRECTIONS_PATH
    assert json.loads(seen[0].content) == {
        "coordinates": [list(CHICAGO), list(JOLIET)],
        "radiuses": [ENDPOINT_SNAP_M, ENDPOINT_SNAP_M],
        "alternative_routes": ALTERNATIVES,
    }


def test_request_body_snaps_via_points_anywhere_and_endpoints_within_5_km() -> None:
    client, seen = client_for(ok("ors_long_via_left.json"))
    fetch_routes(client, CHICAGO, DENVER, via=[(-95.99, 38.2)])
    body = json.loads(seen[0].content)
    assert body == {
        "coordinates": [list(CHICAGO), [-95.99, 38.2], list(DENVER)],
        "radiuses": [ENDPOINT_SNAP_M, -1, ENDPOINT_SNAP_M],
    }


def test_error_2004_raises_alternatives_too_long() -> None:
    client, seen = client_for(httpx.Response(400, json=load("ors_error_2004.json")))
    with pytest.raises(AlternativesTooLongError) as info:
        fetch_routes(client, CHICAGO, DENVER, alternatives=True)
    assert (info.value.status, info.value.code, len(seen)) == (400, 2004, 1)  # no retry on 4xx


def test_other_error_raises_routing_error_with_code() -> None:
    body = {"error": {"code": 2010, "message": "Could not find routable point"}}
    client, _ = client_for(httpx.Response(404, json=body))
    with pytest.raises(RoutingError, match="routable point") as info:
        fetch_routes(client, CHICAGO, DENVER)
    assert not isinstance(info.value, AlternativesTooLongError)
    assert (info.value.status, info.value.code) == (404, 2010)


def test_non_json_error_body() -> None:
    client, _ = client_for(httpx.Response(401, text="Unauthorized"))
    with pytest.raises(RoutingError, match="401: Unauthorized") as info:
        fetch_routes(client, CHICAGO, DENVER)
    assert info.value.code is None


def test_retries_once_after_network_error() -> None:
    client, seen = client_for(httpx.ConnectTimeout("slow"), ok("ors_long_direct.json"))
    assert len(fetch_routes(client, CHICAGO, DENVER)) == 1
    assert len(seen) == 2


def test_retries_once_after_502() -> None:
    client, seen = client_for(httpx.Response(502), ok("ors_long_direct.json"))
    assert len(fetch_routes(client, CHICAGO, DENVER)) == 1
    assert len(seen) == 2


def test_gives_up_after_second_network_error() -> None:
    client, seen = client_for(httpx.ReadTimeout("slow"), httpx.ReadTimeout("slow"))
    with pytest.raises(RoutingError, match="request failed"):
        fetch_routes(client, CHICAGO, DENVER)
    assert len(seen) == 2


def test_gives_up_after_second_503() -> None:
    client, seen = client_for(httpx.Response(503), httpx.Response(503, text="busy"))
    with pytest.raises(RoutingError, match="503") as info:
        fetch_routes(client, CHICAGO, DENVER)
    assert (info.value.status, len(seen)) == (503, 2)


def test_invalid_json_on_200() -> None:
    client, _ = client_for(httpx.Response(200, text="<html>"))
    with pytest.raises(RoutingError, match="invalid JSON"):
        fetch_routes(client, CHICAGO, DENVER)


# --- client ----------------------------------------------------------------------------


@override_settings(ORS_API_KEY="test-key", ORS_BASE_URL="https://ors.test", ORS_TIMEOUT_S=12.0)
def test_make_client_uses_settings() -> None:
    with make_client() as client:
        assert client.headers["Authorization"] == "test-key"
        assert str(client.base_url) == "https://ors.test"
        assert client.timeout.read == 12.0


@override_settings(ORS_API_KEY="")
def test_make_client_requires_key() -> None:
    with pytest.raises(RoutingError, match="ORS_API_KEY"):
        make_client()
