"""The agent's MongoDB connection. Connects only to the agent's own database; the old server's data is in `evspot`."""

from typing import Any
from urllib.parse import unquote

from pymongo import AsyncMongoClient

from src.shared.utils.js import rx
from src.shared.utils.logger import Logger

AGENT_DATABASE = "evspot_agent"

# mongodb://[user:pass@]host1[:port][,host2...][/database][?options]
_MONGO_URI = rx(r"^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)(?:\/([^?]*))?", "")


def assert_agent_database(uri: str) -> str:
    """
    The database name in a MongoDB URI, checked to be the agent's own: `evspot_agent` or `evspot_agent_<suffix>`.
    The error never repeats the URI, which may hold a password.
    """
    match = _MONGO_URI.search(uri)
    if not match:
        raise ValueError("MONGODB_URI is not a valid mongodb:// URI.")
    name = unquote(match[2] or "")
    if name != AGENT_DATABASE and not name.startswith(f"{AGENT_DATABASE}_"):
        raise ValueError(f'Refusing to use database "{name or "(none)"}". The agent service may only use "{AGENT_DATABASE}" or "{AGENT_DATABASE}_<suffix>".')
    return name


class AgentDatabase:
    def __init__(self, uri: str):
        self._uri = uri
        self._client: AsyncMongoClient | None = None
        self._db: Any = None

    @property
    def db(self) -> Any:
        if self._db is None:
            raise RuntimeError("MongoDB is not connected.")
        return self._db

    async def connect(self) -> None:
        name = assert_agent_database(self._uri)
        self._client = AsyncMongoClient(self._uri, serverSelectionTimeoutMS=10_000, tz_aware=True)
        await self._client.admin.command("ping")
        self._db = self._client[name]
        Logger.info(f"MongoDB connected ({name})")

    async def disconnect(self) -> None:
        if self._client is not None:
            await self._client.close()
            self._client = self._db = None

    async def ping(self) -> bool:
        """True when the connection is open and the server answers a ping."""
        if self._client is None:
            return False
        await self._client.admin.command("ping")
        return True
