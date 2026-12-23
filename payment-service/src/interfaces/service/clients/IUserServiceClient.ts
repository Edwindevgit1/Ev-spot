import type { Role } from "../../../constants/roles";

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

export interface IUserServiceClient {
  /** Null when there is no such account. Throws 503 when the user service does not answer. */
  account(userId: string): Promise<IAccount | null>;
  /** The accounts that exist among these ids. */
  accounts(userIds: string[]): Promise<IAccount[]>;
  /** Every station owner. */
  owners(): Promise<IAccount[]>;
}
