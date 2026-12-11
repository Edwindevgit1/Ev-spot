import type { ILogger } from "../../../shared/utils/logger.js";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { getChargerAvailabilityTool } from "./availability.tool.js";
import { compareStationsTool } from "./compareStations.tool.js";
import { findCompatibleStationsTool } from "./findStations.tool.js";
import { ToolRegistry } from "./registry.js";
import { getBookingSlotsTool } from "./slots.tool.js";
import { getSelectedVehicleTool } from "./vehicle.js";

/**
 * The tools the driver agent may use. Read-only: none of them books, requests a walk-in or pays. Those come later, behind
 * explicit driver approval.
 */
export const createDriverTools = (api: IEvSpotApi, logger: ILogger): ToolRegistry =>
  new ToolRegistry([getSelectedVehicleTool(api), findCompatibleStationsTool(api), getChargerAvailabilityTool(api), getBookingSlotsTool(api), compareStationsTool(api)], logger);
