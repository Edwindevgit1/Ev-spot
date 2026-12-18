import type { IUser } from "@/models/user/user.model";

/** Admins managing accounts. `actorId` is the signed-in admin. */
export interface IAdminAccountService {
  listOwners(): Promise<IUser[]>;
  listUsers(): Promise<IUser[]>;
  getUser(userId: string): Promise<IUser>;
  blockUser(actorId: string, userId: string): Promise<IUser>;
  unblockUser(actorId: string, userId: string): Promise<IUser>;
  /** Super admins only (checked by the route). */
  makeAdmin(actorId: string, userId: string): Promise<IUser>;
  removeAdmin(actorId: string, userId: string): Promise<IUser>;
  blockAdmin(actorId: string, userId: string): Promise<IUser>;
  unblockAdmin(actorId: string, userId: string): Promise<IUser>;
  approveOwner(ownerId: string): Promise<IUser>;
  rejectOwner(ownerId: string): Promise<IUser>;
  blockOwner(ownerId: string): Promise<IUser>;
  unblockOwner(ownerId: string): Promise<IUser>;
}
