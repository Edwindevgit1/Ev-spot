import { z } from "zod";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { objectId } from "../context/agentContext.js";
import { type Candidate, isLikelyAvailable, rankStations, type SortBy } from "./ranking.js";
import { availabilityBasis, drivingRoutes, maxCompatiblePower, toCandidate } from "./stations.js";
import { defineTool, fail, ok } from "./types.js";
import { resolveVehicle, vehicleSummary } from "./vehicle.js";

export const compareStationsArgs = z
  .object({
    stationIds: z
      .array(objectId)
      .min(2)
      .max(5)
      .refine((ids) => new Set(ids).size === ids.length, "Each station only once.")
      .describe("The ids of 2 to 5 stations from earlier results."),
  })
  .strict();

export const compareStationsTool = (api: IEvSpotApi) =>
  defineTool({
    name: "compare_stations",
    description: "Compare 2 to 5 stations side by side for the selected car: distance, travel time, price, charger power and likely availability.",
    args: compareStationsArgs,
    run: async (args, ctx) => {
      if (!ctx.location) return fail("LOCATION_REQUIRED", "Your current location is needed. Allow location access on the map and try again.");
      const v = await resolveVehicle(api, ctx);
      if (!v.ok) return v.result;
      const creds = ctx.driver.credentials;

      const [nearby, availability] = await Promise.all([
        api.nearbyStations(creds, v.vehicle.id, ctx.location, ctx.requestId),
        api.chargerAvailability(creds, args.stationIds, v.vehicle.id, ctx.requestId),
      ]);
      const nearbyById = new Map(nearby.stations.map((n) => [n.station.id, n]));
      const availById = new Map(availability.stations.map((a) => [a.stationId, a]));

      const comparable: Candidate[] = [];
      const rows = args.stationIds.map((id) => {
        const a = availById.get(id);
        if (!a) return { stationId: id, comparable: false, note: "Not a station you can use right now." };
        if (!a.summary.compatible) return { stationId: id, name: a.name, comparable: false, note: `Has no charger that fits your ${v.vehicle.connectorType} car.` };
        const n = nearbyById.get(id);
        if (!n) {
          const power = maxCompatiblePower(a);
          return {
            stationId: id,
            name: a.name,
            comparable: false,
            note: `Not among your ${nearby.limit} nearest compatible stations, so its distance was not worked out.`,
            tariffPaisePerKwh: a.tariffPaisePerKwh,
            ...(power !== undefined ? { maxCompatiblePowerKw: power } : {}),
            ownerReportedStatus: a.ownerReportedStatus,
          };
        }
        const c = toCandidate(n, a);
        comparable.push(c);
        return { ...c, comparable: true, likelyAvailable: isLikelyAvailable(c) };
      });

      const routes = await drivingRoutes(api, ctx, ctx.location, comparable);
      const best = (sortBy: SortBy, onlyLikelyAvailable = false) => rankStations(comparable, { sortBy, onlyLikelyAvailable, limit: 1 }).stations[0]?.stationId ?? null;

      return ok({
        vehicle: vehicleSummary(v.vehicle),
        stations: rows.map((r) => (r.comparable ? { ...r, drivingRoute: routes.get(r.stationId) ?? null } : r)),
        best: { nearest: best("nearest"), cheapest: best("cheapest"), fastest: best("fastest"), nearestLikelyAvailable: best("nearest", true) },
        bestScope: "Best among the compared stations only, by straight-line distance; other stations were not considered.",
        /** How many nearest stations the server returned for distance; quoted in "not among your N nearest". */
        nearbyLimit: nearby.limit,
        availability: availabilityBasis(availability),
      });
    },
  });
