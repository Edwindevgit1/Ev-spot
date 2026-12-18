import type { IAccountSyncRequestDTO } from "../../dtos/account.dto.js";

export interface IAccountSyncService {
  /** Stores this version of the account unless a newer one is already here, then tells the person what changed. */
  apply(change: IAccountSyncRequestDTO): Promise<"applied" | "stale">;
}
