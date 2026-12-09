import type { IUser } from "../../../auth/models/user/user.model.js";

export interface IAdminService {
  listOwners(): Promise<IUser[]>;
  /** Every account, newest first. Read only. */
  listUsers(): Promise<IUser[]>;
  /** Any admin can block a driver or station owner. Blocking ends their sessions and tells them. Admins are refused. */
  blockUser(actorId: string, userId: string): Promise<IUser>;
  unblockUser(actorId: string, userId: string): Promise<IUser>;
  /** One account for the detail page. */
  getUser(userId: string): Promise<IUser>;
  /** Super admin only (checked by the route). Drivers with a verified email and a password become admins. */
  makeAdmin(actorId: string, userId: string): Promise<IUser>;
  /** Super admin only. Ends the admin's sessions. Super admin accounts and the actor's own account are refused. */
  removeAdmin(actorId: string, userId: string): Promise<IUser>;
  /** Super admin only. Ends the admin's sessions and tells them. */
  blockAdmin(actorId: string, userId: string): Promise<IUser>;
  unblockAdmin(actorId: string, userId: string): Promise<IUser>;
  /** Approving an already approved owner is fine and changes nothing. */
  approveOwner(ownerId: string): Promise<IUser>;
  /** Rejecting an owner tells them by notification. Rejecting again changes nothing. */
  rejectOwner(ownerId: string): Promise<IUser>;
  /** Blocking ends the owner's sessions and tells them. Blocking an already blocked owner changes nothing. */
  blockOwner(ownerId: string): Promise<IUser>;
  unblockOwner(ownerId: string): Promise<IUser>;
}
