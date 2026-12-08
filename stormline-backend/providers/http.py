"""Shared HTTP retry policy for provider adapters (stack: httpx, timeouts, 1 retry)."""

from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

RETRY_STATUS = frozenset({502, 503, 504})


class ProviderError(Exception):
    """A provider failed or answered with something we cannot use."""

    def __init__(self, message: str, *, status: int | None = None, code: int | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


def send_with_retry(
    client: httpx.Client,
    method: str,
    url: str,
    *,
    name: str,
    error: type[ProviderError] = ProviderError,
    **kwargs: Any,
) -> httpx.Response:
    """Send once and retry once on a network error or 502/503/504.

    Returns the last response whatever its status (the caller maps errors); raises
    `error` when the second attempt also fails at the network level.
    """
    for attempt in (1, 2):
        try:
            response = client.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            if attempt == 2:
                raise error(f"{name} request failed: {exc!r}") from exc
            logger.warning("%s request failed (%r), retrying once", name, exc)
            continue
        if response.status_code in RETRY_STATUS and attempt == 1:
            logger.warning("%s answered %s, retrying once", name, response.status_code)
            continue
        return response
    raise AssertionError("unreachable")  # pragma: no cover
