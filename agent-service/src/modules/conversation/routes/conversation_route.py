"""/conversations. Behind the driver guards. `turn_limit` caps chat turns per driver (each costs model time)."""

from typing import Any

from src.shared.middlewares.pipeline import Route, Router

from ..controllers.conversation_controller import ConversationController
from ..validations.conversation_validations import (
    CreateConversationRequest,
    DeleteConversationRequest,
    GetConversationRequest,
    ListConversationsRequest,
    PostMessageRequest,
    SelectStationRequest,
)


def create_conversation_router(service: Any, turn_limit: Any) -> Router:
    c = ConversationController(service)
    return [
        Route("POST", "/", c.create, CreateConversationRequest),
        Route("GET", "/", c.list, ListConversationsRequest),
        Route("GET", "/{id}", c.get, GetConversationRequest),
        Route("DELETE", "/{id}", c.remove, DeleteConversationRequest),
        Route("POST", "/{id}/messages", c.post_message, PostMessageRequest, turn_limit),
        Route("POST", "/{id}/select-station", c.select_station, SelectStationRequest),
    ]
