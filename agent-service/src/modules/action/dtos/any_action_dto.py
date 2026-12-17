"""
An action as the web app sees it, whatever its kind: `kind` says which shape it has. No claim, history, driver or
conversation id, retention or request id leaves the service. (`paramsHash` is included: the approval sends it back.)
"""

from typing import Any

from .action_dto import to_action_dto
from .walk_in_action_dto import to_walk_in_action_dto


def to_any_action_dto(a: dict[str, Any]) -> dict[str, Any]:
    return to_walk_in_action_dto(a) if a["kind"] == "walk_in" else to_action_dto(a)
