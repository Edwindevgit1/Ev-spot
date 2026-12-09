import type { IUser, Role } from "../../../auth/models/user/user.model.js";

export interface IAdminUserRepository {
  /** Every account, newest first. Passwords are never selected. */
  listUsers(): Promise<IUser[]>;
  /** One account for the detail page. The password hash is not selected. Null when unknown. */
  findDetails(userId: string): Promise<IUser | null>;
  /** One account, with its password hash selected so the service can tell whether it can sign in. Null when unknown. */
  findById(userId: string): Promise<IUser | null>;
  /** Sets the role. Null when the id is unknown. */
  setRole(userId: string, role: Role): Promise<IUser | null>;
  /** Sets or clears the block on a driver or station owner. Null when the id is an admin or unknown. */
  setUserBlocked(userId: string, blocked: boolean): Promise<IUser | null>;
  /** Sets or clears the block on an admin account only. Null when the id is not an admin. */
  setAdminBlocked(userId: string, blocked: boolean): Promise<IUser | null>;
}
