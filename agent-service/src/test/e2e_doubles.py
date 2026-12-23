"""
The two outside systems of the agent service, replaced for the Playwright end-to-end tests (../e2e). Started by Playwright;
not part of the service. The agent service itself runs unchanged (python -m src.server) and is pointed at these:

  Model    http://localhost:4104  speaks the Ollama HTTP API (/api/tags, /api/chat). It answers from a script that each test
                                  sets (a tool call, or one sentence); with no script it says one fixed greeting.
  EV Spot  http://localhost:4103  a transparent proxy to the real user (4107), station (4109), booking (4110) and wallet
                                  (4112) services, split by path as the gateway splits them. A test can ask it to answer
                                  the next POST /bookings late (hold) or not at all (lose: the booking service makes the
                                  booking, then the connection is cut before the answer reaches the agent).

Test-only control routes, on the proxy port, under /__doubles (never a path of the EV Spot API):
  GET  /__doubles/health
  POST /__doubles/llm             {steps}          append to the model's script
  POST /__doubles/booking-fault   {mode: "lose" | "hold", ms?}   applies to the next POST /bookings only
  GET  /__doubles/bookings-posted                  how many POST /bookings reached the booking service
  POST /__doubles/walk-in-fault   {mode, ms?}      the same, for the next POST /walk-ins only
  GET  /__doubles/walk-ins-posted
  GET  /__doubles/slots-asked                      the query of every GET /bookings/slots sent to the booking service
  POST /__doubles/walk-ins-offline {offline}       while true, POST /walk-ins is cut before it reaches the booking service
  POST /__doubles/age-actions     {minutes}        move every open request's approval deadline into the past
  POST /__doubles/reset                            clear the script, faults, counts, and the agent's test database
"""

import http.client
import json
import os
import signal
import socket
import sys
import threading
import time
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qsl, urlsplit

from pymongo import MongoClient

from src.shared.constants.routes import BOOKING_SERVICE_PATHS, WALLET_SERVICE_PATHS, is_station_path
from src.test.test_database import assert_test_database

USER = urlsplit(os.environ.get("E2E_USER_URL") or "http://localhost:4107")
STATION = urlsplit(os.environ.get("E2E_STATION_URL") or "http://localhost:4109")
BOOKING = urlsplit(os.environ.get("E2E_BOOKING_URL") or "http://localhost:4110")
WALLET = urlsplit(os.environ.get("E2E_WALLET_URL") or "http://localhost:4112")
PROXY_PORT = int(os.environ.get("E2E_EVSPOT_PROXY_PORT") or 4103)
LLM_PORT = int(os.environ.get("E2E_LLM_PORT") or 4104)
AGENT_DB = os.environ.get("E2E_AGENT_MONGODB_URI") or "mongodb://127.0.0.1:27018/evspot_agent_e2e_test"
MODEL = "llama3.2:latest"
# E2E_DOUBLES_LOG=1: one line per proxied request (method, path, status, time), for finding a stalled request.
LOG = os.environ.get("E2E_DOUBLES_LOG") == "1"


class State:
    def reset(self) -> None:
        self.script: list[dict[str, Any]] = []
        self.booking_fault: dict[str, Any] | None = None
        self.walk_in_fault: dict[str, Any] | None = None
        self.bookings_posted = 0
        self.walk_ins_posted = 0
        self.walk_ins_offline = False
        self.slots_asked: list[dict[str, str]] = []


state = State()
state.reset()
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        pass

    def body(self) -> bytes:
        return self.rfile.read(int(self.headers.get("content-length") or 0))

    def json(self, status: int, body: Any) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def cut(self) -> None:
        """Drops the connection without an answer."""
        self.close_connection = True
        self.connection.shutdown(socket.SHUT_RDWR)


class Model(Handler):
    def do_GET(self) -> None:
        if self.path == "/api/tags":
            return self.json(200, {"models": [{"name": MODEL, "model": MODEL}]})
        self.json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if self.path != "/api/chat":
            return self.json(404, {"error": "not found"})
        self.body()
        with lock:
            step = state.script.pop(0) if state.script else {"say": "Hello! How can I help?"}
        if "tool" in step:
            message = {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": step["tool"], "arguments": step.get("args") or {}}}]}
        else:
            message = {"role": "assistant", "content": step["say"]}
        self.json(200, {"model": MODEL, "message": message, "done": True, "done_reason": "stop", "prompt_eval_count": 100, "eval_count": 10})


def agent_database() -> Any:
    global _client
    if _client is None:
        _client = MongoClient(AGENT_DB, tz_aware=True)
    return _client.get_default_database()


_client: Any = None


def control(path: str, body: dict[str, Any]) -> tuple[int, Any]:
    if path == "/__doubles/health":
        return 200, {"ok": True}
    if path == "/__doubles/llm":
        state.script.extend(body["steps"])
        return 200, {"queued": len(state.script)}
    if path in ("/__doubles/booking-fault", "/__doubles/walk-in-fault"):
        fault = {"mode": body["mode"], "ms": float(body.get("ms") or 0)} if body.get("mode") else None
        setattr(state, "booking_fault" if "booking" in path else "walk_in_fault", fault)
        return 200, {"fault": fault}
    if path == "/__doubles/bookings-posted":
        return 200, {"count": state.bookings_posted}
    if path == "/__doubles/walk-ins-posted":
        return 200, {"count": state.walk_ins_posted}
    if path == "/__doubles/slots-asked":
        return 200, {"asked": state.slots_asked}
    if path == "/__doubles/walk-ins-offline":
        state.walk_ins_offline = body.get("offline") is True
        return 200, {"walkInsOffline": state.walk_ins_offline}
    if path == "/__doubles/age-actions":
        actions = agent_database()["agent_pending_actions"]
        # Requests still waiting for the driver, or with an unknown outcome. Nothing else about them changes.
        waiting = list(actions.find({"status": {"$in": ["proposed", "outcome_unknown"]}}))
        for p in waiting:
            actions.update_one({"_id": p["_id"]}, {"$set": {"expiresAt": p["expiresAt"] - timedelta(minutes=float(body.get("minutes") or 0))}})
        return 200, {"aged": len(waiting)}
    if path == "/__doubles/reset":
        state.reset()
        # Documents only: the agent service made its indexes when it started, and they must stay.
        database = agent_database()
        for name in database.list_collection_names():
            database[name].delete_many({})
        return 200, {"ok": True}
    return 404, {"error": "unknown control route"}


_HOP = {"connection", "keep-alive", "transfer-encoding", "content-length", "host"}


class Proxy(Handler):
    def do_GET(self) -> None:
        self.forward()

    do_POST = do_PUT = do_PATCH = do_DELETE = do_GET

    def forward(self) -> None:
        path = self.path.split("?")[0]
        body = self.body()
        if path.startswith("/__doubles/"):
            try:
                return self.json(*control(path, json.loads(body or b"{}") if self.command == "POST" else {}))
            except Exception as e:  # reported to the test that asked
                return self.json(500, {"error": str(e)})
        if self.command == "GET" and path == "/bookings/slots":
            state.slots_asked.append(dict(parse_qsl(urlsplit(self.path).query)))
        started = time.monotonic()
        booking = self.command == "POST" and path == "/bookings"
        walk_in = self.command == "POST" and path == "/walk-ins"
        if walk_in and state.walk_ins_offline:
            return self.cut()
        with lock:
            fault = None
            if booking:
                state.bookings_posted += 1
                fault, state.booking_fault = state.booking_fault, None  # a fault applies to one request only
            if walk_in:
                state.walk_ins_posted += 1
                fault, state.walk_in_fault = state.walk_in_fault, None
        headers = {k: v for k, v in self.headers.items() if k.lower() not in _HOP}
        try:
            services = ((BOOKING_SERVICE_PATHS, BOOKING), (WALLET_SERVICE_PATHS, WALLET))
            target = next((url for paths, url in services if any(path == p or path.startswith(f"{p}/") for p in paths)), STATION if is_station_path(path) else USER)
            upstream = http.client.HTTPConnection(target.hostname or "localhost", target.port, timeout=60)
            upstream.request(self.command, self.path, body=body, headers={**headers, "content-length": str(len(body))})
            up = upstream.getresponse()
            data = up.read()
        except OSError:
            return self.json(502, {"success": False, "message": "E2E proxy could not reach the API"})
        if fault and fault["mode"] == "lose":
            return self.cut()  # the booking service has made the booking; its answer never reaches the agent
        if fault and fault["mode"] == "hold":
            time.sleep(fault["ms"] / 1000)
        try:
            self.send_response(up.status)
            for k, v in up.getheaders():
                if k.lower() not in _HOP | {"date", "server"}:
                    self.send_header(k, v)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except OSError:
            pass  # the agent gave up waiting
        if LOG:
            print(f"[e2e doubles] {self.command} {path} {up.status} {int((time.monotonic() - started) * 1000)}ms", flush=True)


def main() -> None:
    # Only ever the throwaway agent test database: local, evspot_agent_*_test.
    assert_test_database(AGENT_DB)
    model = ThreadingHTTPServer(("", LLM_PORT), Model)
    proxy = ThreadingHTTPServer(("", PROXY_PORT), Proxy)
    for server in (model, proxy):
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"[e2e doubles] model on http://localhost:{LLM_PORT}", flush=True)
    services = ", ".join(u.geturl() for u in (USER, STATION, BOOKING, WALLET))
    print(f"[e2e doubles] EV Spot proxy on http://localhost:{PROXY_PORT} -> {services}", flush=True)
    stop = threading.Event()
    for s in (signal.SIGINT, signal.SIGTERM):
        signal.signal(s, lambda *_: stop.set())
    stop.wait()
    sys.exit(0)


if __name__ == "__main__":
    main()
