import type { ConnectorType } from "@/modules/station/station.types";
import type { Role } from "@/shared/constants/roles";

/** An account as the user service tells it. */
export interface IAccount {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  blocked: boolean;
  createdAt: string;
}

/** A driver's car, as the user service tells it. */
export interface ICarAccount {
  id: string;
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: ConnectorType;
}

export interface IUserServiceClient {
  /** Null when there is no such account. Throws 503 when the user service does not answer. */
  account(userId: string): Promise<IAccount | null>;
  /** The accounts that exist among these ids. */
  accounts(userIds: string[]): Promise<IAccount[]>;
  /** The driver's own car, or null. */
  car(userId: string, carId: string): Promise<ICarAccount | null>;
}
