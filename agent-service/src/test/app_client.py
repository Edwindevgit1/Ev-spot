"""Calls an app in process over ASGI, as if from 127.0.0.1."""

from typing import Any

import httpx


def client_of(app: Any) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50000)), base_url="http://agent.test", timeout=30)


class Ready:
    async def check(self) -> dict[str, Any]:
        return {"ready": True, "checks": {}}
