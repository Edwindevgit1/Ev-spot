import type { Role } from "../../../roles/roles.enum";
import type { Noticed, OwnerStatus, User } from "../../domain/user";

export type NewUser = { name: string; email: string; phone?: string; role: Role; ownerStatus?: OwnerStatus; emailVerified: boolean };

/** For the admin dashboard: how many drivers and owners there are, how many drivers are new, and the newest accounts. */
export type UserOverview = { drivers: number; owners: number; newDrivers: number; recent: User[] };

/**
 * What the services may ask of the account store. Only database operations, no business rules. Every write adds 1 to
 * the account's syncVersion, so the person is told (see AccountNoticesService). Ids that are not ids find nothing.
 */
export abstract class UserRepository {
  abstract findById(userId: string): Promise<User | null>;

  /** The accounts that exist among these ids. A malformed id is left out. */
  abstract findByIds(userIds: string[]): Promise<User[]>;

  /** Creates the account, or returns the one that already has this email. */
  abstract createOrFind(data: NewUser): Promise<{ user: User; created: boolean }>;

  abstract updateProfile(userId: string, set: { name?: string; phone?: string }, unset: { phone?: true }): Promise<User | null>;

  /** Newest first. */
  abstract listUsers(): Promise<User[]>;

  /** Those waiting for approval first. */
  abstract listOwners(): Promise<User[]>;

  abstract setRole(userId: string, role: Role): Promise<User | null>;

  /** Drivers and owners only. */
  abstract setUserBlocked(userId: string, blocked: boolean): Promise<User | null>;

  /** Admins only. */
  abstract setAdminBlocked(userId: string, blocked: boolean): Promise<User | null>;

  /** Owners only. */
  abstract setOwnerBlocked(ownerId: string, blocked: boolean): Promise<User | null>;

  abstract setOwnerStatus(ownerId: string, status: OwnerStatus): Promise<User | null>;

  /** Accounts whose newest change the person has not been told of. */
  abstract findUnsynced(limit: number): Promise<User[]>;

  /** Records what the person has been told, as of this version. Never moves backwards. */
  abstract markNoticed(userId: string, version: number, noticed: Noticed): Promise<void>;

  /** `since`: from when a driver is new. `limit`: how many of the newest accounts. */
  abstract overview(since: Date, limit: number): Promise<UserOverview>;
}
