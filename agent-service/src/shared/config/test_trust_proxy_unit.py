import pytest

from src.shared.config.trust_proxy import client_address, parse_trust_proxy


def test_unset_means_one_hop_in_production_none_otherwise():
    assert (parse_trust_proxy(None, True), parse_trust_proxy(None, False), parse_trust_proxy("  ", True)) == (1, 0, 1)


def test_accepts_a_hop_count():
    assert (parse_trust_proxy("0", True), parse_trust_proxy("2", False), parse_trust_proxy("6", False)) == (0, 2, None)


def test_accepts_exact_proxies():
    assert parse_trust_proxy("loopback, 10.0.0.0/8,172.16.0.5,fd00::/8", True) == ["loopback", "10.0.0.0/8", "172.16.0.5", "fd00::/8"]


@pytest.mark.parametrize("value", ["true", "*", "10.0.0.0/33", "fd00::/129", "10.0.0.1/8/1", "example.com", "loopback,nope", ","])
def test_refuses(value):
    assert parse_trust_proxy(value, True) is None


def address(raw: str, forwarded: str | None) -> str:
    trust = parse_trust_proxy(raw, True)
    assert trust is not None
    return client_address(trust, "127.0.0.1", forwarded)


def test_who_may_set_the_client_address():
    assert address("10.1.2.3", "203.0.113.9") == "127.0.0.1"  # not a listed proxy: the header is the client's invention
    assert address("loopback", "203.0.113.9") == "203.0.113.9"
    assert address("0", "203.0.113.9") == "127.0.0.1"
    # The client sends "1.1.1.1"; the trusted proxy appends the address it saw.
    assert address("loopback", "1.1.1.1, 198.51.100.7") == "198.51.100.7"
    assert address("1", "1.1.1.1, 198.51.100.7") == "198.51.100.7"
