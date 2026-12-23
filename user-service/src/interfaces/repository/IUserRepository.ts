import type { INoticed, IUser, OwnerStatus, Role } from "@/models/user/user.model";

/**
 * What the services may ask of the account store. Only database operations, no business rules. Every write adds 1 to
 * the account's syncVersion, so the person is told (see AccountNotices).
 */
export interface IUserRepository {
  findById(userId: string): Promise<IUser | null>;
  /** The accounts that exist among these ids. A malformed id is left out. */
  findByIds(userIds: string[]): Promise<IUser[]>;
  /** Creates the account, or returns the one that already has this email. */
  createOrFind(data: Pick<IUser, "name" | "email" | "role" | "emailVerified"> & { phone?: string; ownerStatus?: OwnerStatus }): Promise<{ user: IUser; created: boolean }>;
  updateProfile(userId: string, set: { name?: string; phone?: string }, unset: { phone?: true }): Promise<IUser | null>;
  listUsers(): Promise<IUser[]>;
  listOwners(): Promise<IUser[]>;
  setRole(userId: string, role: Role): Promise<IUser | null>;
  /** Drivers and owners only. */
  setUserBlocked(userId: string, blocked: boolean): Promise<IUser | null>;
  /** Admins only. */
  setAdminBlocked(userId: string, blocked: boolean): Promise<IUser | null>;
  /** Owners only. */
  setOwnerBlocked(ownerId: string, blocked: boolean): Promise<IUser | null>;
  setOwnerStatus(ownerId: string, status: OwnerStatus): Promise<IUser | null>;
  /** Accounts whose newest change the person has not been told of. */
  findUnsynced(limit: number): Promise<IUser[]>;
  /** Records what the person has been told, as of this version. Never moves backwards. */
  markNoticed(userId: string, version: number, noticed: INoticed): Promise<void>;
  /** For the admin dashboard: how many drivers and owners there are, new drivers since `since`, and the newest accounts. */
  overview(since: Date, limit: number): Promise<{ drivers: number; owners: number; newDrivers: number; recent: IUser[] }>;
}
