"""Trip request validation (SRS SR-IN-1..5, PRD FR-1). Messages are shown to the user as is."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from django.utils import timezone
from rest_framework import serializers

from api.planner import Place, TripRequest
from domain.sampling import ALLOWED_INTERVALS_MI, haversine_mi

# Contiguous US bounding box (SR-IN-1)
US_LAT = (24.4, 49.4)
US_LON = (-124.8, -66.9)
MIN_APART_MI = 1.0
MAX_LOAD_LB = 80_000  # US federal gross weight limit
EARLIEST = timedelta(minutes=5)
LATEST = timedelta(hours=48)

MSG_PLACES = "Choose two different US locations"
MSG_DEPARTURE = "Departure must be within the next 48 hours"
MSG_DEPARTURE_FORMAT = "Departure must be an ISO 8601 date-time with a UTC offset"
MSG_LOAD = "Load must be 0–80,000 lb (federal gross limit)"
MSG_INTERVAL = "Interval must be 10, 25 or 50 miles"

_FIELD_ERRORS = (
    "required",
    "null",
    "invalid",
    "blank",
    "min_value",
    "max_value",
    "max_string_length",
    "invalid_choice",
    "not_a_dict",
)


def messages(text: str) -> dict[str, Any]:
    """The same user-facing message for every way a field can fail."""
    return {key: text for key in _FIELD_ERRORS}


class PlaceSerializer(serializers.Serializer[Place]):
    # "label" shadows Field.label in the type stubs only; at runtime it is a normal field.
    label = serializers.CharField(  # type: ignore[assignment]
        max_length=200, required=False, allow_blank=True, default=""
    )
    lat = serializers.FloatField(
        min_value=US_LAT[0], max_value=US_LAT[1], error_messages=messages(MSG_PLACES)
    )
    lon = serializers.FloatField(
        min_value=US_LON[0], max_value=US_LON[1], error_messages=messages(MSG_PLACES)
    )


class TripRequestSerializer(serializers.Serializer[TripRequest]):
    origin = PlaceSerializer(error_messages=messages(MSG_PLACES))
    destination = PlaceSerializer(error_messages=messages(MSG_PLACES))
    departure_at = serializers.CharField(error_messages=messages(MSG_DEPARTURE_FORMAT))
    load_lb = serializers.IntegerField(
        min_value=0, max_value=MAX_LOAD_LB, error_messages=messages(MSG_LOAD)
    )
    interval_mi = serializers.ChoiceField(
        choices=ALLOWED_INTERVALS_MI, error_messages=messages(MSG_INTERVAL)
    )

    def validate_departure_at(self, value: str) -> datetime:
        """SR-IN-2: ISO 8601 with an offset, between now - 5 min and now + 48 h."""
        try:
            departure = datetime.fromisoformat(value)
        except ValueError:
            raise serializers.ValidationError(MSG_DEPARTURE_FORMAT) from None
        if departure.tzinfo is None:
            raise serializers.ValidationError(MSG_DEPARTURE_FORMAT)
        now = timezone.now()
        if not now - EARLIEST <= departure <= now + LATEST:
            raise serializers.ValidationError(MSG_DEPARTURE)
        return departure

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """SR-IN-1: origin and destination more than 1 mi apart."""
        origin, destination = attrs["origin"], attrs["destination"]
        apart = haversine_mi(
            (origin["lon"], origin["lat"]), (destination["lon"], destination["lat"])
        )
        if apart <= MIN_APART_MI:
            raise serializers.ValidationError({"destination": [MSG_PLACES]})
        return attrs

    def trip(self) -> TripRequest:
        """The validated request as a domain object."""
        data = self.validated_data
        return TripRequest(
            origin=Place(**data["origin"]),
            destination=Place(**data["destination"]),
            departure_at=data["departure_at"],
            load_lb=data["load_lb"],
            interval_mi=data["interval_mi"],
        )


MIN_QUERY = 3
MAX_QUERY = 120  # SR-SEC-2
MSG_QUERY = "Type at least 3 characters"
MSG_QUERY_LONG = "Search text must be at most 120 characters"


class GeocodeQuerySerializer(serializers.Serializer[Any]):
    """GET /api/geocode?q= (IR-API-3): 3..120 characters after trimming."""

    q = serializers.CharField(
        min_length=MIN_QUERY,
        max_length=MAX_QUERY,
        error_messages={
            "required": MSG_QUERY,
            "blank": MSG_QUERY,
            "min_length": MSG_QUERY,
            "max_length": MSG_QUERY_LONG,
        },
    )
