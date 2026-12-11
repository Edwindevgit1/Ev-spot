import { z } from "zod";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { type Preferences, rankStations, type Ranked, type RankingResult } from "./ranking.js";
import { availabilityBasis, drivingRoutes, toCandidate } from "./stations.js";
import { defineTool, fail, ok } from "./types.js";
import { resolveVehicle, vehicleSummary } from "./vehicle.js";

export const findStationsArgs = z
  .object({
    sortBy: z.enum(["nearest", "cheapest", "fastest"]).default("nearest").describe("nearest: shortest distance. cheapest: lowest price per kWh. fastest: highest charger power."),
    onlyLikelyAvailable: z.boolean().default(false).describe("Only stations that are likely to have a free compatible charger now."),
    maxDistanceKm: z.number().positive().max(200).optional().describe("Only stations within this many km."),
    minPowerKw: z.number().positive().max(500).optional().describe("Only stations with a compatible charger of at least this power, in kW."),
    limit: z.number().int().min(1).max(5).default(3).describe("How many stations to show, 1 to 5."),
  })
  .strict();

/**
 * What was searched, and whether the ranking holds for the whole network. The server returns only the nearest
 * compatible stations (its `limit`). When it had more (`truncated`), a ranking of that subset is network-wide only if
 * no station outside it could rank higher: a distance limit inside the searched radius, or the nearest matches with a
 * full page of results, all closer than the farthest station searched.
 */
export function searchScope(nearby: { limit: number; truncated: boolean; stations: { distanceKm: number }[] }, prefs: Preferences, result: RankingResult) {
  const searched = nearby.stations.length;
  if (!nearby.truncated) {
    return {
      stationsSearched: searched,
      serverLimit: nearby.limit,
      truncated: false,
      searchedRadiusKm: null,
      distanceBasis: "straight_line" as const,
      networkWide: true,
      note: `Searched all ${searched} compatible EV Spot stations.`,
    };
  }
  const radius = nearby.stations.at(-1)!.distanceKm;
  const networkWide =
    (prefs.maxDistanceKm !== undefined && prefs.maxDistanceKm < radius) ||
    (prefs.sortBy === "nearest" && result.stations.length === prefs.limit && result.stations.every((s) => s.straightLineKm < radius));
  return {
    stationsSearched: searched,
    serverLimit: nearby.limit,
    truncated: true,
    searchedRadiusKm: radius,
    distanceBasis: "straight_line" as const,
    networkWide,
    note: networkWide
      ? `Searched the ${searched} nearest compatible stations EV Spot returned (all within about ${radius} km). These results hold for the whole network: no station outside that set could rank higher for this request.`
      : `Searched only the ${searched} nearest compatible stations EV Spot returned (all within about ${radius} km). A station farther away could rank higher for this request, so these are the best of those ${searched}, not necessarily of the whole network.`,
  };
}

export const findCompatibleStationsTool = (api: IEvSpotApi) =>
  defineTool({
    name: "find_compatible_stations",
    description:
      "Find charging stations near the driver that fit their selected car, ranked nearest, cheapest or fastest. Can keep only stations likely to have a free charger, within a distance, or above a charger power.",
    args: findStationsArgs,
    run: async (args, ctx) => {
      if (!ctx.location) return fail("LOCATION_REQUIRED", "Your current location is needed. Allow location access on the map and try again.");
      const v = await resolveVehicle(api, ctx);
      if (!v.ok) return v.result;
      const creds = ctx.driver.credentials;

      // The server's list: approved, usable stations with the car's connector, nearest first, up to its limit.
      const nearby = await api.nearbyStations(creds, v.vehicle.id, ctx.location, ctx.requestId);
      if (nearby.stations.length === 0) {
        // The server searches every station (no radius), so an empty list is true of the whole network.
        return ok({
          vehicle: vehicleSummary(v.vehicle),
          considered: 0,
          stations: [],
          unmet: { reasons: [`No approved EV Spot station has a ${v.vehicle.connectorType} charger right now.`], details: [{ kind: "none_compatible" }], alternatives: [] },
          searchScope: {
            stationsSearched: 0,
            serverLimit: nearby.limit,
            truncated: false,
            searchedRadiusKm: null,
            distanceBasis: "straight_line",
            networkWide: true,
            note: "Searched every EV Spot station.",
          },
        });
      }
      const availability = await api.chargerAvailability(
        creds,
        nearby.stations.map((n) => n.station.id),
        v.vehicle.id,
        ctx.requestId,
      );
      const byId = new Map(availability.stations.map((a) => [a.stationId, a]));
      // A station that stopped being usable between the two calls is simply left out.
      const candidates = nearby.stations.flatMap((n) => {
        const a = byId.get(n.station.id);
        return a ? [toCandidate(n, a)] : [];
      });

      const scope = { truncated: nearby.truncated, searched: nearby.stations.length, radiusKm: nearby.stations.at(-1)!.distanceKm };
      const result = rankStations(candidates, args, scope);
      const shown: Ranked[] = result.stations.length ? result.stations : (result.unmet?.alternatives ?? []);
      const routes = await drivingRoutes(api, ctx, ctx.location, shown);
      const withRoute = (list: Ranked[]) => list.map((s) => ({ ...s, drivingRoute: routes.get(s.stationId) ?? null }));

      return ok({
        vehicle: vehicleSummary(v.vehicle),
        basis: {
          origin: "driver_current_location",
          sortBy: args.sortBy,
          onlyLikelyAvailable: args.onlyLikelyAvailable,
          maxDistanceKm: args.maxDistanceKm ?? null,
          minPowerKw: args.minPowerKw ?? null,
        },
        considered: result.considered,
        matched: result.matched,
        stations: withRoute(result.stations),
        unmet: result.unmet ? { reasons: result.unmet.reasons, details: result.unmet.details, alternatives: withRoute(result.unmet.alternatives) } : null,
        searchScope: searchScope(nearby, args, result),
        availability: availabilityBasis(availability),
      });
    },
  });
