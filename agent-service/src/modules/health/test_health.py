"""Health and readiness over HTTP, with the real agent database (a throwaway one) and stub EV Spot and Ollama servers."""

import os
import time

import pytest

from src.app import AppDependencies, create_app
from src.modules.auth.services.driver_auth_service import DriverAuthService
from src.modules.evspot.evspot_client import EvSpotClient
from src.modules.health.services.probes import database_probe, evspot_probe, llm_probe
from src.modules.health.services.readiness_service import ReadinessService
from src.modules.llm.providers.ollama_provider import OllamaProvider
from src.shared.config.db import AgentDatabase
from src.test.app_client import client_of
from src.test.fakes import Log
from src.test.stub_server import StubReply, StubServer
from src.test.test_database import assert_test_database

URI = os.environ.get("MONGODB_TEST_URI") or "mongodb://127.0.0.1:27018/evspot_agent_test"


@pytest.fixture
async def world():
    assert_test_database(URI)
    database = AgentDatabase(URI)
    await database.connect()
    evspot = StubServer(lambda r: StubReply(200, {"success": True, "message": "EV Spot server is live", "data": {"status": "ok"}}) if r.path == "/health" else StubReply(404))
    ollama = StubServer(lambda r: StubReply(200, {"models": [{"name": "nomic-embed-text:latest"}, {"name": "llama3.2:latest"}]}) if r.path == "/api/tags" else StubReply(404))
    client = EvSpotClient(evspot.url, 1000)
    llm = OllamaProvider(ollama.url, "llama3.2:latest", 1000)
    readiness = ReadinessService({"database": database_probe(database), "evspotApi": evspot_probe(client), "llm": llm_probe(llm)}, 800)
    app = create_app(AppDependencies(driver_auth=DriverAuthService(client, Log()), readiness=readiness, conversations=None, turns_per_minute=10, trust_proxy=0, rate_limits=False))
    async with client_of(app) as http:
        yield http, evspot, ollama, database
    await database.disconnect()
    evspot.close()
    ollama.close()


async def test_is_the_agents_own_throwaway_database(world):
    assert world[3].db.name == assert_test_database(URI)


async def test_refuses_to_connect_to_evspots_database():
    with pytest.raises(ValueError, match='Refusing to use database "evspot"'):
        await AgentDatabase("mongodb://127.0.0.1:27018/evspot").connect()


async def test_health_answers_without_checking_any_dependency(world):
    http, evspot, ollama, _ = world
    evspot.handle = ollama.handle = lambda _: StubReply(500)
    res = await http.get("/health")
    assert res.status_code == 200
    assert res.json() == {"success": True, "message": "EV Spot agent service is live", "data": {"service": "ev-spot-agent", "status": "ok"}}


async def test_ready_when_everything_is_up(world):
    res = await world[0].get("/ready")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["status"] == "ready"
    assert data["checks"]["database"]["status"] == "up" and data["checks"]["evspotApi"]["status"] == "up"
    assert (data["checks"]["llm"]["status"], data["checks"]["llm"]["detail"]) == ("up", "ollama llama3.2:latest")


async def test_503_when_the_model_is_not_pulled(world):
    http, _, ollama, _ = world
    ollama.handle = lambda _: StubReply(200, {"models": [{"name": "nomic-embed-text:latest"}]})
    res = await http.get("/ready")
    assert (res.status_code, res.json()["code"]) == (503, "NOT_READY")
    checks = res.json()["data"]["checks"]
    assert (checks["llm"]["status"], checks["llm"]["detail"]) == ("down", "model llama3.2:latest is not installed")
    assert checks["database"]["status"] == "up"


async def test_503_when_ollama_hangs_within_the_readiness_timeout(world):
    http, _, ollama, _ = world
    ollama.handle = lambda _: StubReply(200, {"models": []}, delay_ms=3000)
    started = time.monotonic()
    res = await http.get("/ready")
    assert res.status_code == 503 and res.json()["data"]["checks"]["llm"]["status"] == "down"
    assert time.monotonic() - started < 2.5


async def test_503_when_evspot_is_failing_without_revealing_where_it_is(world):
    http, evspot, _, _ = world
    evspot.handle = lambda _: StubReply(502, raw="<html>bad gateway</html>")
    res = await http.get("/ready")
    assert res.status_code == 503 and res.json()["data"]["checks"]["evspotApi"]["status"] == "down"
    assert "127.0.0.1" not in res.text
