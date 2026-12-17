from typing import Any

from pydantic import Field, field_validator

from src.shared.middlewares.validate_middleware import Strict

from ..context.agent_context import ObjectIdStr
from .types import AgentTool, ToolContext, ok


class AvailabilityArgs(Strict):
    stationIds: list[ObjectIdStr] = Field(min_length=1, max_length=5, description="The ids of 1 to 5 stations from earlier results.")

    @field_validator("stationIds")
    @classmethod
    def _once(cls, v: list[str]) -> list[str]:
        if len(set(v)) != len(v):
            raise ValueError("Each station only once.")
        return v


def get_charger_availability_tool(api: Any) -> AgentTool:
    async def run(args: AvailabilityArgs, ctx: ToolContext) -> dict[str, Any]:
        # The selected car, if any, lets the server mark which chargers fit. The server checks the car is the driver's.
        return ok(await api.charger_availability(ctx.driver.credentials, args.stationIds, ctx.selected_car_id, ctx.request_id))

    return AgentTool(
        "get_charger_availability",
        "Get each charger of 1 to 5 stations: connector, power, whether it fits the selected car, and what EV Spot records about it now, with the owner's own station status. This is not live physical availability.",
        AvailabilityArgs,
        run,
    )
