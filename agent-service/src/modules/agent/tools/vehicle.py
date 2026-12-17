"""The driver's selected car."""

from typing import Any

from src.shared.middlewares.validate_middleware import Strict
from src.shared.utils.js import compact

from .types import AgentTool, ToolContext, fail, ok

# What EV Spot does not record about a car. The agent must say so rather than guess.
NOT_RECORDED_BY_EVSPOT = ["make", "model", "maximum charging power"]


def _choice(c: dict[str, Any]) -> dict[str, Any]:
    return compact({"id": c["id"], "nickname": c["nickname"], "registrationNumber": c.get("registrationNumber") or None, "connectorType": c["connectorType"]})


async def resolve_vehicle(api: Any, ctx: ToolContext) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """
    The car the driver selected, confirmed against their own car list on the EV Spot server: (car, None), or
    (None, failure). The selection is the web app's hint; it counts only if the server lists that car for this driver.
    """
    cars = await api.list_cars(ctx.driver.credentials, ctx.request_id)
    if not cars:
        return None, fail("NO_VEHICLES", "You have no cars yet. Add your car in your profile first.")
    if not ctx.selected_car_id:
        return None, fail("VEHICLE_SELECTION_REQUIRED", "Select the car you are charging on the map first.", {"cars": [_choice(c) for c in cars]})
    car = next((c for c in cars if c["id"] == ctx.selected_car_id), None)
    if car is None:
        return None, fail("VEHICLE_NOT_FOUND", "The selected car is not one of your cars. Select your car again.", {"cars": [_choice(c) for c in cars]})
    return car, None


def vehicle_summary(v: dict[str, Any]) -> dict[str, Any]:
    return compact({**_choice(v), "batteryKwh": v.get("batteryKwh")})


class SelectedVehicleArgs(Strict):
    pass


def get_selected_vehicle_tool(api: Any) -> AgentTool:
    async def run(_args: SelectedVehicleArgs, ctx: ToolContext) -> dict[str, Any]:
        car, failure = await resolve_vehicle(api, ctx)
        if failure:
            return failure
        return ok({"vehicle": vehicle_summary(car), "notRecordedByEvSpot": NOT_RECORDED_BY_EVSPOT})  # type: ignore[arg-type]

    return AgentTool("get_selected_vehicle", "Get the car the driver has selected: its nickname, connector type and battery capacity. Takes no arguments.", SelectedVehicleArgs, run)
