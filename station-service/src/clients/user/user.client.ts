import type { Role } from "../../roles/roles.enum";
import type { ConnectorType } from "../../stations/domain/station";

/** What an admin decided about an owner. */
export const ACCOUNT_STANDINGS = ["pending", "approved", "rejected"] as const;
export type AccountStanding = (typeof ACCOUNT_STANDINGS)[number];

/** An account as the user service tells it. */
export interface Account {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: AccountStanding;
  blocked: boolean;
  createdAt: string;
}

/** A driver's car, as the user service tells it. */
export interface Car {
  id: string;
  nickname: string;
  connectorType: ConnectorType;
}

/** What this service asks of the user service. Throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class UserClient {
  /** Null when there is no such account. */
  abstract account(userId: string): Promise<Account | null>;

  /** The accounts that exist among these ids. */
  abstract accounts(userIds: string[]): Promise<Account[]>;

  /** Every station owner's account. */
  abstract owners(): Promise<Account[]>;

  /** The driver's own car, or null. */
  abstract car(userId: string, carId: string): Promise<Car | null>;
}
