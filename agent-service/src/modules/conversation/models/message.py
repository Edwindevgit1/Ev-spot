"""
Collection `agent_messages`.

  conversationId, driverId, role ("user" | "assistant"), text
  user messages:      inputMode, clientMessageId (repeating it never creates a second message), status
                      ("processing" | "answered" | "failed")
  assistant messages: replyToMessageId (one answer per question), cards, meta
  requestId, expiresAt (TTL), createdAt
"""

from pymongo import ASCENDING, IndexModel

COLLECTION = "agent_messages"
INDEXES = [
    IndexModel([("driverId", ASCENDING), ("conversationId", ASCENDING), ("createdAt", ASCENDING)]),
    # A repeated send (same clientMessageId) is the same message, even when two arrive at once.
    IndexModel([("conversationId", ASCENDING), ("clientMessageId", ASCENDING)], unique=True, partialFilterExpression={"clientMessageId": {"$type": "string"}}),
    # One answer per user message, even if two requests race to answer it.
    IndexModel([("conversationId", ASCENDING), ("replyToMessageId", ASCENDING)], unique=True, partialFilterExpression={"replyToMessageId": {"$type": "objectId"}}),
    IndexModel([("expiresAt", ASCENDING)], expireAfterSeconds=0),
]
