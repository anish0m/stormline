from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthView(APIView):
    """GET /api/health — liveness probe for Docker, the host's keep-alive ping and the frontend."""

    def get(self, request: Request) -> Response:
        return Response({"status": "ok"})
