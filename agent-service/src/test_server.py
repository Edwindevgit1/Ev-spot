"""The real process: it starts, answers, stops cleanly on a signal and starts again on the same port."""

import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

from src.test.action_world import database_uri

SERVICE = Path(__file__).resolve().parents[1]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.mark.parametrize("stop", [signal.SIGTERM, signal.SIGINT])
def test_stops_cleanly_on_a_signal_and_starts_again(stop):
    port = free_port()
    env = {
        **os.environ,
        "NODE_ENV": "test",
        "LOG_LEVEL": "info",
        "PORT": str(port),
        "MONGODB_URI": database_uri("evspot_agent_server_test"),
        # Nothing listens on port 1: the service starts and runs without either outside system.
        "USER_SERVICE_URL": "http://127.0.0.1:1",
        "STATION_SERVICE_URL": "http://127.0.0.1:1",
        "AUTH_SERVICE_URL": "http://127.0.0.1:1",
        "OLLAMA_URL": "http://127.0.0.1:1",
    }
    for _ in range(2):
        process = subprocess.Popen([sys.executable, "-m", "src.server"], cwd=SERVICE, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            deadline = time.time() + 20
            while True:
                try:
                    assert httpx.get(f"http://127.0.0.1:{port}/health", timeout=1).status_code == 200
                    break
                except httpx.TransportError:
                    assert process.poll() is None and time.time() < deadline, "the service did not start"
                    time.sleep(0.1)
            process.send_signal(stop)
            output, _ = process.communicate(timeout=15)
        finally:
            process.kill()
        assert process.returncode == 0, output
        assert f"{stop.name} received, shutting down" in output
