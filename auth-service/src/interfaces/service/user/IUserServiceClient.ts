import type { IAccountDTO, ICreateAccountDTO } from "@/dtos/account.dto";

/** What this service asks of the user service. Both throw UPSTREAM_UNAVAILABLE when it does not answer. */
export interface IUserServiceClient {
  /** Creates the account, or returns the one that already has this email. */
  create(data: ICreateAccountDTO): Promise<IAccountDTO>;
  /** Null when there is no such account. */
  getById(userId: string): Promise<IAccountDTO | null>;
}
