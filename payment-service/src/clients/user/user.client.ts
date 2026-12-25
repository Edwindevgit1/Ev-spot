import type { Role } from "../../roles/roles.enum";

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

/** The account figures for the admin dashboard. */
export interface AccountsOverview {
  drivers: number;
  owners: number;
  newDrivers: number;
  /** The newest drivers and owners. */
  recent: { id: string; name: string; role: string; createdAt: string }[];
}

/** What this service asks of the user service. Every call throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class UserClient {
  /** Null when there is no such account. */
  abstract account(userId: string): Promise<Account | null>;

  /** The accounts that exist among these ids. */
  abstract accounts(userIds: string[]): Promise<Account[]>;

  /** Drivers are counted as new when they registered after `newSince`. */
  abstract overview(newSince: Date): Promise<AccountsOverview>;

  /** Who the accounts with these ids are. Unknown ids are left out. */
  async names(userIds: unknown[]): Promise<Map<string, { name: string; email: string }>> {
    return new Map((await this.accounts(userIds.map(String))).map((a) => [a.id, { name: a.name, email: a.email }]));
  }
}
