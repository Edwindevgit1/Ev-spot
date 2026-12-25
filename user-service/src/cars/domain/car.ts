/** The charging connectors EV Spot knows, the same as the station service's. */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

/** A driver can keep this many cars. Keeps the list short and the matching work small. */
export const MAX_CARS_PER_USER = 10;

/** What a driver enters for a car. */
export interface CarInput {
  nickname: string;
  registrationNumber: string;
  batteryKwh: number;
  connectorType: ConnectorType;
}

export class Car {
  id: string;
  /** The driver who saved the car. */
  userId: string;
  /** The name the driver gives the car, e.g. "Fortuner". */
  nickname: string;
  /** Registration number as the driver typed it, in capitals, e.g. KL-07-AB-1234. */
  registrationNumber?: string;
  /** Usable battery capacity in kWh, e.g. 40.5. */
  batteryKwh?: number;
  /** The charging connector the car uses. Only stations with this connector match it. */
  connectorType: ConnectorType;
}
