import pytest

from src.shared.config.db import assert_agent_database


@pytest.mark.parametrize(
    "uri",
    ["mongodb://127.0.0.1:27017/evspot_agent", "mongodb://u:p@mongo:27017/evspot_agent?authSource=admin", "mongodb://a:1,b:2/evspot_agent_test", "mongodb+srv://c.example.net/evspot_agent"],
)
def test_accepts_the_agents_own_database(uri):
    assert assert_agent_database(uri).startswith("evspot_agent")


@pytest.mark.parametrize(
    "uri",
    [
        "mongodb://127.0.0.1:27017/evspot",
        "mongodb://127.0.0.1:27017",
        "mongodb://127.0.0.1:27017/?retryWrites=true",
        "mongodb://127.0.0.1:27017/evspot_agentx",
        "mongodb://127.0.0.1:27017/evspot_e2e_test",
    ],
)
def test_refuses_any_other(uri):
    with pytest.raises(ValueError, match="Refusing to use database"):
        assert_agent_database(uri)


def test_never_repeats_the_uri():
    with pytest.raises(ValueError) as error:
        assert_agent_database("mongodb://admin:hunter2@db:27017/evspot")
    assert "hunter2" not in str(error.value)
    with pytest.raises(ValueError, match="not a valid mongodb"):
        assert_agent_database("not a uri")
