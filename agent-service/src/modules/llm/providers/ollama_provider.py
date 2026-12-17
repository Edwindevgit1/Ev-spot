"""
Ollama through its HTTP API (/api/chat with tools, /api/tags). A plain client: two endpoints, easy to test and replace,
and it keeps the model's tool arguments exactly as sent, for the agent's own strict validation.
"""

import asyncio
import json
from typing import Any

import httpx
from pydantic import ValidationError

from src.shared.middlewares.validate_middleware import Int, Lenient
from src.shared.utils.js import js_round

from ..interfaces.llm_provider import LlmChatResponse, LlmError, LlmHealth, LlmMessage, LlmToolCall


class _Model(Lenient):
    name: str
    model: str = None  # type: ignore[assignment]


class _Tags(Lenient):
    models: list[_Model]


class _Function(Lenient):
    name: str
    arguments: Any = None


class _ToolCall(Lenient):
    function: _Function


class _Message(Lenient):
    role: str
    content: str = ""
    tool_calls: list[_ToolCall] = None  # type: ignore[assignment]


class _Chat(Lenient):
    model: str
    message: _Message
    done_reason: str = None  # type: ignore[assignment]
    prompt_eval_count: Int = None  # type: ignore[assignment]
    eval_count: Int = None  # type: ignore[assignment]
    total_duration: float = None  # type: ignore[assignment]


def _same_model(a: str, b: str) -> bool:
    """ "llama3.2" and "llama3.2:latest" name the same model in Ollama."""
    return (a if ":" in a else f"{a}:latest") == (b if ":" in b else f"{b}:latest")


def _parse_arguments(raw: Any) -> Any:
    """Some models send the arguments as a JSON string: that is parsed, anything else kept as is."""
    if not isinstance(raw, str):
        return raw
    try:
        return json.loads(raw)
    except ValueError:
        return raw


def _to_ollama(m: LlmMessage) -> dict[str, Any]:
    out: dict[str, Any] = {"role": m.role, "content": m.content}
    if m.tool_calls:
        out["tool_calls"] = [{"function": {"name": c.name, "arguments": c.arguments}} for c in m.tool_calls]
    if m.tool_name:
        out["tool_name"] = m.tool_name
    return out


class OllamaProvider:
    provider = "ollama"

    def __init__(
        self,
        base_url: str,
        model: str,
        timeout_ms: int,
        num_ctx: int | None = None,
        max_reply_tokens: int | None = None,
        keep_alive: str | None = None,
        temperature: float | None = None,
        http: httpx.AsyncClient | None = None,
    ):
        self.model = model
        self._base_url = base_url.rstrip("/")
        self._timeout_ms = timeout_ms
        # Set explicitly: Ollama's default is far below what the model supports, and overflow is cut silently.
        self._num_ctx = num_ctx
        self._max_reply_tokens = max_reply_tokens
        self._keep_alive = keep_alive
        self._temperature = temperature
        self._http = http or httpx.AsyncClient(follow_redirects=False, trust_env=False)

    async def close(self) -> None:
        await self._http.aclose()

    async def chat(self, messages: list[LlmMessage], tools: list[dict[str, Any]] | None = None, temperature: float | None = None, timeout_ms: int | None = None) -> LlmChatResponse:
        options: dict[str, Any] = {"temperature": temperature if temperature is not None else self._temperature if self._temperature is not None else 0.1}
        if self._num_ctx:
            options["num_ctx"] = self._num_ctx
        if self._max_reply_tokens:
            options["num_predict"] = self._max_reply_tokens
        body: dict[str, Any] = {"model": self.model, "stream": False, "messages": [_to_ollama(m) for m in messages], "options": options}
        if tools:
            body["tools"] = [{"type": "function", "function": t} for t in tools]
        if self._keep_alive:
            # Ollama reads a bare "0" or "-1" only as a number.
            body["keep_alive"] = int(self._keep_alive) if self._keep_alive in ("0", "-1") else self._keep_alive

        limit = (timeout_ms if timeout_ms is not None else self._timeout_ms) / 1000
        try:
            async with asyncio.timeout(limit):
                res = await self._http.post(f"{self._base_url}/api/chat", json=body, headers={"accept": "application/json"}, timeout=limit)
        except (TimeoutError, httpx.TimeoutException):
            raise LlmError("timeout", "The model took too long to answer.") from None
        except httpx.HTTPError:
            raise LlmError("unavailable", "The model server could not be reached.") from None

        try:
            payload = res.json()
        except ValueError:
            raise LlmError("bad_response", "The model server sent an unreadable answer.") from None
        # 404 here means the model is not pulled; any other failure is the server's.
        if not res.is_success:
            raise LlmError("unavailable" if res.status_code == 404 else "bad_response", f"The model server answered {res.status_code}.")
        try:
            parsed = _Chat.model_validate(payload)
        except ValidationError:
            raise LlmError("bad_response", "The model server sent an unexpected answer.") from None
        calls = [LlmToolCall(c.function.name, _parse_arguments(c.function.arguments)) for c in parsed.message.tool_calls or []]
        return LlmChatResponse(
            content=parsed.message.content,
            tool_calls=calls,
            model=parsed.model,
            truncated=parsed.done_reason == "length",
            done_reason=parsed.done_reason,
            prompt_tokens=parsed.prompt_eval_count,
            reply_tokens=parsed.eval_count,
            total_ms=js_round(parsed.total_duration / 1e6) if parsed.total_duration is not None else None,
        )

    async def health(self, timeout_ms: int) -> LlmHealth:
        """Never raises: reports whether the provider and the model can be used."""
        down = LlmHealth(False, False, self.model)
        try:
            res = await self._http.get(f"{self._base_url}/api/tags", headers={"accept": "application/json"}, timeout=timeout_ms / 1000)
            if not res.is_success:
                return down
            tags = _Tags.model_validate(res.json())
        except Exception:
            return down
        available = any(_same_model(m.name, self.model) or (m.model is not None and _same_model(m.model, self.model)) for m in tags.models)
        return LlmHealth(True, available, self.model)
