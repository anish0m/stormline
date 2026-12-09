import logging
from dataclasses import asdict

from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api import heatmap
from api.exceptions import ProviderBusy, ProviderFailed, from_provider
from api.planner import plan_trip
from api.serializers import GeocodeQuerySerializer, TripRequestSerializer
from providers import geocoding, routing, weather
from providers.http import ProviderError

logger = logging.getLogger(__name__)


class HealthView(APIView):
    """GET /api/health — liveness probe for Docker, the host's keep-alive ping and the frontend."""

    def get(self, request: Request) -> Response:
        return Response({"status": "ok"})


class TripPlanView(APIView):
    """POST /api/trips/plan — routes, checkpoints, weather risk and recommendation (UC-1)."""

    throttle_scope = "plan"  # 20 plans/min/IP (NFR-6)

    def post(self, request: Request) -> Response:
        serializer = TripRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        trip = serializer.trip()
        try:
            with routing.make_client() as routing_client, weather.make_client() as weather_client:
                body = plan_trip(trip, routing_client=routing_client, weather_client=weather_client)
        except ProviderError as exc:
            logger.warning("plan failed: %s (status=%s code=%s)", exc, exc.status, exc.code)
            raise from_provider(exc) from exc
        # The plan is complete; the heatmap job only needs the corridor (A5, SR-HM-5).
        lines = [route["geometry"]["coordinates"] for route in body["routes"]]
        heatmap.start(body["heatmap"]["id"], lines, trip.departure_at, trip.load_lb)
        return Response(body)


class GeocodeView(APIView):
    """GET /api/geocode?q= — up to 5 contiguous-US {label, lat, lon} suggestions (IR-API-3)."""

    throttle_scope = "geocode"

    def get(self, request: Request) -> Response:
        serializer = GeocodeQuerySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        query: str = serializer.validated_data["q"]
        try:
            with geocoding.make_client() as client:
                suggestions = geocoding.search(client, query)
        except ProviderError as exc:
            logger.warning("geocode failed: %s (status=%s)", exc, exc.status)
            raise from_provider(exc) from exc
        return Response({"results": [asdict(s) for s in suggestions]})


class HeatmapView(APIView):
    """GET /api/heatmap/{id}: 202 while pending, then the compact heatmap (SR-HM-4/5)."""

    throttle_scope = "heatmap"

    def get(self, request: Request, heatmap_id: str) -> Response:
        entry = heatmap.get(heatmap_id)
        if entry is None:
            raise NotFound("Heatmap not found or expired, plan the trip again")
        if entry["status"] == heatmap.PENDING:
            return Response(entry, status=status.HTTP_202_ACCEPTED)
        if entry["status"] == heatmap.FAILED:
            raise ProviderBusy() if entry["code"] == "provider_busy" else ProviderFailed()
        return Response(entry)
