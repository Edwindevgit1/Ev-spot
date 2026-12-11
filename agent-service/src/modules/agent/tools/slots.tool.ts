import { z } from "zod";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { objectId } from "../context/agentContext.js";
import { defineTool, ok } from "./types.js";
import { resolveVehicle, vehicleSummary } from "./vehicle.js";

export const slotsArgs = z
  .object({
    stationId: objectId.describe("The station's id, from earlier results."),
    date: z.union([z.enum(["today", "tomorrow"]), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use today, tomorrow or YYYY-MM-DD.")]).describe("today, tomorrow, or a date as YYYY-MM-DD (India time)."),
    chargerIndex: z.number().int().min(0).max(20).optional().describe("Only this charger (its index from availability). Leave out for every fitting charger."),
  })
  .strict();

export const getBookingSlotsTool = (api: IEvSpotApi) =>
  defineTool({
    name: "get_booking_slots",
    description: "Get the free one-hour booking slots on a day at one station, for each charger that fits the selected car. Does not book anything.",
    args: slotsArgs,
    run: async (args, ctx) => {
      const v = await resolveVehicle(api, ctx);
      if (!v.ok) return v.result;
      // The server applies every booking rule (hours, window, taken slots, the driver's other bookings, connector fit) and
      // resolves "today"/"tomorrow" on the same India-time clock booking uses. No time-zone arithmetic happens here.
      const slots = await api.bookingSlots(
        ctx.driver.credentials,
        { stationId: args.stationId, carId: v.vehicle.id, date: args.date, ...(args.chargerIndex !== undefined ? { chargerIndex: args.chargerIndex } : {}) },
        ctx.requestId,
      );
      return ok({
        vehicle: vehicleSummary(v.vehicle),
        ...slots,
        note: "A snapshot. Booking checks the slot again, so a slot taken in the meantime is refused and nothing is charged.",
      });
    },
  });
