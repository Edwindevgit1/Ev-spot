import type { IAccountDTO } from "@/dtos/user.dto";

/** What this service tells the EV Spot server. */
export interface IServerClient {
  /** Hands the server this version of the account. True when it was taken. Never throws. */
  syncAccount(account: IAccountDTO, version: number): Promise<boolean>;
}
