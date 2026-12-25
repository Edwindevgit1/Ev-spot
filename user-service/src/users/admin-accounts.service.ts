import { HttpStatus, Injectable } from "@nestjs/common";
import { AccountNoticesService } from "../account-notices/account-notices.service";
import { AuthClient } from "../clients/auth/auth.client";
import { ERROR_CODES } from "../constants/error-codes";
import { ADMIN_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { User } from "./domain/user";
import { UserRepository } from "./infrastructure/persistence/user.repository";

const notFound = (message: string = ADMIN_MESSAGES.USER_NOT_FOUND) => new AppError(message, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);

/**
 * The rules for admins managing accounts. `actorId` is the signed-in admin. The person is told of every change that matters to them (blocked,
 * approved, made an admin, ...): the notices follow from the change itself (AccountNoticesService).
 */
@Injectable()
export class AdminAccountsService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly authClient: AuthClient,
    private readonly accountNoticesService: AccountNoticesService,
  ) {}

  async listOwners(): Promise<User[]> {
    return await this.userRepository.listOwners();
  }

  async listUsers(): Promise<User[]> {
    return await this.userRepository.listUsers();
  }

  async getUser(userId: string): Promise<User> {
    const user = await this.userRepository.findById(userId);
    if (!user) throw notFound();
    return user;
  }

  async blockUser(actorId: string, userId: string): Promise<User> {
    const before = await this.findNonAdmin(actorId, userId);
    const user = await this.saved(this.userRepository.setUserBlocked(userId, true));
    // Blocking an already blocked account changes nothing more.
    if (!before.blocked) await this.authClient.revokeSessions(userId);
    return user;
  }

  async unblockUser(actorId: string, userId: string): Promise<User> {
    await this.findNonAdmin(actorId, userId);
    return await this.saved(this.userRepository.setUserBlocked(userId, false));
  }

  /** Super admins only (checked by the guard), like the three after it. */
  async makeAdmin(userId: string): Promise<User> {
    const target = await this.getUser(userId);
    if (target.role !== "user") throw new AppError(ADMIN_MESSAGES.MAKE_ADMIN_DRIVERS_ONLY, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    // Admins sign in with email and password, so the account needs both.
    const credentials = await this.authClient.credentials(userId);
    if (!credentials.emailVerified || !credentials.hasPassword) throw new AppError(ADMIN_MESSAGES.MAKE_ADMIN_NOT_READY, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return await this.saved(this.userRepository.setRole(userId, "admin"));
  }

  async removeAdmin(actorId: string, userId: string): Promise<User> {
    await this.findManageableAdmin(actorId, userId);
    const user = await this.saved(this.userRepository.setRole(userId, "user"));
    // Their admin session must end now, not when its token runs out.
    await this.authClient.revokeSessions(userId);
    return user;
  }

  async blockAdmin(actorId: string, userId: string): Promise<User> {
    const before = await this.findManageableAdmin(actorId, userId);
    const user = await this.saved(this.userRepository.setAdminBlocked(userId, true), ADMIN_MESSAGES.NOT_AN_ADMIN);
    if (!before.blocked) await this.authClient.revokeSessions(userId);
    return user;
  }

  async unblockAdmin(actorId: string, userId: string): Promise<User> {
    await this.findManageableAdmin(actorId, userId);
    return await this.saved(this.userRepository.setAdminBlocked(userId, false), ADMIN_MESSAGES.NOT_AN_ADMIN);
  }

  async approveOwner(ownerId: string): Promise<User> {
    return await this.saved(this.userRepository.setOwnerStatus(ownerId, "approved"), ADMIN_MESSAGES.OWNER_NOT_FOUND);
  }

  async rejectOwner(ownerId: string): Promise<User> {
    return await this.saved(this.userRepository.setOwnerStatus(ownerId, "rejected"), ADMIN_MESSAGES.OWNER_NOT_FOUND);
  }

  async blockOwner(ownerId: string): Promise<User> {
    const before = await this.userRepository.findById(ownerId);
    const owner = await this.saved(this.userRepository.setOwnerBlocked(ownerId, true), ADMIN_MESSAGES.OWNER_NOT_FOUND);
    if (!before?.blocked) await this.authClient.revokeSessions(ownerId);
    return owner;
  }

  async unblockOwner(ownerId: string): Promise<User> {
    return await this.saved(this.userRepository.setOwnerBlocked(ownerId, false), ADMIN_MESSAGES.OWNER_NOT_FOUND);
  }

  // ---- private ----

  /** The saved account. Its owner is told before the admin is answered. */
  private async saved(write: Promise<User | null>, missing: string = ADMIN_MESSAGES.USER_NOT_FOUND): Promise<User> {
    const user = await write;
    if (!user) throw notFound(missing);
    await this.accountNoticesService.deliver(user);
    return user;
  }

  /** A driver or station owner that the acting admin may block. Admins themselves are managed by super admins. */
  private async findNonAdmin(actorId: string, userId: string): Promise<User> {
    const target = await this.getUser(userId);
    if (target.id === actorId) throw new AppError(ADMIN_MESSAGES.USER_SELF_BLOCK, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.role === "admin") throw new AppError(ADMIN_MESSAGES.USER_IS_ADMIN, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return target;
  }

  /** The account a super admin may change: an admin who is neither the actor nor another super admin. */
  private async findManageableAdmin(actorId: string, userId: string): Promise<User> {
    const target = await this.getUser(userId);
    if (target.id === actorId) throw new AppError(ADMIN_MESSAGES.SUPER_ADMIN_SELF, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.superAdmin) throw new AppError(ADMIN_MESSAGES.SUPER_ADMIN_PROTECTED, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.role !== "admin") throw new AppError(ADMIN_MESSAGES.NOT_AN_ADMIN, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return target;
  }
}
