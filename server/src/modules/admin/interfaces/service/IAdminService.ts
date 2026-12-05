import type { IUser } from "../../../auth/models/user/user.model.js";

export interface IAdminService {
  listOwners(): Promise<IUser[]>;
  /** Approving an already approved owner is fine and changes nothing. */
  approveOwner(ownerId: string): Promise<IUser>;
}
