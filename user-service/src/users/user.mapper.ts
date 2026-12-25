import type { AccountDto, OwnerAccountDto, ProfileDto } from "./dto/account.dto";
import type { User } from "./domain/user";

/** Controllers never return an account as it is stored. They return DTOs, so no field leaks by accident. */
export const toProfileDto = (user: User, hasPassword: boolean): ProfileDto => ({
  id: user.id,
  name: user.name,
  email: user.email,
  ...(user.phone ? { phone: user.phone } : {}),
  role: user.role,
  ...(user.ownerStatus ? { ownerStatus: user.ownerStatus } : {}),
  ...(user.superAdmin ? { superAdmin: true } : {}),
  hasPassword,
});

export const toAccountDto = (user: User): AccountDto => ({
  id: user.id,
  name: user.name,
  email: user.email,
  ...(user.phone ? { phone: user.phone } : {}),
  role: user.role,
  ...(user.ownerStatus ? { ownerStatus: user.ownerStatus } : {}),
  blocked: user.blocked,
  ...(user.superAdmin ? { superAdmin: true } : {}),
  emailVerified: user.emailVerified,
  createdAt: user.createdAt.toISOString(),
});

export const toOwnerDto = (user: User): OwnerAccountDto => ({
  id: user.id,
  name: user.name,
  email: user.email,
  ...(user.phone ? { phone: user.phone } : {}),
  ownerStatus: user.ownerStatus ?? "pending",
  blocked: user.blocked,
  createdAt: user.createdAt.toISOString(),
});
