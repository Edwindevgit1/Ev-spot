import type { IUser } from "../../auth/models/user/user.model.js";

/** An account as the user service sends it (user-service/src/dtos/user.dto.ts, IAccountDTO). */
export interface IAccountDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: IUser["role"];
  ownerStatus?: IUser["ownerStatus"];
  blocked: boolean;
  superAdmin?: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface IAccountSyncRequestDTO {
  account: IAccountDTO;
  /** Goes up by one with every change in the user service. */
  version: number;
}
