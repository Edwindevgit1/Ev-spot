/** Every slot is one hour and starts on the hour. */
export const SLOT_MINUTES = 60;
/** A slot already running can still be booked while at least this much of it is left. */
export const MIN_LATE_SLOT_MINUTES = 15;
/** Slots are fixed to India time (IST, UTC+05:30). Used to find the hour and the day. */
export const SLOT_UTC_OFFSET_MINUTES = 330;
/** First and last slot start hour (IST). The last slot runs until 22:00. */
export const FIRST_SLOT_HOUR = 6;
export const LAST_SLOT_HOUR = 21;
/** How far ahead a driver can book. */
export const BOOKING_WINDOW_DAYS = 14;
/** Top-up limits, in whole rupees. */
export const MIN_TOPUP_RUPEES = 10;
export const MAX_TOPUP_RUPEES = 10000;
/** Reasons an owner writes (rejecting a booking, reporting an issue). */
export const MIN_NOTE_LENGTH = 3;
export const MAX_REASON_LENGTH = 300;
export const MAX_ISSUE_LENGTH = 500;
export const PAYMENT_METHOD = "wallet";
/** Why a pending booking the owner never answered is closed. */
export const EXPIRED_NOTE = "The station did not confirm before the slot started.";
/** Why a booking or walk-in is closed when its station goes offline. */
export const STATION_OFFLINE_NOTE = "The station went offline.";
export const DRIVER_CANCEL_NOTE = "Cancelled by the driver.";
export const LATE_CANCEL_NOTE = "Cancelled by the driver less than 2 hours before the slot. The booking fee is not refunded.";
export type ChargerCurrent = "AC" | "DC";

/**
 * AC or DC for a charger. Type 1 and Type 2 are AC; CCS, CHAdeMO and Tesla are DC. GB/T comes in both, so it
 * goes by power: above 22 kW is DC.
 */
export const chargerCurrent = (connectorType: string, powerKw?: number): ChargerCurrent => {
  if (connectorType === "Type 1" || connectorType === "Type 2") return "AC";
  if (connectorType === "GB/T") return powerKw !== undefined && powerKw <= 22 ? "AC" : "DC";
  return "DC";
};
/** The fixed fee for reserving one slot (one hour), ₹30, in paise. Charged on top of the energy used. */
export const BOOKING_FEE_PAISE = 3000;
/** A booking cancelled at least this long before its slot is refunded. Later than that, the booking fee is not. */
export const FREE_CANCEL_HOURS = 2;
/** A booking can be moved to another slot, once, until this long before its slot. */
export const RESCHEDULE_HOURS = 2;
/** A walk-in is given a charger only when at least this long is left before its next booked slot. */
export const MIN_WALK_IN_GAP_MINUTES = 30;
