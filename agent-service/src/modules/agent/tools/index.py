"""
The tools the driver agent may use. Read-only: none of them books, requests a walk-in or pays. Those happen only behind
the driver's explicit approval, in modules/action.
"""

from typing import Any

from src.shared.utils.logger import ILogger

from .availability_tool import get_charger_availability_tool
from .compare_stations_tool import compare_stations_tool
from .find_stations_tool import find_compatible_stations_tool
from .registry import ToolRegistry
from .slots_tool import get_booking_slots_tool
from .vehicle import get_selected_vehicle_tool


def create_driver_tools(api: Any, logger: ILogger) -> ToolRegistry:
    return ToolRegistry(
        [get_selected_vehicle_tool(api), find_compatible_stations_tool(api), get_charger_availability_tool(api), get_booking_slots_tool(api), compare_stations_tool(api)],
        logger,
    )
