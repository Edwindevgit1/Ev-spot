import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ACTION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { IEvSpotApi, IEvSpotWalkInApi } from "../../evspot/evspot.api.js";
import type { WalkInDisplay } from "../rules/walkInDisplay.js";
import type { WalkInParams } from "../rules/walkInParams.js";

/**
 * The EV Spot reads that check a walk-in request. Deliberately not the walk-in write interface: checking never opens a
 * walk-in, so whatever holds only these can't (createWalkIn is given to the approval flow alone, a later checkpoint).
 */
export type WalkInProposalReads = Pick<IEvSpotApi, "listCars" | "chargerAvailability"> & Pick<IEvSpotWalkInApi, "listWalkIns">;

/** Why a walk-in request can't be made, as a code: the proposal turns it into an HTTP error, the approval into a stale or failed action. */
export type WalkInIneligible = "car" | "station" | "connector" | "active";
export type WalkInEligibility = { ok: true; display: WalkInDisplay } | { ok: false; reason: WalkInIneligible };

/**
 * Looks at a walk-in request with EV Spot, as the driver: eligible with what the driver is shown, or the one reason it is not.
 * Used by the proposal (which turns the reason into an error) and by the approval (which re-checks with current data before
 * anything is sent). Reads only; EV Spot's own errors (an expired session, an outage) pass through. Every rule here is one EV Spot
 * itself applies when a walk-in is requested (the agent adds none of its own):
 *  - the car is the driver's and has a battery size;
 *  - the station is one a driver can use now: approved, not blocked or suspended, its owner not blocked and subscribed (EV Spot
 *    leaves any other out of its availability answer);
 *  - the station has a charger with the car's connector;
 *  - the driver has no walk-in in progress (EV Spot allows one at a time).
 * It does not decide whether a charger is free: that is the owner's call after the request is sent. Whether the owner reports
 * the station available, and whether EV Spot records a free charger that fits, are shown to the driver as they are. No charger,
 * slot, battery level, fee or price is chosen or worked out. Throws an AppError when the request can't be made; EV Spot's own
 * errors (an expired session, an outage) pass through.
 */
export async function inspectWalkIn(evspot: WalkInProposalReads, driver: DriverSession, p: WalkInParams, requestId: string, now: Date): Promise<WalkInEligibility> {
  const creds = driver.credentials;
  const car = (await evspot.listCars(creds, requestId)).find((c) => c.id.toLowerCase() === p.carId);
  if (!car || car.batteryKwh === undefined) return { ok: false, reason: "car" };

  const [availability, walkIns] = await Promise.all([evspot.chargerAvailability(creds, [p.stationId], p.carId, requestId), evspot.listWalkIns(creds, requestId)]);
  const station = availability.stations.find((s) => s.stationId.toLowerCase() === p.stationId);
  if (!station) return { ok: false, reason: "station" };

  const compatible = station.chargers.filter((c) => c.compatibleWithCar === true);
  if (compatible.length === 0) return { ok: false, reason: "connector" };
  if (walkIns.some((w) => w.active)) return { ok: false, reason: "active" };

  const free = (c: { recordedOccupancy: string }) => c.recordedOccupancy === "free";
  const display: WalkInDisplay = {
    stationName: station.name.slice(0, 120),
    ...(station.stationCode ? { stationCode: station.stationCode.slice(0, 20) } : {}),
    carLabel: (car.registrationNumber ? `${car.nickname} · ${car.registrationNumber}` : car.nickname).slice(0, 120),
    carConnectorType: car.connectorType.slice(0, 20),
    tariffPaisePerKwh: station.tariffPaisePerKwh,
    ownerReportedStatus: station.ownerReportedStatus,
    chargers: { total: station.chargers.length, recordedFree: station.chargers.filter(free).length, compatible: compatible.length, recordedFreeCompatible: compatible.filter(free).length },
    // By connector only: no id or index, so nothing here reads as a charger the driver (or the agent) has chosen.
    compatibleChargers: compatible.map((c) => ({
      connectorType: c.connectorType.slice(0, 20),
      ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}),
      current: c.current,
      recordedOccupancy: c.recordedOccupancy,
    })),
    // When EV Spot read its own records, as it says; the proposal's time only if it gave none we can read.
    checkedAt: Number.isNaN(Date.parse(availability.checkedAt)) ? now : new Date(availability.checkedAt),
  };
  return { ok: true, display };
}

/**
 * Checks a walk-in request for a proposal: what the driver is shown, or an AppError saying why it can't be proposed. The same
 * rules as inspectWalkIn, which the approval uses again with current data.
 */
export async function checkWalkIn(evspot: WalkInProposalReads, driver: DriverSession, p: WalkInParams, requestId: string, now: Date): Promise<WalkInDisplay> {
  const r = await inspectWalkIn(evspot, driver, p, requestId, now);
  if (r.ok) return r.display;
  switch (r.reason) {
    case "car":
      throw new AppError(ACTION_MESSAGES.WALK_IN_CAR_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    case "station":
      throw new AppError(ACTION_MESSAGES.WALK_IN_STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    case "connector":
      throw new AppError(ACTION_MESSAGES.WALK_IN_CONNECTOR_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    case "active":
      throw new AppError(ACTION_MESSAGES.WALK_IN_ALREADY_ACTIVE, StatusCode.CONFLICT, ERROR_CODES.ALREADY_ACTIVE);
  }
}
