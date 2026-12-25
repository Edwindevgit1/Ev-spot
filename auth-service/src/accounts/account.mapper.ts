import type { Account } from "./domain/account";
import type { AccountDto } from "./dto/account.dto";

/** Controllers never return an account as it is. They return a DTO, so no field leaks by accident. */
export const toAccountDto = (account: Account): AccountDto => ({
  id: account.id,
  name: account.name,
  email: account.email,
  ...(account.phone ? { phone: account.phone } : {}),
  role: account.role,
  ...(account.ownerStatus ? { ownerStatus: account.ownerStatus } : {}),
  ...(account.superAdmin ? { superAdmin: true } : {}),
  hasPassword: !account.googleId || !!account.passwordHash,
});
