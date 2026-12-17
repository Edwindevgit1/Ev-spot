"""The fixture capture script's two pure checks: what it may connect to, and when a fixture counts as changed."""

import copy

import pytest

from scripts.capture_client_fixtures import DEFAULT_TARGET, CaptureRefused, check_capture_safety, same_contract
from src.test.test_database import assert_test_database

EXCHANGE = {
    "request": {"method": "GET", "path": "/agent/conversations/64b000000000000000000001"},
    "status": 200,
    "body": {"success": True, "data": {"id": "64b000000000000000000001", "at": "2026-12-10T05:00:00.000Z", "paramsHash": "a" * 64, "meta": {"latencyMs": 12}, "text": "Hello", "km": 4}},
}


def changed(change):
    other = copy.deepcopy(EXCHANGE)
    change(other)
    return other


def test_ids_times_hashes_and_latency_do_not_count():
    def rerun(x):
        x["request"]["path"] = "/agent/conversations/64b000000000000000000009"
        x["body"]["data"].update(id="64b000000000000000000009", at="2027-01-01T00:00:00Z", paramsHash="b" * 64, meta={"latencyMs": 900}, km=4.0)

    assert same_contract(EXCHANGE, changed(rerun))


@pytest.mark.parametrize(
    "change",
    [
        lambda x: x["body"]["data"].update(extra=1),
        lambda x: x["body"]["data"].update(text="Hi"),
        lambda x: x.update(status=201),
        lambda x: x["request"].update(path="/agent/conversations"),
    ],
)
def test_a_new_field_text_status_or_path_counts(change):
    assert not same_contract(EXCHANGE, changed(change))


def safety(**env):
    return check_capture_safety(env, assert_test_database)


def test_the_default_target_and_mongodb_uri_is_never_the_target():
    assert safety() == DEFAULT_TARGET == "mongodb://127.0.0.1:27018/evspot_agent_fixturecapture_test"
    assert safety(NODE_ENV="development", MONGODB_URI="mongodb://db.example.com/evspot") == DEFAULT_TARGET


def test_another_local_test_database_may_be_named():
    uri = "mongodb://localhost:27099/evspot_agent_mine_test"
    assert safety(FIXTURE_CAPTURE_MONGODB_URI=uri) == uri


@pytest.mark.parametrize(
    "uri",
    [
        "mongodb://127.0.0.1:27018/evspot",
        "mongodb://127.0.0.1:27018/evspot_agent",
        "mongodb://127.0.0.1:27018/evspot_agent_prod",
        "mongodb://127.0.0.1:27018/evspot_e2e_test",
        "mongodb://127.0.0.1:27018",
        "mongodb://user:s3cret@db.example.com/evspot_agent_mine_test",
        "mongodb://127.0.0.1:27018,db.example.com/evspot_agent_mine_test?replicaSet=rs0",
        "http://127.0.0.1/evspot_agent_mine_test",
    ],
)
def test_anything_else_is_refused_without_repeating_it(uri):
    with pytest.raises(CaptureRefused) as refused:
        safety(FIXTURE_CAPTURE_MONGODB_URI=uri)
    assert uri not in str(refused.value).replace(DEFAULT_TARGET, "") and "s3cret" not in str(refused.value)


def test_production_is_refused():
    with pytest.raises(CaptureRefused, match="production"):
        safety(NODE_ENV="production")


@pytest.mark.parametrize("suffix", ["", "/"])
def test_the_service_own_database_is_refused(suffix):
    with pytest.raises(CaptureRefused, match="same database"):
        safety(MONGODB_URI=DEFAULT_TARGET + suffix)
