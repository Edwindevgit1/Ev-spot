"""
Collection `agent_conversations`, in the agent's own database.

  driverId      the verified driver. Every query is scoped by it
  status        "active" | "closed" (reached the message limit: readable, but the driver starts a new one)
  title
  state         what the conversation refers to, ids and display names only:
                lastResults [{position, stationId, name}], lastResultsAt, selectedStation, lastSlots, pendingSlots
  turnLock      {requestId, until}: held by the one request running a turn. Expires on its own if that request dies
  messageCount, lastMessageAt, expiresAt (TTL), createdAt, updatedAt
"""

from pymongo import ASCENDING, DESCENDING, IndexModel

COLLECTION = "agent_conversations"
INDEXES = [
    IndexModel([("driverId", ASCENDING), ("lastMessageAt", DESCENDING)]),
    IndexModel([("expiresAt", ASCENDING)], expireAfterSeconds=0),
]
