import type { IUser } from "../../../auth/models/user/user.model.js";

export interface IAdminService {
  listOwners(): Promise<IUser[]>;
  /** Approving an already approved owner is fine and changes nothing. */
  approveOwner(ownerId: string): Promise<IUser>;
  /** Rejecting an owner tells them by notification. Rejecting again changes nothing. */
  rejectOwner(ownerId: string): Promise<IUser>;
  /** Blocking ends the owner's sessions and tells them. Blocking an already blocked owner changes nothing. */
  blockOwner(ownerId: string): Promise<IUser>;
  unblockOwner(ownerId: string): Promise<IUser>;
}
