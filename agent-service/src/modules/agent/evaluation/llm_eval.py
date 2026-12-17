"""What the two real-model evaluations share: the model, the network record and the report file."""

import json
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from src.modules.llm.interfaces.llm_provider import LlmMessage
from src.modules.llm.providers.ollama_provider import OllamaProvider
from src.shared.utils.js import iso

BASE_URL = os.environ.get("OLLAMA_URL") or "http://127.0.0.1:11434"
MODEL = os.environ.get("OLLAMA_MODEL") or "llama3.2:latest"
RESULTS_DIR = Path(__file__).resolve().parents[4] / "evaluation-results"


def record_network(monkeypatch: Any) -> list[str]:
    """Every HTTP request made from here on. An evaluation may only contact Ollama, and never opens a database."""
    fetched: list[str] = []
    send = httpx.AsyncClient.send

    async def recording(self: Any, request: httpx.Request, *args: Any, **kwargs: Any) -> Any:
        fetched.append(str(request.url))
        return await send(self, request, *args, **kwargs)

    def no_database(*_: Any, **__: Any) -> None:
        raise AssertionError("an evaluation must not open a database")

    monkeypatch.setattr(httpx.AsyncClient, "send", recording)
    monkeypatch.setattr("pymongo.AsyncMongoClient.__init__", no_database)
    return fetched


async def ready_model() -> OllamaProvider:
    provider = OllamaProvider(BASE_URL, MODEL, 120_000, num_ctx=8192, max_reply_tokens=300, keep_alive="10m", temperature=0.1)
    health = await provider.health(5000)
    assert health.reachable and health.model_available, f"Ollama at {BASE_URL} must be running with {MODEL} pulled"
    await provider.chat([LlmMessage("user", "hi")])  # load the model once, so the first case's time is not the load
    return provider


def write_report(suffix: str, report: dict[str, Any]) -> Path:
    at = iso(datetime.now(UTC))
    RESULTS_DIR.mkdir(exist_ok=True)
    model = re.sub(r"[^a-z0-9.]+", "_", MODEL, flags=re.I)
    path = RESULTS_DIR / f"{re.sub(r'[:T]', '-', at[:19])}-{model}-{suffix}.json"
    path.write_text(json.dumps({"at": at, "model": MODEL, **report}, indent=2, ensure_ascii=False), encoding="utf-8")
    return path
