"""An EvSpotApi over the real client, with the network replaced by one function."""

from collections.abc import Callable
from typing import Any

import httpx

from src.modules.auth.session.upstream_credentials import UpstreamCredentials
from src.modules.evspot.evspot_api import EvSpotApi
from src.modules.evspot.evspot_client import EvSpotClient

from .stub_server import DRIVER_ID, TOKEN

CREDS = UpstreamCredentials(DRIVER_ID, TOKEN)
AGENT_KEY = "k" * 40


def envelope(data: Any, status: int = 200) -> httpx.Response:
    return httpx.Response(status, json={"success": True, "message": "ok", "data": data})


def client_answering(answer: Callable[[httpx.Request], httpx.Response] | Exception | httpx.Response, timeout_ms: int = 1000) -> tuple[EvSpotClient, list[httpx.Request]]:
    sent: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        if isinstance(answer, Exception):
            raise answer
        return answer(request) if callable(answer) else answer

    return EvSpotClient("http://evspot.test", timeout_ms, AGENT_KEY, httpx.AsyncClient(transport=httpx.MockTransport(handle))), sent


def api_answering(answer: Callable[[httpx.Request], httpx.Response] | Exception | httpx.Response) -> tuple[EvSpotApi, list[httpx.Request]]:
    client, sent = client_answering(answer)
    return EvSpotApi(client), sent


def api_returning(data: Any) -> tuple[EvSpotApi, list[httpx.Request]]:
    return api_answering(envelope(data))
