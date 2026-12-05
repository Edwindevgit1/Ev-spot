import type { IUser } from "../../../auth/models/user/user.model.js";

export interface IAdminOwnerRepository {
  /** Every station owner. Pending ones first, then newest. */
  listOwners(): Promise<IUser[]>;
  /** Marks an owner approved. Null when the id is not a station owner. */
  approveOwner(ownerId: string): Promise<IUser | null>;
}
