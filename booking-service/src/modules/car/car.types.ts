/** What this service reads of a driver's car. The EV Spot server owns cars. */
import type { Types } from "mongoose";
import type { ConnectorType } from "../station/station.types";

export interface ICar {
  _id: Types.ObjectId;
  id: string;
  userId: Types.ObjectId;
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: ConnectorType;
}
