"""
Builds the agent's indexes (unique, TTL) before traffic is accepted. Only adds missing indexes; never drops one. The unique
indexes are what make duplicate sends and duplicate answers impossible, so they must exist.
"""

import asyncio
from typing import Any

from src.modules.action.models import pending_action

from . import conversation, message, tool_execution


async def ensure_agent_indexes(database: Any) -> None:
    models = (conversation, message, tool_execution, pending_action)
    await asyncio.gather(*[database.db[m.COLLECTION].create_indexes(m.INDEXES) for m in models])
