"""Shared HTTP retry policy for provider adapters (SR-EXT-3: timeouts, 1 retry with backoff)."""

from __future__ import annotations

import logging
import random
from time import sleep
from typing import Any

import httpx

logger = logging.getLogger(__name__)

RETRY_STATUS = frozenset({429, 502, 503, 504})  # 429: rate limited (SRS UC-1 5c)
BACKOFF_S = 0.5  # SR-EXT-3: the retry waits 500 ms plus up to 50% jitter
MAX_RETRY_AFTER_S = 5.0  # a provider's Retry-After is honoured up to this long


class ProviderError(Exception):
    """A provider failed or answered with something we cannot use."""

    def __init__(self, message: str, *, status: int | None = None, code: int | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


def backoff_s(response: httpx.Response | None = None) -> float:
    """Wait before the retry: the provider's Retry-After in seconds (capped), else ~500 ms."""
    retry_after = response.headers.get("Retry-After") if response is not None else None
    if retry_after is not None:
        try:
            return min(max(float(retry_after), 0.0), MAX_RETRY_AFTER_S)
        except ValueError:
            pass  # the HTTP-date form: use the default wait
    return BACKOFF_S * (1 + random.random() / 2)


def send_with_retry(
    client: httpx.Client,
    method: str,
    url: str,
    *,
    name: str,
    error: type[ProviderError] = ProviderError,
    **kwargs: Any,
) -> httpx.Response:
    """Send once and retry once, after a short backoff, on a network error or 429/502/503/504.

    Returns the last response whatever its status (the caller maps errors); raises
    `error` when the second attempt also fails at the network level.
    """
    for attempt in (1, 2):
        try:
            response = client.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            if attempt == 2:
                raise error(f"{name} request failed: {exc!r}") from exc
            wait = backoff_s()
            logger.warning("%s request failed (%r), retrying once in %.1f s", name, exc, wait)
            sleep(wait)
            continue
        if response.status_code in RETRY_STATUS and attempt == 1:
            wait = backoff_s(response)
            logger.warning(
                "%s answered %s, retrying once in %.1f s", name, response.status_code, wait
            )
            sleep(wait)
            continue
        return response
    raise AssertionError("unreachable")  # pragma: no cover
