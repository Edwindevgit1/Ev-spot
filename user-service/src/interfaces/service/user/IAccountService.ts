import type { ICreateAccountRequestDTO } from "@/dtos/user.dto";
import type { IUser } from "@/models/user/user.model";

/** For the other services. */
export interface IAccountService {
  /** Creates the account, or returns the one that already has this email (a retried sign-up). Owners start pending. */
  create(data: ICreateAccountRequestDTO): Promise<{ user: IUser; created: boolean }>;
  get(userId: string): Promise<IUser>;
  /** The accounts that exist among these ids (at most MAX_LOOKUP). Ids with no account are left out. */
  getMany(userIds: string[]): Promise<IUser[]>;
  /** Every station owner. */
  listOwners(): Promise<IUser[]>;
  /** The account figures for the admin dashboard. */
  overview(since: Date): Promise<{ drivers: number; owners: number; newDrivers: number; recent: IUser[] }>;
}
