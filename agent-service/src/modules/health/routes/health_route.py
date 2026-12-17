"""Probes for the orchestrator (Docker, Kubernetes, a load balancer). No session needed."""

from collections.abc import Awaitable, Callable
from typing import Any

from starlette.responses import Response

from src.shared.constants.routes import ROUTES

from ..controllers.health_controller import HealthController


def create_health_router(readiness: Any) -> dict[str, Callable[[], Awaitable[Response]]]:
    controller = HealthController(readiness)
    return {ROUTES.HEALTH: controller.live, ROUTES.READY: controller.ready}
