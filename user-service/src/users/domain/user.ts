import type { Role } from "../../roles/roles.enum";

export const OWNER_STATUSES = ["pending", "approved", "rejected"] as const;
export type OwnerStatus = (typeof OWNER_STATUSES)[number];

/** The parts of an account whose changes the person is told about. */
export interface Noticed {
  role: Role;
  ownerStatus?: OwnerStatus;
  blocked: boolean;
}

/**
 * One EV Spot account: who it is and what it may do. The password, Google link and sessions belong to the auth service,
 * under the same id.
 */
export class User {
  id: string;
  name: string;
  email: string;
  /** Mobile number, digits with an optional leading +. Required for owners. */
  phone?: string;
  role: Role;
  /** Owners need admin approval before they can list stations. */
  ownerStatus?: OwnerStatus;
  /** A blocked account cannot use EV Spot until an admin unblocks it. */
  blocked: boolean;
  /** Only on admin accounts. A super admin manages other admins. Set with `npm run superadmin:grant`. */
  superAdmin: boolean;
  /** Accounts are created only after their email code is entered, so this is true for every one. */
  emailVerified: boolean;
  /**
   * The outbox for what the person is told about their account. Every change adds 1 to syncVersion in the same update (one
   * document, so it is atomic without a transaction); `noticed` is the state they were last told of (see
   * AccountNoticesService).
   */
  syncVersion: number;
  noticed: Noticed | null;
  createdAt: Date;
  updatedAt: Date;
}
