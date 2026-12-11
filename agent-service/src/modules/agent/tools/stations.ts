import type { ChargerAvailability, IEvSpotApi, LatLng, NearbyStation, StationAvailability } from "../../evspot/evspot.api.js";
import type { Candidate, OwnerReportedStatus } from "./ranking.js";
import type { ToolContext } from "./types.js";

/** The highest stated power among the chargers the server marked as fitting the car. */
export const maxCompatiblePower = (a: StationAvailability): number | undefined => {
  const powers = a.chargers.filter((c) => c.compatibleWithCar && c.powerKw !== undefined).map((c) => c.powerKw!);
  return powers.length ? Math.max(...powers) : undefined;
};

/** One ranking candidate from the server's nearby answer (distance) and availability answer (chargers, status, tariff). */
export const toCandidate = (n: NearbyStation, a: StationAvailability): Candidate => {
  const power = maxCompatiblePower(a);
  return {
    stationId: n.station.id,
    ...(n.station.code ? { stationCode: n.station.code } : {}),
    name: n.station.name,
    address: n.station.address,
    latitude: n.station.latitude,
    longitude: n.station.longitude,
    straightLineKm: n.distanceKm,
    tariffPaisePerKwh: a.tariffPaisePerKwh,
    ...(power !== undefined ? { maxCompatiblePowerKw: power } : {}),
    compatibleChargers: a.summary.compatible ?? 0,
    recordedFreeCompatibleChargers: a.summary.recordedFreeCompatible ?? 0,
    ownerReportedStatus: a.ownerReportedStatus as OwnerReportedStatus,
  };
};

/** The availability notice travels with every answer that mentions availability. */
export const availabilityBasis = (a: ChargerAvailability) => ({ physicalAvailability: a.physicalAvailability, notice: a.notice, checkedAt: a.checkedAt });

/**
 * Driving distance and time for each station, from the EV Spot server's routing. A station whose route cannot be found
 * gets null: the time is unknown, and is never estimated here.
 */
export async function drivingRoutes(api: IEvSpotApi, ctx: ToolContext, from: LatLng, to: { stationId: string; latitude: number; longitude: number }[]) {
  const settled = await Promise.allSettled(to.map((s) => api.drivingRoute(ctx.driver.credentials, from, { lat: s.latitude, lng: s.longitude }, ctx.requestId)));
  return new Map(
    to.map((s, i) => {
      const r = settled[i]!;
      return [s.stationId, r.status === "fulfilled" ? { distanceKm: Math.round(r.value.distanceMeters / 100) / 10, durationMinutes: Math.ceil(r.value.durationSeconds / 60) } : null] as const;
    }),
  );
}
