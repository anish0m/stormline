"""API error shape (SRS 3.3.2): every non-2xx body is {code, message, detail?}."""

from __future__ import annotations

from typing import Any

from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

from providers.http import ProviderError
from providers.routing import RoutingError

ORS_NO_ROUTE_CODES = frozenset({2009, 2010})  # route not found / no routable point nearby
_CODE_BY_STATUS = {
    status.HTTP_400_BAD_REQUEST: "validation_error",
    status.HTTP_429_TOO_MANY_REQUESTS: "rate_limited",
}


class ApiError(exceptions.APIException):
    """An error with a stable machine code and a message the UI can show as is."""

    code = "error"

    def __init__(self, message: str | None = None) -> None:
        super().__init__(message or self.default_detail)


class NoRoute(ApiError):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    code = "no_route"
    default_detail = "No truck route found between these locations"


class ProviderFailed(ApiError):
    status_code = status.HTTP_502_BAD_GATEWAY
    code = "provider_error"
    default_detail = "A routing or weather service failed, please try again"


class ProviderBusy(ApiError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    code = "provider_busy"
    default_detail = "Weather service busy, try again in a minute"


def from_provider(exc: ProviderError) -> ApiError:
    """Map an adapter error to the API error the client sees (no provider internals)."""
    if exc.status == status.HTTP_429_TOO_MANY_REQUESTS:
        return ProviderBusy()
    if isinstance(exc, RoutingError) and exc.code in ORS_NO_ROUTE_CODES:
        return NoRoute()
    return ProviderFailed()


def _first_message(detail: Any) -> str:
    """First human message inside a (nested) DRF error detail."""
    if isinstance(detail, dict):
        return _first_message(next(iter(detail.values()), ""))
    if isinstance(detail, list):
        return _first_message(detail[0] if detail else "")
    return str(detail)


def exception_handler(exc: Exception, context: dict[str, Any]) -> Response | None:
    """DRF handler that rewrites every error body to {code, message, detail?}."""
    response = drf_exception_handler(exc, context)
    if response is None:
        return None  # unexpected exception: Django's 500 handling
    if isinstance(exc, ApiError):
        body: dict[str, Any] = {"code": exc.code, "message": str(exc.detail)}
    elif isinstance(exc, exceptions.ValidationError):
        body = {
            "code": "validation_error",
            "message": _first_message(exc.detail),
            "detail": exc.detail,
        }
    else:
        assert isinstance(exc, exceptions.APIException)
        code = _CODE_BY_STATUS.get(response.status_code, exc.default_code)
        body = {"code": code, "message": str(exc.detail)}
    response.data = body
    return response
