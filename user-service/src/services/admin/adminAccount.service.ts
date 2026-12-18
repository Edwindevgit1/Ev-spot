import { ERROR_CODES } from "@/constants/errorCodes";
import { ADMIN_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IAdminAccountService } from "@/interfaces/service/admin/IAdminAccountService";
import type { IAuthServiceClient } from "@/interfaces/service/clients/IAuthServiceClient";
import type { IUser } from "@/models/user/user.model";
import type { AccountSync } from "@/services/sync/accountSync";

const notFound = (message: string = ADMIN_MESSAGES.USER_NOT_FOUND) => new AppError(message, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);

/**
 * The rules for admins managing accounts. Every change reaches the server's copy of the account (AccountSync), and the
 * server tells the person (blocked, approved, made an admin, ...): the notices follow from the change itself.
 */
export class AdminAccountService implements IAdminAccountService {
  constructor(
    private _users: IUserRepository,
    private _auth: IAuthServiceClient,
    private _sync: AccountSync,
  ) {}

  async listOwners(): Promise<IUser[]> {
    return await this._users.listOwners();
  }

  async listUsers(): Promise<IUser[]> {
    return await this._users.listUsers();
  }

  async getUser(userId: string): Promise<IUser> {
    const user = await this._users.findById(userId);
    if (!user) throw notFound();
    return user;
  }

  async blockUser(actorId: string, userId: string): Promise<IUser> {
    const before = await this.findNonAdmin(actorId, userId);
    const user = await this.saved(this._users.setUserBlocked(userId, true));
    // Blocking an already blocked account changes nothing more.
    if (!before.blocked) await this._auth.revokeSessions(userId);
    return user;
  }

  async unblockUser(actorId: string, userId: string): Promise<IUser> {
    await this.findNonAdmin(actorId, userId);
    return await this.saved(this._users.setUserBlocked(userId, false));
  }

  async makeAdmin(_actorId: string, userId: string): Promise<IUser> {
    const target = await this.getUser(userId);
    if (target.role !== "user") throw new AppError(ADMIN_MESSAGES.MAKE_ADMIN_DRIVERS_ONLY, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    // Admins sign in with email and password, so the account needs both.
    const credentials = await this._auth.credentials(userId);
    if (!credentials.emailVerified || !credentials.hasPassword) throw new AppError(ADMIN_MESSAGES.MAKE_ADMIN_NOT_READY, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return await this.saved(this._users.setRole(userId, "admin"));
  }

  async removeAdmin(actorId: string, userId: string): Promise<IUser> {
    await this.findManageableAdmin(actorId, userId);
    const user = await this.saved(this._users.setRole(userId, "user"));
    // Their admin session must end now, not when its token runs out.
    await this._auth.revokeSessions(userId);
    return user;
  }

  async blockAdmin(actorId: string, userId: string): Promise<IUser> {
    const before = await this.findManageableAdmin(actorId, userId);
    const user = await this.saved(this._users.setAdminBlocked(userId, true), ADMIN_MESSAGES.NOT_AN_ADMIN);
    if (!before.blocked) await this._auth.revokeSessions(userId);
    return user;
  }

  async unblockAdmin(actorId: string, userId: string): Promise<IUser> {
    await this.findManageableAdmin(actorId, userId);
    return await this.saved(this._users.setAdminBlocked(userId, false), ADMIN_MESSAGES.NOT_AN_ADMIN);
  }

  async approveOwner(ownerId: string): Promise<IUser> {
    return await this.saved(this._users.setOwnerStatus(ownerId, "approved"), ADMIN_MESSAGES.OWNER_NOT_FOUND);
  }

  async rejectOwner(ownerId: string): Promise<IUser> {
    return await this.saved(this._users.setOwnerStatus(ownerId, "rejected"), ADMIN_MESSAGES.OWNER_NOT_FOUND);
  }

  async blockOwner(ownerId: string): Promise<IUser> {
    const before = await this._users.findById(ownerId);
    const owner = await this.saved(this._users.setOwnerBlocked(ownerId, true), ADMIN_MESSAGES.OWNER_NOT_FOUND);
    if (!before?.blocked) await this._auth.revokeSessions(ownerId);
    return owner;
  }

  async unblockOwner(ownerId: string): Promise<IUser> {
    return await this.saved(this._users.setOwnerBlocked(ownerId, false), ADMIN_MESSAGES.OWNER_NOT_FOUND);
  }

  // ---- private ----

  /** The saved account, sent on to the server's copy before the admin is answered. */
  private async saved(write: Promise<IUser | null>, missing: string = ADMIN_MESSAGES.USER_NOT_FOUND): Promise<IUser> {
    const user = await write;
    if (!user) throw notFound(missing);
    await this._sync.deliver(user);
    return user;
  }

  /** A driver or station owner that the acting admin may block. Admins themselves are managed by super admins. */
  private async findNonAdmin(actorId: string, userId: string): Promise<IUser> {
    const target = await this.getUser(userId);
    if (target._id.toString() === actorId) throw new AppError(ADMIN_MESSAGES.USER_SELF_BLOCK, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.role === "admin") throw new AppError(ADMIN_MESSAGES.USER_IS_ADMIN, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return target;
  }

  /** The account a super admin may change: an admin who is neither the actor nor another super admin. */
  private async findManageableAdmin(actorId: string, userId: string): Promise<IUser> {
    const target = await this.getUser(userId);
    if (target._id.toString() === actorId) throw new AppError(ADMIN_MESSAGES.SUPER_ADMIN_SELF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.superAdmin) throw new AppError(ADMIN_MESSAGES.SUPER_ADMIN_PROTECTED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.role !== "admin") throw new AppError(ADMIN_MESSAGES.NOT_AN_ADMIN, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return target;
  }
}
