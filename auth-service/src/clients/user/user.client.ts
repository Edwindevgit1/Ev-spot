import type { OwnerStatus } from "../../accounts/domain/account";
import type { Role } from "../../roles/roles.enum";

/** An account as the user service returns it (user-service/src/users/dto/account.dto.ts, AccountDto). */
export interface AccountRecord {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: OwnerStatus;
  blocked: boolean;
  superAdmin?: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface NewAccountRecord {
  name: string;
  email: string;
  phone?: string;
  role: Role;
}

/** What this service asks of the user service, which owns accounts. Throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class UserClient {
  /** Creates the account, or returns the one that already has this email. */
  abstract create(data: NewAccountRecord): Promise<AccountRecord>;

  abstract getById(userId: string): Promise<AccountRecord | null>;
}
