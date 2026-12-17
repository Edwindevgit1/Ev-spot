"""
The agent's view of a language model. The agent's logic depends only on this interface, so another provider can be added
as a new class without changing the agent.
"""

from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass
class LlmToolCall:
    """A tool call the model asked for. Only a request: the agent validates and decides whether to run it."""

    name: str
    arguments: Any  # untrusted: always validated against the tool's schema before use


@dataclass
class LlmMessage:
    role: str  # "system" | "user" | "assistant" | "tool"
    content: str
    tool_calls: list[LlmToolCall] = field(default_factory=list)
    tool_name: str | None = None


@dataclass
class LlmChatResponse:
    content: str
    tool_calls: list[LlmToolCall]
    model: str
    truncated: bool  # stopped at the length limit: incomplete, never shown as an answer
    done_reason: str | None = None
    prompt_tokens: int | None = None
    reply_tokens: int | None = None
    total_ms: int | None = None


@dataclass
class LlmHealth:
    reachable: bool
    model_available: bool
    model: str


class LlmError(Exception):
    """The model could not be used. kind: "unavailable" | "timeout" | "bad_response"."""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


class ILlmProvider(Protocol):
    provider: str
    model: str

    async def chat(self, messages: list[LlmMessage], tools: list[dict[str, Any]] | None = None, temperature: float | None = None, timeout_ms: int | None = None) -> LlmChatResponse: ...

    async def health(self, timeout_ms: int) -> LlmHealth: ...
