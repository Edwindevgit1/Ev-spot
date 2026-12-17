from typing import Any

from ..interfaces.i_readiness_service import Probe, ReadinessFailure


def database_probe(db: Any) -> Probe:
    """The agent's own database answers a ping."""

    async def probe(_timeout_ms: int) -> None:
        if not await db.ping():
            raise ReadinessFailure("not connected")

    return probe


def evspot_probe(client: Any) -> Probe:
    """The EV Spot server answers GET /health."""

    async def probe(timeout_ms: int) -> None:
        await client.health(timeout_ms)

    return probe


def llm_probe(llm: Any) -> Probe:
    """The model server answers, and the configured model is installed."""

    async def probe(timeout_ms: int) -> str:
        h = await llm.health(timeout_ms)
        if not h.reachable:
            raise ReadinessFailure(f"{llm.provider} unreachable")
        if not h.model_available:
            raise ReadinessFailure(f"model {h.model} is not installed")
        return f"{llm.provider} {h.model}"

    return probe
