import pytest

from src.modules.auth.services.driver_auth_service import DriverAuthService
from src.modules.auth.session.upstream_credentials import UpstreamCredentials
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.shared.errors.app_error import AppError
from src.test.fakes import Log
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID, TOKEN

CREDS = UpstreamCredentials(DRIVER_ID, TOKEN)


class Client:
    def __init__(self, answer):
        self.answer = answer
        self.calls: list[tuple] = []

    async def request(self, path, **kwargs):
        self.calls.append((path, kwargs))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


async def failure_of(answer) -> AppError:
    with pytest.raises(AppError) as error:
        await DriverAuthService(Client(answer), Log()).verify(CREDS)
    return error.value


async def test_asks_auth_me_with_the_drivers_credentials():
    client = Client({"user": {"id": DRIVER_ID, "role": "user", "name": "Asha", "email": "a@x.test"}})
    driver = await DriverAuthService(client, Log()).verify(CREDS, "req-12345678")
    assert client.calls == [("/auth/me", {"credentials": CREDS, "request_id": "req-12345678"})]
    assert (driver.user_id, driver.role, driver.name) == (DRIVER_ID, "user", "Asha")
    assert TOKEN not in repr(driver) and "a@x.test" not in repr(driver)


@pytest.mark.parametrize("role", ["owner", "admin"])
async def test_drivers_only(role):
    error = await failure_of({"user": {"id": DRIVER_ID, "role": role}})
    assert (error.status_code, error.code) == (403, "FORBIDDEN")


async def test_refuses_a_token_of_another_account():
    error = await failure_of({"user": {"id": OTHER_DRIVER_ID, "role": "user"}})
    assert (error.status_code, error.code) == (401, "UNAUTHENTICATED")


@pytest.mark.parametrize(
    ("raised", "status", "code"),
    [
        (EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in"), 401, "UNAUTHENTICATED"),
        (EvSpotApiError(403, "ACCOUNT_BLOCKED", "Your account is blocked."), 403, "ACCOUNT_BLOCKED"),
        (EvSpotApiError(403, "FORBIDDEN", "No"), 403, "FORBIDDEN"),
        (EvSpotApiError(429, "RATE_LIMITED", "Slow down"), 429, "RATE_LIMITED"),
        (EvSpotUnavailableError("timeout"), 503, "UPSTREAM_UNAVAILABLE"),
        (EvSpotUnavailableError("server_error", 500), 503, "UPSTREAM_UNAVAILABLE"),
        (RuntimeError("boom"), 503, "UPSTREAM_UNAVAILABLE"),
    ],
)
async def test_maps_each_failure(raised, status, code):
    error = await failure_of(raised)
    assert (error.status_code, error.code) == (status, code)


async def test_keeps_the_blocked_message():
    error = await failure_of(EvSpotApiError(403, "ACCOUNT_BLOCKED", "Your account has been blocked by EV Spot."))
    assert error.message == "Your account has been blocked by EV Spot."


async def test_an_unexpected_shape_is_unavailable_not_a_sign_in():
    error = await failure_of({"user": {"id": "not-an-object-id", "role": "user"}})
    assert (error.status_code, error.code) == (503, "UPSTREAM_UNAVAILABLE")
