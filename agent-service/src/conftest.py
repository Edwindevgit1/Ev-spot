"""
Runs before every test. Gives a safe test environment and marks the tests by the same split as the file names:
  test_*_unit.py  logic with fakes. No database, no network beyond local stubs.
  test_*_llm.py   opt-in evaluation against the real installed model (RUN_LLM_EVAL=1). Never part of the normal run.
  test_*.py       integration: the real app over HTTP, stub EV Spot and Ollama servers, and a throwaway MongoDB
                  (mongodb://127.0.0.1:27018/evspot_agent_test by default). Only a local evspot_agent_*_test is opened.
"""

import os

import pytest

os.environ["NODE_ENV"] = "test"
os.environ.setdefault("LOG_LEVEL", "silent")


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    for item in items:
        name = item.path.name
        if name.endswith("_llm.py"):
            item.add_marker(pytest.mark.llm)
            if os.environ.get("RUN_LLM_EVAL") != "1":
                item.add_marker(pytest.mark.skip(reason="set RUN_LLM_EVAL=1 to run against the real model"))
        elif not name.endswith("_unit.py"):
            item.add_marker(pytest.mark.integration)


@pytest.fixture(autouse=True)
def _quiet_logs():
    from src.shared.utils.logger import Logger

    Logger.configure(os.environ["LOG_LEVEL"], "test")
    yield
