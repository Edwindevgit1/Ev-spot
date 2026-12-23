"""Starts the service: `python -m src.server` from agent-service/."""

import asyncio
import signal
import sys

import uvicorn

from src.modules.conversation.models.index import ensure_agent_indexes
from src.shared.config.dependencies import build_dependencies
from src.shared.config.env import load_env
from src.shared.utils.logger import Logger


async def start() -> None:
    env = load_env()
    Logger.configure(env.LOG_LEVEL, env.NODE_ENV)
    deps = build_dependencies(env)
    # Connect first: a service that cannot reach its own database should not accept traffic.
    await deps.database.connect()
    # The unique and TTL indexes must exist before the first turn: they make duplicate sends and answers impossible.
    await ensure_agent_indexes(deps.database)

    # proxy_headers off: which forwarded address to believe is TRUST_PROXY's decision, made in app.py.
    server = uvicorn.Server(
        uvicorn.Config(
            deps.app,
            host="0.0.0.0",
            port=env.PORT,
            log_level="warning",
            access_log=False,
            proxy_headers=False,
            server_header=False,
            timeout_graceful_shutdown=10,
        )
    )
    llm = deps.llm_provider

    async def announce() -> None:
        while not server.started:
            await asyncio.sleep(0.05)
        Logger.info(
            f"listening on http://localhost:{env.PORT} ({env.NODE_ENV})", {"userService": env.USER_SERVICE_URL, "stationService": env.STATION_SERVICE_URL, "llm": f"{llm.provider} {llm.model}"}
        )
        # The model is not needed to start. Without it the service runs, /ready reports it, and chat answers "unavailable".
        h = await llm.health(env.READINESS_TIMEOUT_MS)
        if not h.reachable:
            Logger.warn(f"{llm.provider} is not reachable. The assistant will be unavailable until it is.")
        elif not h.model_available:
            Logger.warn(f"Model {h.model} is not installed. Run: ollama pull {h.model}")

    def note(signum: int, _: object) -> None:
        Logger.info(f"{signal.Signals(signum).name} received, shutting down")

    # uvicorn stops serving on these, then raises the signal again to whoever handled it before. Without a handler of our
    # own, SIGTERM would kill the process there and the connections below would never be closed.
    for wanted in (signal.SIGINT, signal.SIGTERM):
        signal.signal(wanted, note)

    announcing = asyncio.create_task(announce())
    try:
        await server.serve()
    finally:
        announcing.cancel()
        await llm.close()
        await deps.evspot_client.close()
        await deps.auth_client.close()
        await deps.station_health.close()
        await deps.booking_health.close()
        await deps.wallet_health.close()
        await deps.database.disconnect()


def main() -> None:
    try:
        asyncio.run(start())
    except KeyboardInterrupt:
        pass
    except Exception as e:
        Logger.error("Failed to start", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
