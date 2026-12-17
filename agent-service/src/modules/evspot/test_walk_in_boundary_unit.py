"""
Boundaries for the walk-in calls and the database. The one write, create_walk_in, is reachable only by the walk-in
approval; the model can never reach it or the walk-in read; the agent reaches EV Spot only over HTTP, never its database.
"""

import ast
from pathlib import Path

from src.shared.config import dependencies as deps

SRC = Path(__file__).resolve().parents[2]
FILES = [p for p in SRC.rglob("*.py") if not p.name.startswith("test_") and "test" not in p.relative_to(SRC).parts and p.name != "conftest.py"]


def names(path: Path) -> set[str]:
    """Identifiers and string values the code uses: not comments, and not docstrings (which are never a bare name)."""
    found: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        for attribute in ("id", "attr", "name"):
            if isinstance(value := getattr(node, attribute, None), str):
                found.add(value)
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            found.add(node.value)
    return found


def naming(word: str) -> list[str]:
    return sorted(str(p.relative_to(SRC)) for p in FILES if word in names(p))


def test_only_the_client_the_walk_in_approval_and_the_composition_root_name_the_write():
    assert naming("create_walk_in") == ["modules/action/services/walk_in_approval_service.py", "modules/evspot/evspot_api.py", "shared/config/dependencies.py"]


def test_the_walk_in_read_is_named_only_by_the_client_the_checks_and_the_composition_root():
    assert naming("list_walk_ins") == [
        "modules/action/services/walk_in_approval_service.py",
        "modules/action/services/walk_in_check.py",
        "modules/evspot/evspot_api.py",
        "shared/config/dependencies.py",
    ]


def test_the_views_handed_out_hold_no_walk_in_write():
    for view in (deps.READ_API, deps.PROPOSAL_API, deps.RECONCILE_API):
        assert "create_walk_in" not in view and "list_walk_ins" not in view
    assert sorted(deps.WALK_IN_PROPOSAL_API) == ["charger_availability", "list_cars", "list_walk_ins"]
    assert [v for v in (deps.READ_API, deps.PROPOSAL_API, deps.WALK_IN_PROPOSAL_API, deps.RECONCILE_API, deps.SESSION_READS) if "create_booking" in v or "create_walk_in" in v] == []


def test_no_source_imports_the_evspot_servers_code_or_database():
    for p in FILES:
        modules = [getattr(n, "module", None) or "" for n in ast.walk(ast.parse(p.read_text())) if isinstance(n, ast.ImportFrom)]
        assert not [m for m in modules if m.startswith("server")], p


def test_only_the_agents_database_class_connects_and_it_checks_the_name_first():
    assert naming("AsyncMongoClient") == ["shared/config/db.py"]
    connect = (SRC / "shared/config/db.py").read_text().split("async def connect")[1]
    assert connect.index("assert_agent_database(self._uri)") < connect.index("AsyncMongoClient(")
