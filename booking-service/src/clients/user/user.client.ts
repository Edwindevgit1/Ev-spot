import type { Role } from "../../roles/roles.enum";
import type { ConnectorType } from "../station/station";

/** An account as the user service tells it. */
export interface Account {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  blocked: boolean;
  createdAt: string;
}

/** A driver's car as the user service tells it. */
export interface CarAccount {
  id: string;
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: ConnectorType;
}

/** What this service asks of the user service. Every call throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class UserClient {
  /** Null when there is no such account. */
  abstract account(userId: string): Promise<Account | null>;

  /** The accounts that exist among these ids. */
  abstract accounts(userIds: string[]): Promise<Account[]>;

  /** The driver's own car, or null. */
  abstract car(userId: string, carId: string): Promise<CarAccount | null>;
}
