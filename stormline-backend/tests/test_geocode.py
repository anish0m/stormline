"""Geocode adapter and GET /api/geocode tests (no network)."""

from collections.abc import Callable
from typing import Any

import httpx
import pytest
from django.core.cache import cache
from django.urls import reverse
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle

from providers.geocoding import (
    AUTOCOMPLETE_PATH,
    MAX_RESULTS,
    GeocodeError,
    Suggestion,
    cache_key,
    make_client,
    parse_suggestions,
    search,
    with_state_comma,
)

DENVER = (-104.985798, 39.740959)


def feature(label: str, lon: float = DENVER[0], lat: float = DENVER[1]) -> dict[str, Any]:
    return {"geometry": {"coordinates": [lon, lat]}, "properties": {"label": label}}


def collection(*labels: str) -> dict[str, Any]:
    return {"features": [feature(label) for label in labels]}


Reply = httpx.Response | Exception


class Pelias:
    """Mock Pelias answering with the given replies in order and recording requests."""

    def __init__(self, *replies: Reply) -> None:
        self.replies = list(replies)
        self.seen: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    def client(self) -> httpx.Client:
        return httpx.Client(
            base_url="https://ors.test", transport=httpx.MockTransport(self.handler)
        )


@pytest.fixture(autouse=True)
def memory_cache(settings):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    cache.clear()


# --- adapter ---


def test_parse_keeps_order_rounds_and_drops_duplicate_labels():
    payload = {
        "features": [
            feature("Denver, CO, USA", -104.98579812, 39.74095934),
            feature("Denver, CO, USA", -100.0, 40.0),
            feature("Denver City, TX, USA", -102.830376, 32.968657),
        ]
    }
    assert parse_suggestions(payload) == [
        Suggestion("Denver, CO, USA", 39.740959, -104.985798),
        Suggestion("Denver City, TX, USA", 32.968657, -102.830376),
    ]


def test_parse_caps_results_and_accepts_empty():
    labels = [f"Place {i}" for i in range(MAX_RESULTS + 2)]
    assert len(parse_suggestions(collection(*labels))) == MAX_RESULTS
    assert parse_suggestions({"features": []}) == []


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"features": [{"properties": {}}]},
        {"features": [{"geometry": {"coordinates": ["west", 1]}, "properties": {"label": "x"}}]},
        None,
    ],
)
def test_parse_rejects_malformed_payloads(payload: Any) -> None:
    with pytest.raises(GeocodeError, match="unexpected Pelias response"):
        parse_suggestions(payload)


def test_search_sends_us_bounded_query_and_caches_by_normalised_text():
    pelias = Pelias(httpx.Response(200, json=collection("Denver, CO, USA")))
    with pelias.client() as client:
        first = search(client, "  Denver   CO ")
        second = search(client, "denver co")
    assert first == second == [Suggestion("Denver, CO, USA", DENVER[1], DENVER[0])]
    assert len(pelias.seen) == 1
    request = pelias.seen[0]
    assert request.url.path == AUTOCOMPLETE_PATH
    params = request.url.params
    assert params["text"] == "Denver, CO"
    assert params["boundary.country"] == "USA"
    assert params["size"] == str(MAX_RESULTS)
    assert (params["boundary.rect.min_lat"], params["boundary.rect.max_lon"]) == ("24.4", "-66.9")
    assert cache.get(cache_key("DENVER, co")) is not None
    assert cache_key("Denver CO").startswith("geo:") and " " not in cache_key("Denver CO")


@pytest.mark.parametrize(
    ("query", "text"),
    [
        ("Cheyenne WY", "Cheyenne, WY"),  # without the comma Pelias reads "WY" as "Way"
        ("oklahoma city ok", "oklahoma city ok"),  # lowercase "ok" may be a word
        ("Oklahoma City OK", "Oklahoma City, OK"),
        ("Cheyenne, WY", "Cheyenne, WY"),
        ("Lake in", "Lake in"),
        ("Main St", "Main St"),
        ("WY", "WY"),
        ("  ", ""),
    ],
)
def test_trailing_state_code_gets_a_comma(query: str, text: str) -> None:
    assert with_state_comma(query) == text


def test_search_retries_once_on_gateway_error_and_network_error():
    ok = httpx.Response(200, json=collection("Austin, TX, USA"))
    pelias = Pelias(httpx.Response(503), ok)
    with pelias.client() as client:
        assert [s.label for s in search(client, "Austin")] == ["Austin, TX, USA"]
    pelias = Pelias(httpx.ConnectTimeout("slow"), httpx.ConnectTimeout("slow"))
    with pelias.client() as client, pytest.raises(GeocodeError, match="request failed"):
        search(client, "Boston")
    assert len(pelias.seen) == 2


@pytest.mark.parametrize("status", [401, 429, 500])
def test_search_raises_with_provider_status(status: int) -> None:
    pelias = Pelias(httpx.Response(status), httpx.Response(status))
    with pelias.client() as client, pytest.raises(GeocodeError) as info:
        search(client, "Austin")
    assert info.value.status == status
    assert len(pelias.seen) == (2 if status == 429 else 1)  # only a rate limit is retried
    assert cache.get(cache_key("Austin")) is None


def test_search_rejects_invalid_json():
    pelias = Pelias(httpx.Response(200, content=b"<html>"))
    with pelias.client() as client, pytest.raises(GeocodeError, match="invalid JSON"):
        search(client, "Austin")


def test_make_client_needs_key_and_sends_it(settings):
    settings.ORS_API_KEY = ""
    with pytest.raises(GeocodeError, match="not set"):
        make_client()
    settings.ORS_API_KEY = "test-key"
    settings.ORS_BASE_URL = "https://ors.test"
    with make_client() as client:
        assert client.headers["Authorization"] == "test-key"
        assert client.timeout.read == 3.0
        assert str(client.base_url) == "https://ors.test"


# --- endpoint ---


@pytest.fixture
def pelias(monkeypatch: pytest.MonkeyPatch) -> Callable[..., Pelias]:
    def install(*replies: Reply) -> Pelias:
        fake = Pelias(*replies)
        monkeypatch.setattr("api.views.geocoding.make_client", fake.client)
        return fake

    return install


def get(q: str | None) -> Any:
    params = {} if q is None else {"q": q}
    return APIClient().get(reverse("geocode"), params)


def test_endpoint_returns_label_lat_lon(pelias):
    pelias(httpx.Response(200, json=collection("Denver, CO, USA", "Denver City, TX, USA")))
    response = get("Denver")
    assert response.status_code == 200
    assert response.json() == {
        "results": [
            {"label": "Denver, CO, USA", "lat": DENVER[1], "lon": DENVER[0]},
            {"label": "Denver City, TX, USA", "lat": DENVER[1], "lon": DENVER[0]},
        ]
    }


@pytest.mark.parametrize(
    ("q", "message"),
    [
        (None, "Type at least 3 characters"),
        ("", "Type at least 3 characters"),
        ("  ab  ", "Type at least 3 characters"),
        ("x" * 121, "Search text must be at most 120 characters"),
    ],
)
def test_endpoint_validates_query_without_calling_provider(pelias, q, message):
    fake = pelias()
    response = get(q)
    assert response.status_code == 400
    body = response.json()
    assert (body["code"], body["message"]) == ("validation_error", message)
    assert fake.seen == []


def test_endpoint_accepts_120_characters(pelias):
    pelias(httpx.Response(200, json={"features": []}))
    assert get("x" * 120).json() == {"results": []}


@pytest.mark.parametrize(
    ("status", "expected", "code"),
    [(429, 503, "provider_busy"), (500, 502, "provider_error"), (401, 502, "provider_error")],
)
def test_endpoint_maps_provider_errors(pelias, status, expected, code):
    pelias(httpx.Response(status), httpx.Response(status))
    response = get("Austin")
    assert response.status_code == expected
    assert response.json()["code"] == code


def test_endpoint_is_throttled(pelias, monkeypatch):
    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"geocode": "1/min"})
    pelias(httpx.Response(200, json={"features": []}))
    assert get("Austin").status_code == 200
    response = get("Boston")
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"
