from typing import Any

from pydantic import Field

from src.shared.middlewares.validate_middleware import Int, Strict
from src.shared.utils.js import compact

from ..context.agent_context import ObjectIdStr
from .types import AgentTool, ToolContext, ok
from .vehicle import resolve_vehicle, vehicle_summary


class SlotsArgs(Strict):
    stationId: ObjectIdStr = Field(description="The station's id, from earlier results.")
    date: str = Field(description="today, tomorrow, or a date as YYYY-MM-DD (India time).", pattern=r"^(today|tomorrow|[0-9]{4}-[0-9]{2}-[0-9]{2})$")
    chargerIndex: Int = Field(None, ge=0, le=20, description="Only this charger (its index from availability). Leave out for every fitting charger.")  # type: ignore[assignment]


def get_booking_slots_tool(api: Any) -> AgentTool:
    async def run(args: SlotsArgs, ctx: ToolContext) -> dict[str, Any]:
        car, failure = await resolve_vehicle(api, ctx)
        if failure:
            return failure
        # The server applies every booking rule and resolves "today"/"tomorrow" on the same India-time clock booking uses.
        query = compact({"stationId": args.stationId, "carId": car["id"], "date": args.date, "chargerIndex": args.chargerIndex})  # type: ignore[index]
        slots = await api.booking_slots(ctx.driver.credentials, query, ctx.request_id)
        return ok({"vehicle": vehicle_summary(car), **slots, "note": "A snapshot. Booking checks the slot again, so a slot taken in the meantime is refused and nothing is charged."})  # type: ignore[arg-type]

    return AgentTool("get_booking_slots", "Get the free one-hour booking slots on a day at one station, for each charger that fits the selected car. Does not book anything.", SlotsArgs, run)
