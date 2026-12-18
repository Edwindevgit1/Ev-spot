import type { ICreateAccountRequestDTO } from "@/dtos/user.dto";
import type { IUser } from "@/models/user/user.model";

/** For the other services. */
export interface IAccountService {
  /** Creates the account, or returns the one that already has this email (a retried sign-up). Owners start pending. */
  create(data: ICreateAccountRequestDTO): Promise<{ user: IUser; created: boolean }>;
  get(userId: string): Promise<IUser>;
}
