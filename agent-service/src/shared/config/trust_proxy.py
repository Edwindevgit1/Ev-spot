"""Same rules as the EV Spot server's TRUST_PROXY. Each service is deployed on its own, so each has its copy."""

import ipaddress

from src.shared.utils.js import rx

_NAMED = {
    "loopback": ["127.0.0.0/8", "::1/128"],
    "linklocal": ["169.254.0.0/16", "fe80::/10"],
    "uniquelocal": ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
}
_HOPS = rx(r"^\d+$", "")
_PREFIX = rx(r"^\d{1,3}$", "")


def _valid_entry(entry: str) -> bool:
    if entry in _NAMED:
        return True
    parts = entry.split("/")
    if len(parts) > 2:
        return False
    try:
        address = ipaddress.ip_address(parts[0])
    except ValueError:
        return False
    if len(parts) == 1:
        return True
    return bool(_PREFIX.search(parts[1])) and int(parts[1]) <= address.max_prefixlen


def parse_trust_proxy(raw: str | None, is_prod: bool) -> int | list[str] | None:
    """A hop count, or the proxies' addresses. Unset: 1 hop in production, none otherwise. None when not valid."""
    value = (raw or "").strip()
    if not value:
        return 1 if is_prod else 0
    if _HOPS.search(value):
        hops = int(value)
        return hops if hops <= 5 else None
    entries = [s.strip() for s in value.split(",") if s.strip()]
    return entries if entries and all(map(_valid_entry, entries)) else None


def client_address(trust: int | list[str], peer: str, forwarded_for: str | None) -> str:
    """The client's address: X-Forwarded-For is believed only as far as the trusted proxies reach."""
    networks = []
    if isinstance(trust, list):
        for entry in trust:
            networks += [ipaddress.ip_network(n, strict=False) for n in _NAMED.get(entry, [entry])]

    def trusted(address: str, hop: int) -> bool:
        if isinstance(trust, int):
            return hop < trust
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            return False
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return any(ip.version == n.version and ip in n for n in networks)

    chain = [peer, *reversed([p.strip() for p in (forwarded_for or "").split(",") if p.strip()])]
    for hop, address in enumerate(chain[:-1]):
        if not trusted(address, hop):
            return address
    return chain[-1]
