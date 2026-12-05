import type { IUser } from "../../../auth/models/user/user.model.js";

export interface IAdminOwnerRepository {
  /** Every station owner. Pending ones first, then newest. */
  listOwners(): Promise<IUser[]>;
  /** Marks an owner approved. Null when the id is not a station owner. */
  approveOwner(ownerId: string): Promise<IUser | null>;
  /** Marks an owner rejected. Null when the id is not a station owner. */
  rejectOwner(ownerId: string): Promise<IUser | null>;
  /** Sets or clears the block. Null when the id is not a station owner. */
  setBlocked(ownerId: string, blocked: boolean): Promise<IUser | null>;
}
