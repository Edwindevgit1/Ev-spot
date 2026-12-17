"""
Authentication, end to end over HTTP: the real agent app and the real EV Spot client, against a stub EV Spot server that
answers GET /auth/me the way the real one does.
"""

import json
import re

import pytest

from src.app import AppDependencies, create_app
from src.modules.auth.services.driver_auth_service import DriverAuthService
from src.modules.evspot.evspot_client import EvSpotClient
from src.shared.constants.routes import PUBLIC_ROUTES, ROUTES
from src.test.app_client import Ready, client_of
from src.test.fakes import Log
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID, OWNER_ID, REFRESH, TOKEN, StubReply, StubRequest, StubServer, me_reply

ROLES = {DRIVER_ID: "user", OTHER_DRIVER_ID: "user", OWNER_ID: "owner"}
DRIVER_ROUTES = [r for r in (ROUTES.HEALTH, ROUTES.READY, ROUTES.SESSION, ROUTES.CONVERSATIONS) if r not in PUBLIC_ROUTES]


def access(user_id: str, token: str = TOKEN) -> str:
    return f"ev_{user_id}_access={token}"


def session_headers(user_id: str) -> dict[str, str]:
    return {"x-session-role": user_id, "cookie": access(user_id)}


def evspot_auth(request: StubRequest) -> StubReply:
    """Answers /auth/me for whichever account's access cookie arrives, the way the EV Spot server does."""
    if request.path != "/auth/me":
        return StubReply(404, {"success": False, "message": "Not found."})
    match = re.search(r"ev_([a-f0-9]{24})_access=([^;]+)", request.headers.get("cookie", ""))
    if not match or match[1] not in ROLES:
        return StubReply(401, {"success": False, "message": "Please sign in.", "code": "UNAUTHENTICATED"})
    return me_reply(match[1], ROLES[match[1]])


@pytest.fixture
def evspot():
    stub = StubServer(evspot_auth)
    yield stub
    stub.close()


def app_with(url: str, rate_limits: bool = False, trust_proxy: int | list[str] = 0):
    auth = DriverAuthService(EvSpotClient(url, 500), Log())
    return client_of(create_app(AppDependencies(driver_auth=auth, readiness=Ready(), conversations=None, turns_per_minute=10, trust_proxy=trust_proxy, rate_limits=rate_limits)))


async def test_returns_the_verified_driver_relaying_only_their_access_cookie(evspot):
    cookie = "; ".join([access(DRIVER_ID), f"ev_{DRIVER_ID}_refresh={REFRESH}", access(OTHER_DRIVER_ID), "theme=dark"])
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers={"x-session-role": DRIVER_ID, "x-request-id": "trace-0001-abcd", "cookie": cookie})

    assert res.status_code == 200
    assert res.json() == {"success": True, "message": "Session verified", "data": {"driver": {"id": DRIVER_ID, "role": "user", "name": "Test Driver"}}}
    assert res.headers["x-request-id"] == "trace-0001-abcd"
    assert len(evspot.requests) == 1
    sent = evspot.requests[0]
    assert sent.path == "/auth/me"
    assert sent.headers["cookie"] == access(DRIVER_ID)
    assert sent.headers["x-session-role"] == DRIVER_ID
    assert sent.headers["x-request-id"] == "trace-0001-abcd"
    # Nothing the browser does not need: no token, no email, no phone.
    for secret in (TOKEN, REFRESH, "secret@example.test", "9999999999"):
        assert secret not in res.text


async def test_401_without_a_session_without_calling_evspot(evspot):
    async with app_with(evspot.url) as c:
        res = await c.get("/session")
    assert res.status_code == 401
    assert res.json()["code"] == "UNAUTHENTICATED" and res.json()["success"] is False
    assert evspot.requests == []


async def test_401_when_evspot_rejects_the_token(evspot):
    evspot.handle = lambda _: StubReply(401, {"success": False, "message": "Please sign in.", "code": "UNAUTHENTICATED"})
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers=session_headers(DRIVER_ID))
    assert (res.status_code, res.json()["code"]) == (401, "UNAUTHENTICATED")


async def test_403_account_blocked_with_evspots_message(evspot):
    evspot.handle = lambda _: StubReply(403, {"success": False, "message": "Your account has been blocked.", "code": "ACCOUNT_BLOCKED"})
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers=session_headers(DRIVER_ID))
    assert res.status_code == 403
    assert (res.json()["code"], res.json()["message"]) == ("ACCOUNT_BLOCKED", "Your account has been blocked.")


async def test_403_for_a_station_owner(evspot):
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers=session_headers(OWNER_ID))
    assert (res.status_code, res.json()["code"]) == (403, "FORBIDDEN")


async def test_403_for_the_admin_session_which_is_never_relayed(evspot):
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers={"x-session-role": "admin", "cookie": "ev_admin_access=a.b.c"})
    assert res.status_code == 403
    assert evspot.requests == []


async def test_401_when_only_another_accounts_cookie_is_present(evspot):
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers={"x-session-role": DRIVER_ID, "cookie": access(OTHER_DRIVER_ID)})
    assert res.status_code == 401
    assert evspot.requests == []


async def test_401_when_a_valid_token_is_under_another_accounts_cookie_name(evspot):
    # EV Spot would accept the token itself, so the agent checks the reported account against the one the cookie names.
    evspot.handle = lambda _: me_reply(OTHER_DRIVER_ID, "user")
    async with app_with(evspot.url) as c:
        res = await c.get("/session", headers=session_headers(DRIVER_ID))
    assert res.status_code == 401


async def test_503_when_evspot_is_slow_failing_or_down_never_a_sign_in(evspot):
    evspot.handle = lambda _: StubReply(200, me_reply(DRIVER_ID, "user").body, delay_ms=1500)
    async with app_with(evspot.url) as c:
        slow = await c.get("/session", headers=session_headers(DRIVER_ID))
        evspot.handle = lambda _: StubReply(500, {"success": False, "message": "Something went wrong"})
        failing = await c.get("/session", headers=session_headers(DRIVER_ID))
    assert (slow.status_code, slow.json()["code"]) == (503, "UPSTREAM_UNAVAILABLE")
    assert failing.status_code == 503
    async with app_with("http://127.0.0.1:9") as c:
        down = await c.get("/session", headers=session_headers(DRIVER_ID))
    assert down.status_code == 503
    assert "127.0.0.1" not in down.text


async def test_each_driver_is_limited_by_their_account_not_their_address(evspot):
    async with app_with(evspot.url, rate_limits=True) as c:
        for _ in range(60):
            assert (await c.get("/session", headers=session_headers(DRIVER_ID))).status_code == 200
        over = await c.get("/session", headers=session_headers(DRIVER_ID))
        assert (over.status_code, over.json()["code"]) == (429, "RATE_LIMITED")
        assert over.headers["retry-after"] and "limit=60, remaining=0" in over.headers["ratelimit"]
        assert (await c.get("/session", headers=session_headers(OTHER_DRIVER_ID))).status_code == 200


@pytest.mark.parametrize("trust_proxy", [["10.1.2.3"], 0])
async def test_a_forged_x_forwarded_for_is_ignored(evspot, trust_proxy):
    async with app_with(evspot.url, rate_limits=True, trust_proxy=trust_proxy) as c:
        for i in range(120):
            await c.get("/session", headers={"x-forwarded-for": f"10.0.0.{i % 250}"})
        assert (await c.get("/session", headers={"x-forwarded-for": "10.9.9.9"})).status_code == 429


def test_covers_at_least_the_routes_that_exist_today():
    assert ROUTES.SESSION in DRIVER_ROUTES


@pytest.mark.parametrize("route", DRIVER_ROUTES)
async def test_every_driver_route_refuses_every_method_without_a_session(evspot, route):
    async with app_with(evspot.url) as c:
        for path in (route, f"{route}/", route.upper(), f"{route}/no/such/thing"):
            for method in ("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
                res = await c.request(method, path, content=json.dumps({"userId": DRIVER_ID, "role": "user"}), headers={"content-type": "application/json"})
                assert (method, path, res.status_code, res.json()["code"]) == (method, path, 401, "UNAUTHENTICATED")
    assert evspot.requests == []  # identity in the body is ignored: nothing was even sent to EV Spot


async def test_the_health_probes_stay_open(evspot):
    async with app_with(evspot.url) as c:
        for route in (ROUTES.HEALTH, ROUTES.READY, "/Health/", "/READY"):
            assert (await c.get(route)).status_code == 200
        head = await c.head("/health")
    assert head.status_code == 200


async def test_unknown_routes_are_a_json_404(evspot):
    async with app_with(evspot.url) as c:
        for method, path in (("GET", "/no-such-route"), ("POST", "/health"), ("GET", "/docs"), ("GET", "/openapi.json")):
            res = await c.request(method, path)
            assert (res.status_code, res.json()) == (404, {"success": False, "message": "Not found.", "code": "NOT_FOUND"})
        signed_in = await c.put("/session", headers=session_headers(DRIVER_ID))
    assert signed_in.status_code == 404


async def test_a_malformed_or_oversized_body_is_refused(evspot):
    async with app_with(evspot.url) as c:
        bad = await c.post("/session", headers={"content-type": "application/json"}, content="{not json")
        big = await c.post("/session", headers={"content-type": "application/json"}, content='{"a":"' + "x" * 20000 + '"}')
    assert (bad.status_code, bad.json()["code"]) == (400, "BAD_JSON")
    assert (big.status_code, big.json()) == (413, {"success": False, "message": "Request is too large.", "code": "BAD_JSON"})


async def test_security_headers_and_no_server_identification(evspot):
    async with app_with(evspot.url) as c:
        res = await c.get("/health")
    assert "x-powered-by" not in res.headers
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["content-security-policy"].startswith("default-src 'self'")
