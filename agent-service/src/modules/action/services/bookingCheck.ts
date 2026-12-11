import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ACTION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { IEvSpotApi, IEvSpotBookingApi } from "../../evspot/evspot.api.js";
import type { IActionDisplay } from "../models/pendingAction.model.js";
import type { BookingParams } from "../rules/bookingParams.js";

/**
 * The EV Spot reads that check a booking request. Deliberately not IEvSpotBookingApi: checking never creates a booking,
 * so whatever holds only these can't (the booking write is given to the approval service alone).
 */
export type ProposalReads = Pick<IEvSpotApi, "listCars" | "chargerAvailability" | "bookingSlots"> & Pick<IEvSpotBookingApi, "bookingQuote" | "walletBalance">;

export const slotGone = () => new AppError(ACTION_MESSAGES.SLOT_UNAVAILABLE, StatusCode.CONFLICT, ERROR_CODES.SLOT_UNAVAILABLE);

/**
 * Checks a booking request with EV Spot, as the driver, and returns what the driver is shown: the car is theirs and has a
 * battery size, the station is offered to them, the slot is in EV Spot's live list for that charger on the driver's
 * slot date, and the quote is for that same charger. Used when proposing and again when approving. Throws AppError
 * (NOT_FOUND or SLOT_UNAVAILABLE) when it can't be booked; EV Spot's own errors pass through.
 */
export async function checkBooking(evspot: ProposalReads, driver: DriverSession, p: BookingParams, requestId: string, now: Date): Promise<IActionDisplay> {
  const creds = driver.credentials;
  const cars = await evspot.listCars(creds, requestId);
  const car = cars.find((c) => c.id.toLowerCase() === p.carId);
  if (!car || car.batteryKwh === undefined) throw new AppError(ACTION_MESSAGES.CAR_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);

  const availability = await evspot.chargerAvailability(creds, [p.stationId], p.carId, requestId);
  const station = availability.stations.find((s) => s.stationId.toLowerCase() === p.stationId);
  if (!station) throw new AppError(ACTION_MESSAGES.STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);

  // The slot must be in EV Spot's live list for this charger, on the date the driver's slot list came from.
  const slots = await evspot.bookingSlots(creds, { stationId: p.stationId, carId: p.carId, date: p.slotDate, chargerIndex: p.chargerIndex }, requestId);
  if (slots.date !== p.slotDate) throw slotGone();
  const charger = slots.chargers.find((c) => c.chargerIndex === p.chargerIndex);
  const start = new Date(p.startsAt).getTime();
  const slot = charger?.slots.find((s) => new Date(s.startsAt).getTime() === start);
  if (!charger || !slot) throw slotGone();

  const quote = await evspot.bookingQuote(creds, { stationId: p.stationId, carId: p.carId, socCurrent: p.socCurrent, socTarget: p.socTarget, chargerIndex: p.chargerIndex }, requestId);
  // The quote must be for the same charger the slot is on; anything else is not what the driver picked.
  if (quote.chargerIndex !== p.chargerIndex || quote.chargerId !== charger.chargerId) throw slotGone();
  const wallet = await evspot.walletBalance(creds, requestId);

  return {
    stationName: station.name.slice(0, 120),
    chargerId: charger.chargerId,
    connectorType: charger.connectorType,
    ...(charger.powerKw !== undefined ? { powerKw: charger.powerKw } : {}),
    endsAt: new Date(slot.endsAt),
    energyKwh: quote.energyKwh,
    tariffPaisePerKwh: quote.tariffPaisePerKwh,
    estimatedCostPaise: quote.estimatedCostPaise,
    bookingFeePaise: quote.amountPaise,
    walletBalancePaise: wallet.balancePaise,
    checkedAt: now,
  };
}
