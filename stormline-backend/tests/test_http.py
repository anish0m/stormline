"""Shared provider retry policy (SR-EXT-3, SRS UC-1 5c)."""

import httpx
import pytest

from providers.http import BACKOFF_S, MAX_RETRY_AFTER_S, backoff_s, send_with_retry


def client_for(*replies: httpx.Response | Exception) -> tuple[httpx.Client, list[httpx.Request]]:
    seen: list[httpx.Request] = []
    queue = list(replies)

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        reply = queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    return httpx.Client(base_url="https://x.test", transport=httpx.MockTransport(handler)), seen


def send(client: httpx.Client) -> httpx.Response:
    return send_with_retry(client, "GET", "/", name="Test")


def test_rate_limit_is_retried_once_after_a_backoff(backoff_waits):
    client, seen = client_for(httpx.Response(429), httpx.Response(200))
    assert send(client).status_code == 200
    assert len(seen) == 2
    assert len(backoff_waits) == 1
    assert BACKOFF_S <= backoff_waits[0] <= 1.5 * BACKOFF_S


def test_second_rate_limit_is_returned_to_the_caller(backoff_waits):
    client, seen = client_for(httpx.Response(429), httpx.Response(429))
    assert send(client).status_code == 429
    assert (len(seen), len(backoff_waits)) == (2, 1)


def test_network_error_retry_also_backs_off(backoff_waits):
    client, _ = client_for(httpx.ConnectError("down"), httpx.Response(200))
    assert send(client).status_code == 200
    assert len(backoff_waits) == 1


def test_success_and_client_errors_do_not_wait(backoff_waits):
    for status in (200, 400):
        client, seen = client_for(httpx.Response(status))
        assert send(client).status_code == status
        assert len(seen) == 1
    assert backoff_waits == []


@pytest.mark.parametrize(
    ("retry_after", "wait"),
    [("2", 2.0), ("0.5", 0.5), ("120", MAX_RETRY_AFTER_S), ("-3", 0.0)],
)
def test_retry_after_seconds_are_honoured_up_to_a_cap(retry_after, wait):
    assert backoff_s(httpx.Response(429, headers={"Retry-After": retry_after})) == wait


def test_retry_after_date_or_missing_uses_the_jittered_default():
    dated = httpx.Response(503, headers={"Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"})
    for response in (dated, httpx.Response(503), None):
        assert BACKOFF_S <= backoff_s(response) <= 1.5 * BACKOFF_S
