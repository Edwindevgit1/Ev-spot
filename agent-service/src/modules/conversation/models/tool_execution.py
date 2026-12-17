"""
Collection `agent_tool_executions`: one document per tool call of a turn (diagnosis only; full results are not stored).

  conversationId, driverId, userMessageId, iteration (0: read without a model call), tool, argsRaw, args,
  normalizations, ok, errorCode, durationMs, resultDigest, expiresAt (TTL), createdAt
"""

from pymongo import ASCENDING, IndexModel

COLLECTION = "agent_tool_executions"
INDEXES = [
    IndexModel([("driverId", ASCENDING), ("conversationId", ASCENDING), ("createdAt", ASCENDING)]),
    IndexModel([("expiresAt", ASCENDING)], expireAfterSeconds=0),
]

# Longest JSON kept for the model's raw arguments. They are untrusted and only kept for diagnosis.
MAX_RAW_ARGS_CHARS = 2000
