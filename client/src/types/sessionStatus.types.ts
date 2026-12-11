/*
 * The driver's payment and charging status for a booking or a walk-in, as the server sends it (Phase 7b). The server works these out
 * from its own records; the client only shows them. Nothing here is live charger data: EV Spot has no charger telemetry. Every figure is
 * entered by the station owner (or, for a booking's estimate, given by the driver when booking), and an estimate is never the energy
 * delivered. The string-typed unions stay open on purpose: a value the client does not know must render as a fallback, not crash.
 */

/** not_due, unpaid, processing, paid, written_off. */
export type PaymentInfoStatus = "not_due" | "unpaid" | "processing" | "paid" | "written_off" | (string & {});

export interface PaymentInfo {
  status: PaymentInfoStatus;
  /** What the driver owes for the energy now, in paise. */
  amountDuePaise: number;
  amountPaidPaise: number;
  /** Only when written off: the unpaid energy that was closed, in paise. */
  amountWrittenOffPaise?: number;
  /** Changes whenever the amount changes (an owner correction or a write-off adds one). */
  revision: number;
  /** The energy the station owner entered, priced by the server. */
  amountBasis: "owner_entered" | (string & {});
}

/** not_started, charging, finished, not_applicable, unknown: the state the station recorded, not a reading from the charger. */
export type ChargingInfoState = "not_started" | "charging" | "finished" | "not_applicable" | "unknown" | (string & {});

/** station_reported_estimate (levels the station entered, walk-ins) or booking_request_estimate (levels the driver gave when booking). */
export type ChargingEstimateSource = "station_reported_estimate" | "booking_request_estimate" | (string & {});

export interface ChargingInfo {
  state: ChargingInfoState;
  startedAt?: string;
  finishedAt?: string;
  /** Once charging has started. An estimate of the energy needed, fixed: it does not follow the charge. */
  estimate?: { startSocPercent?: number; targetSocPercent?: number; energyKwh: number; source: ChargingEstimateSource };
  /** Once the station has finished: the energy it entered as delivered. */
  delivered?: { energyKwh: number; source: "owner_entered" | (string & {}) };
}
