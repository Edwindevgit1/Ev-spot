import { z } from "zod";
import type { IEvSpotApi, Vehicle } from "../../evspot/evspot.api.js";
import { defineTool, fail, ok, type ToolContext, type ToolResult } from "./types.js";

/** What EV Spot does not record about a car. The agent must say so rather than guess. */
export const NOT_RECORDED_BY_EVSPOT = ["make", "model", "maximum charging power"] as const;

const choice = (c: Vehicle) => ({ id: c.id, nickname: c.nickname, ...(c.registrationNumber ? { registrationNumber: c.registrationNumber } : {}), connectorType: c.connectorType });

/**
 * The car the driver selected, confirmed against their own car list on the EV Spot server. The selection is the web
 * app's hint (it lives in the browser); it counts only if the server lists that car for this driver.
 */
export async function resolveVehicle(api: IEvSpotApi, ctx: ToolContext): Promise<{ ok: true; vehicle: Vehicle } | { ok: false; result: ToolResult }> {
  const cars = await api.listCars(ctx.driver.credentials, ctx.requestId);
  if (cars.length === 0) return { ok: false, result: fail("NO_VEHICLES", "You have no cars yet. Add your car in your profile first.") };
  if (!ctx.selectedCarId) return { ok: false, result: fail("VEHICLE_SELECTION_REQUIRED", "Select the car you are charging on the map first.", { cars: cars.map(choice) }) };
  const car = cars.find((c) => c.id === ctx.selectedCarId);
  if (!car) return { ok: false, result: fail("VEHICLE_NOT_FOUND", "The selected car is not one of your cars. Select your car again.", { cars: cars.map(choice) }) };
  return { ok: true, vehicle: car };
}

export const vehicleSummary = (v: Vehicle) => ({ ...choice(v), ...(v.batteryKwh !== undefined ? { batteryKwh: v.batteryKwh } : {}) });

export const getSelectedVehicleTool = (api: IEvSpotApi) =>
  defineTool({
    name: "get_selected_vehicle",
    description: "Get the car the driver has selected: its nickname, connector type and battery capacity. Takes no arguments.",
    args: z.object({}).strict(),
    run: async (_args, ctx) => {
      const r = await resolveVehicle(api, ctx);
      if (!r.ok) return r.result;
      return ok({ vehicle: vehicleSummary(r.vehicle), notRecordedByEvSpot: NOT_RECORDED_BY_EVSPOT });
    },
  });
