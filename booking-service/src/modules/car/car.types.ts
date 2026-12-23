/** What this service reads of a driver's car. The user service owns cars. */
import type { ObjectId } from "bson";
import type { ConnectorType } from "../station/station.types";

export interface ICar {
  _id: ObjectId;
  id: string;
  userId: ObjectId;
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: ConnectorType;
}
