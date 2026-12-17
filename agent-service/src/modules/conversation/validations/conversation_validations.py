"""Request schemas. One driver turn is strict: nothing else is accepted, and nothing here says who the driver is."""

from typing import Literal

from pydantic import Field, field_validator

from src.modules.agent.context.agent_context import AgentContext
from src.shared.middlewares.validate_middleware import ObjectIdStr, Request, Strict
from src.shared.utils.js import rx

MAX_MESSAGE_CHARS = 1000
_CLIENT_ID = rx(r"^[A-Za-z0-9-]{8,64}$", "")


class _IdParams(Request):
    id: ObjectIdStr


class _Empty(Strict):
    pass


class _ListQuery(Request):
    limit: int = Field(20, ge=1, le=50)  # a query string: the number arrives as text


class _PageQuery(Request):
    before: ObjectIdStr = None  # type: ignore[assignment]


class _MessageBody(Strict):
    text: str
    inputMode: Literal["text", "voice"] = "text"
    clientMessageId: str  # the client's id for this send. Sending it again never creates a second message or answer
    context: AgentContext = Field(default_factory=AgentContext)

    @field_validator("text")
    @classmethod
    def _text(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Type a message.")
        if len(v) > MAX_MESSAGE_CHARS:
            raise ValueError(f"Keep it under {MAX_MESSAGE_CHARS} characters.")
        return v

    @field_validator("clientMessageId")
    @classmethod
    def _client_id(cls, v: str) -> str:
        if not _CLIENT_ID.search(v):
            raise ValueError("clientMessageId must be 8-64 letters, digits or dashes.")
        return v


class _SelectBody(Strict):
    stationId: ObjectIdStr


class CreateConversationRequest(Request):
    body: _Empty | None = None


class ListConversationsRequest(Request):
    query: _ListQuery = Field(default_factory=lambda: _ListQuery.model_validate({}))


class GetConversationRequest(Request):
    params: _IdParams
    query: _PageQuery = Field(default_factory=_PageQuery)


class DeleteConversationRequest(Request):
    params: _IdParams


class PostMessageRequest(Request):
    params: _IdParams
    body: _MessageBody


class SelectStationRequest(Request):
    params: _IdParams
    body: _SelectBody
