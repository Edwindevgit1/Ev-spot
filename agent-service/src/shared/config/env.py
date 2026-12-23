"""The validated environment. A service with a bad environment must not start."""

import os
import sys
from dataclasses import dataclass
from typing import Literal

from dotenv import load_dotenv
from pydantic import BaseModel, Field, HttpUrl, TypeAdapter, ValidationError, field_validator, model_validator

from .trust_proxy import parse_trust_proxy

# Development defaults. Production must set each of these itself: inside a container, localhost is the container.
_DEV_DEFAULTS = {
    "MONGODB_URI": "mongodb://127.0.0.1:27017/evspot_agent",
    "USER_SERVICE_URL": "http://localhost:4004",
    "STATION_SERVICE_URL": "http://localhost:4006",
    "AUTH_SERVICE_URL": "http://localhost:4003",
    "BOOKING_SERVICE_URL": "http://localhost:4007",
    "WALLET_SERVICE_URL": "http://localhost:4009",
    "OLLAMA_URL": "http://localhost:11434",
}
# Matches the station and booking services' development default. Production sets AGENT_SERVICE_KEY on both services.
_DEV_AGENT_SERVICE_KEY = "evspot-development-agent-service-key-not-for-production"
_URL = TypeAdapter(HttpUrl)


class _Schema(BaseModel):
    NODE_ENV: Literal["development", "test", "production"] = "development"
    PORT: int = Field(4002, ge=1, le=65535)
    # The agent's own database: `evspot_agent` (or `evspot_agent_<suffix>`), see db.py. Never the old `evspot`.
    MONGODB_URI: str | None = Field(None, min_length=1)
    # The user service (user-service/): the driver's cars.
    USER_SERVICE_URL: str | None = None
    # The station service (station-service/): a car's nearby chargers, and directions.
    STATION_SERVICE_URL: str | None = None
    # The auth service (auth-service/): says who a session belongs to, through GET /auth/me.
    AUTH_SERVICE_URL: str | None = None
    # The booking service (booking-service/): bookings, walk-ins and charger availability.
    BOOKING_SERVICE_URL: str | None = None
    # The wallet service (wallet-service/): the driver's balance.
    WALLET_SERVICE_URL: str | None = None
    OLLAMA_URL: str | None = None
    OLLAMA_MODEL: str = Field("llama3.2:latest", min_length=1)
    # Set explicitly: Ollama's default context is much smaller than the model's, and overflow is cut silently.
    OLLAMA_NUM_CTX: int = Field(8192, ge=2048, le=131_072)
    OLLAMA_KEEP_ALIVE: str = Field("10m", pattern=r"^(-1|0|[0-9]+[smh])$")
    LLM_MAX_REPLY_TOKENS: int = Field(300, ge=32, le=4096)
    LLM_TEMPERATURE: float = Field(0.1, ge=0, le=1)
    AGENT_MAX_ITERATIONS: int = Field(3, ge=1, le=6)
    AGENT_MAX_TOOL_CALLS: int = Field(4, ge=1, le=8)
    AGENT_HISTORY_MESSAGES: int = Field(8, ge=2, le=30)
    AGENT_TURN_TIMEOUT_MS: int = Field(120_000, ge=10_000, le=600_000)
    AGENT_TURNS_PER_MINUTE: int = Field(10, ge=1, le=60)
    CONVERSATION_RETENTION_DAYS: int = Field(30, ge=1, le=365)
    ACTION_TTL_SECONDS: int = Field(300, ge=60, le=3600)
    LLM_TIMEOUT_MS: int = Field(60_000, ge=1000, le=300_000)
    UPSTREAM_TIMEOUT_MS: int = Field(8000, ge=500, le=60_000)
    READINESS_TIMEOUT_MS: int = Field(3000, ge=200, le=30_000)
    TRUST_PROXY: str | None = None
    AGENT_SERVICE_KEY: str | None = Field(None, min_length=32)
    LOG_LEVEL: Literal["fatal", "error", "warn", "info", "debug", "trace", "silent"] = "info"

    @field_validator("USER_SERVICE_URL", "STATION_SERVICE_URL", "AUTH_SERVICE_URL", "BOOKING_SERVICE_URL", "WALLET_SERVICE_URL", "OLLAMA_URL")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        if v is not None:
            _URL.validate_python(v)
        return v

    @model_validator(mode="after")
    def _rules(self) -> "_Schema":
        problems = []
        if parse_trust_proxy(self.TRUST_PROXY, self.NODE_ENV == "production") is None:
            problems.append("TRUST_PROXY must be a hop count (0-5) or a comma-separated list of IP addresses, CIDR ranges, loopback, linklocal or uniquelocal")
        if self.NODE_ENV == "production":
            problems += [
                f"{k} is required in production"
                for k in ("MONGODB_URI", "USER_SERVICE_URL", "STATION_SERVICE_URL", "AUTH_SERVICE_URL", "BOOKING_SERVICE_URL", "WALLET_SERVICE_URL", "OLLAMA_URL", "AGENT_SERVICE_KEY")
                if not getattr(self, k)
            ]
        if problems:
            raise ValueError("; ".join(problems))
        return self


@dataclass(frozen=True)
class AgentEnv:
    NODE_ENV: str
    PORT: int
    MONGODB_URI: str
    USER_SERVICE_URL: str
    STATION_SERVICE_URL: str
    AUTH_SERVICE_URL: str
    BOOKING_SERVICE_URL: str
    WALLET_SERVICE_URL: str
    OLLAMA_URL: str
    OLLAMA_MODEL: str
    OLLAMA_NUM_CTX: int
    OLLAMA_KEEP_ALIVE: str
    LLM_MAX_REPLY_TOKENS: int
    LLM_TEMPERATURE: float
    AGENT_MAX_ITERATIONS: int
    AGENT_MAX_TOOL_CALLS: int
    AGENT_HISTORY_MESSAGES: int
    AGENT_TURN_TIMEOUT_MS: int
    AGENT_TURNS_PER_MINUTE: int
    CONVERSATION_RETENTION_DAYS: int
    ACTION_TTL_SECONDS: int
    LLM_TIMEOUT_MS: int
    UPSTREAM_TIMEOUT_MS: int
    READINESS_TIMEOUT_MS: int
    AGENT_SERVICE_KEY: str
    LOG_LEVEL: str
    trust_proxy: int | list[str]

    @property
    def is_prod(self) -> bool:
        return self.NODE_ENV == "production"

    @property
    def is_test(self) -> bool:
        return self.NODE_ENV == "test"


def parse_env(source: dict[str, str]) -> AgentEnv:
    """Validates the environment. Raises ValidationError listing every bad variable. Pure, so tests can call it."""
    e = _Schema.model_validate({k: v for k, v in source.items() if k in _Schema.model_fields})
    values = e.model_dump(exclude={"TRUST_PROXY"})
    for key, default in _DEV_DEFAULTS.items():
        values[key] = values[key] or default
    values["USER_SERVICE_URL"] = values["USER_SERVICE_URL"].rstrip("/")
    values["STATION_SERVICE_URL"] = values["STATION_SERVICE_URL"].rstrip("/")
    values["AUTH_SERVICE_URL"] = values["AUTH_SERVICE_URL"].rstrip("/")
    values["BOOKING_SERVICE_URL"] = values["BOOKING_SERVICE_URL"].rstrip("/")
    values["WALLET_SERVICE_URL"] = values["WALLET_SERVICE_URL"].rstrip("/")
    values["OLLAMA_URL"] = values["OLLAMA_URL"].rstrip("/")
    values["AGENT_SERVICE_KEY"] = values["AGENT_SERVICE_KEY"] or _DEV_AGENT_SERVICE_KEY
    return AgentEnv(**values, trust_proxy=parse_trust_proxy(e.TRUST_PROXY, e.NODE_ENV == "production"))  # type: ignore[arg-type]


def load_env() -> AgentEnv:
    load_dotenv(".env")  # the environment wins over the file
    try:
        return parse_env(dict(os.environ))
    except ValidationError as error:
        # Never print the values: a URI or key may hold a secret.
        print("Invalid environment:", [f"{'.'.join(map(str, i['loc'])) or 'environment'}: {i['msg']}" for i in error.errors()], file=sys.stderr)
        sys.exit(1)
