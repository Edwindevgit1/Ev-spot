import pytest
from pydantic import ValidationError

from src.shared.config.env import parse_env

PROD = {
    "NODE_ENV": "production",
    "MONGODB_URI": "mongodb://mongo:27017/evspot_agent",
    "USER_SERVICE_URL": "http://user:4004",
    "STATION_SERVICE_URL": "http://station:4006/",
    "AUTH_SERVICE_URL": "http://auth:4003/",
    "BOOKING_SERVICE_URL": "http://booking:4007/",
    "WALLET_SERVICE_URL": "http://wallet:4009/",
    "OLLAMA_URL": "http://ollama:11434",
}


def test_local_defaults_outside_production():
    e = parse_env({"NODE_ENV": "development"})
    assert (e.PORT, e.MONGODB_URI, e.USER_SERVICE_URL) == (4002, "mongodb://127.0.0.1:27017/evspot_agent", "http://localhost:4004")
    assert e.STATION_SERVICE_URL == "http://localhost:4006"
    assert (e.OLLAMA_URL, e.OLLAMA_MODEL, e.trust_proxy) == ("http://localhost:11434", "llama3.2:latest", 0)
    assert e.AGENT_SERVICE_KEY == "evspot-development-agent-service-key-not-for-production"
    assert e.BOOKING_SERVICE_URL == "http://localhost:4007"
    assert e.WALLET_SERVICE_URL == "http://localhost:4009"


def test_production_has_no_localhost_fallbacks():
    with pytest.raises(ValidationError, match="MONGODB_URI is required in production"):
        parse_env({"NODE_ENV": "production"})
    with pytest.raises(ValidationError, match="USER_SERVICE_URL is required"):
        parse_env({"NODE_ENV": "production", "MONGODB_URI": "mongodb://mongo:27017/evspot_agent"})


def test_a_complete_production_environment():
    e = parse_env({**PROD, "USER_SERVICE_URL": "http://user:4004/", "AGENT_SERVICE_KEY": "p" * 40})
    assert e.is_prod and e.USER_SERVICE_URL == "http://user:4004" and e.STATION_SERVICE_URL == "http://station:4006" and e.trust_proxy == 1 and e.AGENT_SERVICE_KEY == "p" * 40


def test_the_agent_key_and_exact_proxies():
    with pytest.raises(ValidationError, match="AGENT_SERVICE_KEY is required in production"):
        parse_env(PROD)
    with pytest.raises(ValidationError, match="at least 32"):
        parse_env({**PROD, "AGENT_SERVICE_KEY": "short"})
    assert parse_env({**PROD, "AGENT_SERVICE_KEY": "p" * 40, "TRUST_PROXY": "10.0.0.5,loopback"}).trust_proxy == ["10.0.0.5", "loopback"]
    with pytest.raises(ValidationError, match="TRUST_PROXY"):
        parse_env({"TRUST_PROXY": "*"})


@pytest.mark.parametrize(("key", "value"), [("STATION_SERVICE_URL", "not a url"), ("PORT", "99999"), ("LLM_TIMEOUT_MS", "5")])
def test_rejects_malformed_values(key, value):
    with pytest.raises(ValidationError):
        parse_env({key: value})


def test_model_and_agent_defaults():
    e = parse_env({})
    assert (e.OLLAMA_NUM_CTX, e.OLLAMA_KEEP_ALIVE, e.LLM_MAX_REPLY_TOKENS, e.LLM_TEMPERATURE) == (8192, "10m", 300, 0.1)
    limits = (e.AGENT_MAX_ITERATIONS, e.AGENT_MAX_TOOL_CALLS, e.AGENT_HISTORY_MESSAGES, e.AGENT_TURN_TIMEOUT_MS, e.AGENT_TURNS_PER_MINUTE, e.CONVERSATION_RETENTION_DAYS)
    assert limits == (3, 4, 8, 120_000, 10, 30)


@pytest.mark.parametrize(
    ("key", "value"),
    [("OLLAMA_NUM_CTX", "512"), ("OLLAMA_KEEP_ALIVE", "forever"), ("LLM_TEMPERATURE", "2"), ("AGENT_MAX_ITERATIONS", "0"), ("AGENT_MAX_TOOL_CALLS", "50"), ("CONVERSATION_RETENTION_DAYS", "0")],
)
def test_refuses_out_of_range(key, value):
    with pytest.raises(ValidationError):
        parse_env({key: value})


def test_the_auth_service_has_its_own_address() -> None:
    assert parse_env({}).AUTH_SERVICE_URL == "http://localhost:4003"
    assert parse_env({**PROD, "AGENT_SERVICE_KEY": "p" * 40}).AUTH_SERVICE_URL == "http://auth:4003"
    with pytest.raises(ValidationError, match="AUTH_SERVICE_URL is required"):
        parse_env({k: v for k, v in {**PROD, "AGENT_SERVICE_KEY": "p" * 40}.items() if k != "AUTH_SERVICE_URL"})
