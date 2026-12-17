import json

import pytest

from src.modules.auth.session.extract_credentials import extract_credentials, parse_cookies
from src.shared.errors.app_error import AppError
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID, REFRESH, TOKEN


def access(user_id: str) -> str:
    return f"ev_{user_id}_access"


def refresh(user_id: str) -> str:
    return f"ev_{user_id}_refresh"


def failure(header, cookies) -> AppError:
    with pytest.raises(AppError) as error:
        extract_credentials(header, cookies)
    return error.value


def test_uses_the_named_account_and_relays_only_its_access_cookie():
    creds = extract_credentials(DRIVER_ID, {access(DRIVER_ID): TOKEN, refresh(DRIVER_ID): REFRESH, access(OTHER_DRIVER_ID): "x.y.z"})
    assert creds.session_key == DRIVER_ID
    assert creds.headers() == {"cookie": f"{access(DRIVER_ID)}={TOKEN}", "x-session-role": DRIVER_ID}
    assert REFRESH not in creds.headers()["cookie"]


def test_falls_back_to_the_only_access_cookie():
    assert extract_credentials(None, {access(DRIVER_ID): TOKEN, refresh(DRIVER_ID): REFRESH}).session_key == DRIVER_ID


def test_refuses_to_guess_between_several_accounts():
    assert failure(None, {access(DRIVER_ID): TOKEN, access(OTHER_DRIVER_ID): TOKEN}).status_code == 401


def test_refuses_the_admin_session():
    error = failure("admin", {"ev_admin_access": TOKEN})
    assert (error.status_code, error.code) == (403, "FORBIDDEN")


@pytest.mark.parametrize(
    ("header", "cookies"),
    [
        (DRIVER_ID, {}),
        ("not-an-id", {access(DRIVER_ID): TOKEN}),
        (DRIVER_ID, {access(OTHER_DRIVER_ID): TOKEN}),
        (DRIVER_ID, {refresh(DRIVER_ID): REFRESH}),
        (DRIVER_ID, {access(DRIVER_ID): f"{TOKEN}; ev_admin_access=x.y.z"}),
        (DRIVER_ID, {access(DRIVER_ID): "a.b.c d"}),
        (DRIVER_ID, {access(DRIVER_ID): "plainvalue"}),
        (DRIVER_ID, {access(DRIVER_ID): "a.b." + "c" * 5000}),
        (DRIVER_ID, {access(DRIVER_ID): {"j": 1}}),
    ],
)
def test_401(header, cookies):
    error = failure(header, cookies)
    assert (error.status_code, error.code) == (401, "UNAUTHENTICATED")


def test_the_token_is_never_revealed():
    creds = extract_credentials(DRIVER_ID, {access(DRIVER_ID): TOKEN})
    assert TOKEN not in repr(creds) and TOKEN not in str({"creds": creds})
    assert not hasattr(creds, "__dict__")
    with pytest.raises(TypeError):
        json.dumps(creds)


def test_the_first_of_a_repeated_cookie_wins_and_values_are_decoded():
    assert parse_cookies('a=1; a=2; b="x%20y"; broken') == {"a": "1", "b": "x y"}
