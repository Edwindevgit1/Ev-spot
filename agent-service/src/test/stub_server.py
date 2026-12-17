"""A real HTTP server on a free local port, standing in for the EV Spot server or Ollama. Records every request."""

import json
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


@dataclass
class StubRequest:
    method: str
    path: str
    headers: dict[str, str]  # names in lower case
    body: str


@dataclass
class StubReply:
    status: int
    body: Any = field(default_factory=dict)
    raw: str | None = None  # sent as is instead of JSON
    delay_ms: int = 0


Handle = Callable[[StubRequest], StubReply]


class StubServer:
    def __init__(self, handle: Handle | None = None):
        self.requests: list[StubRequest] = []
        self.handle: Handle = handle or (lambda _: StubReply(404))
        stub = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                pass

            def _serve(self) -> None:
                body = self.rfile.read(int(self.headers.get("content-length") or 0)).decode()
                request = StubRequest(self.command, self.path, {k.lower(): v for k, v in self.headers.items()}, body)
                stub.requests.append(request)
                reply = stub.handle(request)
                if reply.delay_ms:
                    time.sleep(reply.delay_ms / 1000)
                data = (reply.raw if reply.raw is not None else json.dumps(reply.body)).encode()
                try:
                    self.send_response(reply.status)
                    self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except OSError:
                    pass  # the caller gave up waiting

            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _serve

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self._server.block_on_close = False
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}"
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


# Values shaped like the EV Spot server's: account ids are ObjectIds, tokens are JWTs.
DRIVER_ID = "64b000000000000000000001"
OTHER_DRIVER_ID = "64b000000000000000000002"
OWNER_ID = "64b0000000000000000000aa"
TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ4In0.c2lnbmF0dXJl"
REFRESH = "eyJhbGciOiJIUzI1NiJ9.cmVmcmVzaA.c2ln"


def me_reply(user_id: str, role: str, name: str = "Test Driver") -> StubReply:
    user = {"id": user_id, "name": name, "email": "secret@example.test", "phone": "9999999999", "role": role, "hasPassword": True}
    return StubReply(200, {"success": True, "message": "User fetched", "data": {"user": user}})
