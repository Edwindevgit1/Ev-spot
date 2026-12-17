"""Tests clear their database, so they refuse anything that is not clearly a throwaway one."""

import re

from src.shared.config.db import assert_agent_database

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
_HOSTS = re.compile(r"^mongodb(?:\+srv)?://(?:[^@/]*@)?([^/?]+)")


def assert_test_database(uri: str) -> str:
    """The database name, if the URI is a local `evspot_agent_*_test` database."""
    name = assert_agent_database(uri)
    found = _HOSTS.match(uri)
    # Every host of a replica set list, not only the first.
    hosts = [re.sub(r"^\[(.*)\]$", r"\1", re.sub(r":\d+$", "", h)) for h in (found[1] if found else "").split(",")]
    if not name.endswith("_test") or not all(h in _LOCAL_HOSTS for h in hosts):
        raise ValueError("Tests may only use a local evspot_agent_*_test database.")
    return name
