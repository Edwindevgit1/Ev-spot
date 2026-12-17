"""One tool call that ran this turn. The data shapes are the dicts the tools return (see tools/)."""

from dataclasses import dataclass, field
from typing import Any


@dataclass
class ExecutedTool:
    tool: str
    args: dict[str, Any]
    ok: bool
    data: Any = None
    error: dict[str, Any] | None = None
    # Display names of the stations the call referred to, from the conversation's references.
    station_names: dict[str, str] = field(default_factory=dict)
    # A station search whose list replaced a different list shown earlier in the conversation (the reply says so).
    replaced_earlier_list: bool = False
