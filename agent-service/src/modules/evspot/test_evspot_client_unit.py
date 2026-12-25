import asyncio

import httpx
import pytest

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.modules.evspot.evspot_client import EvSpotClient
from src.shared.utils.trace_context import remember_trace, trace_fields
from src.test.evspot_mock import AGENT_KEY, CREDS, client_answering
from src.test.stub_server import DRIVER_ID, TOKEN


async def test_returns_data_and_sends_the_drivers_cookie_and_session_header():
    client, sent = client_answering(httpx.Response(200, json={"success": True, "message": "ok", "data": {"a": 1}}))
    assert await client.request("/cars", query={"lat": 9.9, "skip": None}, credentials=CREDS, request_id="rid-12345678") == {"a": 1}
    assert str(sent[0].url) == "http://evspot.test/cars?lat=9.9"
    h = sent[0].headers
    assert h["cookie"] == f"ev_{DRIVER_ID}_access={TOKEN}" and h["x-session-role"] == DRIVER_ID
    assert h["x-request-id"] == "rid-12345678" and h["x-evspot-agent-key"] == AGENT_KEY


async def test_passes_on_the_trace_of_the_request_it_works_for():
    trace = {"traceparent": "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01", "tracestate": "a=1"}

    async def one_request(headers):
        remember_trace(headers)
        client, sent = client_answering(httpx.Response(200, json={"success": True, "message": "live"}))
        await asyncio.sleep(0)
        await client.health()
        return sent[0].headers

    traced, other = await asyncio.gather(*(asyncio.create_task(one_request(h)) for h in ({**trace, "cookie": "secret"}, {})))
    assert {name: traced[name] for name in trace} == trace and "cookie" not in traced
    assert "traceparent" not in other


async def test_names_the_request_and_its_trace_for_the_log_lines():
    remember_trace({})
    assert trace_fields() == {}
    remember_trace({"x-request-id": "rid-12345678", "traceparent": "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"})
    assert trace_fields() == {"requestId": "rid-12345678", "traceId": "0af7651916cd43dd8448eb211c80319c"}


async def test_refuses_redirects():
    client, sent = client_answering(httpx.Response(302, headers={"location": "http://evil.test/"}))
    with pytest.raises(EvSpotUnavailableError):
        await client.request("/cars", credentials=CREDS)
    assert len(sent) == 1


async def test_sends_no_credentials_for_public_calls():
    client, sent = client_answering(httpx.Response(200, json={"success": True, "message": "live"}))
    await client.health()
    assert "cookie" not in sent[0].headers and "x-session-role" not in sent[0].headers


async def test_a_4xx_keeps_the_servers_code_and_message():
    client, _ = client_answering(httpx.Response(409, json={"success": False, "message": "That slot was just taken.", "code": "SLOT_TAKEN"}))
    with pytest.raises(EvSpotApiError) as error:
        await client.request("/bookings", method="POST", body={})
    assert (error.value.status, error.value.code, str(error.value)) == (409, "SLOT_TAKEN", "That slot was just taken.")


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        (httpx.Response(500, json={"success": False, "message": "Something went wrong"}), "server_error"),
        (httpx.Response(502, content=b"<html>Bad gateway</html>"), "server_error"),
        (httpx.Response(200, json={"hello": "world"}), "bad_response"),
        (httpx.ConnectError("refused"), "network"),
        (httpx.ReadTimeout("timed out"), "timeout"),
    ],
)
async def test_is_unavailable(answer, reason):
    client, _ = client_answering(answer)
    with pytest.raises(EvSpotUnavailableError) as error:
        await client.request("/auth/me")
    assert error.value.reason == reason


@pytest.mark.parametrize("path", ["auth/me", "/../admin", "/a//b", "/a?b=1", "/a b", "//evil.test/x", "/a/%2e%2e/b", "/a/%2E%2e", "/a/%2fetc", "/a/%5c"])
async def test_refuses_a_path_that_could_change_the_target(path):
    client, sent = client_answering(httpx.Response(200, json={"success": True, "message": "ok"}))
    with pytest.raises(ValueError, match="Unsafe EV Spot path"):
        await client.request(path)
    assert sent == []


@pytest.mark.parametrize(
    ("path", "host"),
    [
        ("/bookings", "booking.test"),
        ("/bookings/slots", "booking.test"),
        ("/bookings/requests/key-1/close", "booking.test"),
        ("/walk-ins", "booking.test"),
        ("/map/stations/availability", "booking.test"),
        ("/cars", "evspot.test"),
        ("/wallet", "wallet.test"),
        ("/map/route", "station.test"),
        ("/cars/abc/nearby-stations", "station.test"),
        ("/bookings-archive", "evspot.test"),
    ],
)
async def test_sends_each_path_to_the_service_that_serves_it(path, host):
    sent = []

    def handle(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(200, json={"success": True, "message": "ok"})

    client = EvSpotClient(
        "http://evspot.test",
        500,
        AGENT_KEY,
        httpx.AsyncClient(transport=httpx.MockTransport(handle)),
        booking_url="http://booking.test",
        wallet_url="http://wallet.test",
        station_url="http://station.test",
    )
    await client.request(path, credentials=CREDS)
    assert sent[0].url.host == host
