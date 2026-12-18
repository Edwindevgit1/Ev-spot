import type { IUser } from "../../../auth/models/user/user.model.js";

/** Reads of this server's copy of accounts, for the admin pages that stay here (a user's activity, the payment ledger). */
export interface IAdminUserRepository {
  /** One account for the detail page. Null when unknown. */
  findDetails(userId: string): Promise<IUser | null>;
  /** The name and role of these accounts, for the admin ledger. Unknown ids are left out. */
  listNames(userIds: string[]): Promise<Pick<IUser, "_id" | "name" | "role">[]>;
}
