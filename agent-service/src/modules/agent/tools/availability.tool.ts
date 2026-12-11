import { z } from "zod";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { objectId } from "../context/agentContext.js";
import { defineTool, ok } from "./types.js";

export const availabilityArgs = z
  .object({
    stationIds: z
      .array(objectId)
      .min(1)
      .max(5)
      .refine((ids) => new Set(ids).size === ids.length, "Each station only once.")
      .describe("The ids of 1 to 5 stations from earlier results."),
  })
  .strict();

export const getChargerAvailabilityTool = (api: IEvSpotApi) =>
  defineTool({
    name: "get_charger_availability",
    description:
      "Get each charger of 1 to 5 stations: connector, power, whether it fits the selected car, and what EV Spot records about it now, with the owner's own station status. This is not live physical availability.",
    args: availabilityArgs,
    run: async (args, ctx) => {
      // The selected car, if any, lets the server mark which chargers fit. The server checks the car is the driver's.
      const data = await api.chargerAvailability(ctx.driver.credentials, args.stationIds, ctx.selectedCarId, ctx.requestId);
      return ok(data);
    },
  });
