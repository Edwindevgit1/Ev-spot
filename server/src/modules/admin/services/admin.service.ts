import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IUser } from "../../auth/models/user/user.model.js";
import type { IAdminOwnerRepository } from "../interfaces/repository/IAdminOwnerRepository.js";
import type { IAdminUserRepository } from "../interfaces/repository/IAdminUserRepository.js";
import type { IAdminService } from "../interfaces/service/IAdminService.js";

export class AdminService implements IAdminService {
  constructor(
    private _owners: IAdminOwnerRepository,
    private _users: IAdminUserRepository,
    /** Tells a user something (the user module's notifications). Must not throw. */
    private _notify: (userId: string, title: string, body: string) => Promise<void>,
    /** Ends every session the user has. Used when an owner is blocked. */
    private _revokeSessions: (userId: string) => Promise<void>,
  ) {}

  async listOwners(): Promise<IUser[]> {
    return await this._owners.listOwners();
  }

  async listUsers(): Promise<IUser[]> {
    return await this._users.listUsers();
  }

  async blockUser(actorId: string, userId: string): Promise<IUser> {
    const before = await this.findNonAdmin(actorId, userId);
    const user = await this._users.setUserBlocked(userId, true);
    if (!user) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    // Blocking an already blocked account changes nothing and does not notify again.
    if (!before.blocked) {
      await this._revokeSessions(userId);
      await this._notify(userId, ADMIN_MESSAGES.USER_BLOCKED_TITLE, ADMIN_MESSAGES.USER_BLOCKED_BODY);
    }
    return user;
  }

  async unblockUser(actorId: string, userId: string): Promise<IUser> {
    const before = await this.findNonAdmin(actorId, userId);
    const user = await this._users.setUserBlocked(userId, false);
    if (!user) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (before.blocked) {
      await this._notify(userId, ADMIN_MESSAGES.USER_UNBLOCKED_TITLE, ADMIN_MESSAGES.USER_UNBLOCKED_BODY);
    }
    return user;
  }

  /** A driver or station owner that the acting admin may block. Admins themselves are managed by super admins. */
  private async findNonAdmin(actorId: string, userId: string): Promise<IUser> {
    const target = await this._users.findById(userId);
    if (!target) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (target._id.toString() === actorId) throw new AppError(ADMIN_MESSAGES.USER_SELF_BLOCK, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.role === "admin") throw new AppError(ADMIN_MESSAGES.USER_IS_ADMIN, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return target;
  }

  async getUser(userId: string): Promise<IUser> {
    const user = await this._users.findDetails(userId);
    if (!user) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return user;
  }

  async makeAdmin(actorId: string, userId: string): Promise<IUser> {
    const target = await this._users.findById(userId);
    if (!target) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (target.role !== "user") throw new AppError(ADMIN_MESSAGES.MAKE_ADMIN_DRIVERS_ONLY, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    // Admins sign in with email and password, so the account needs both.
    if (!target.emailVerified || !target.passwordHash) throw new AppError(ADMIN_MESSAGES.MAKE_ADMIN_NOT_READY, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const user = await this._users.setRole(userId, "admin");
    if (!user) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    await this._notify(userId, ADMIN_MESSAGES.ADMIN_GRANTED_TITLE, ADMIN_MESSAGES.ADMIN_GRANTED_BODY);
    return user;
  }

  async removeAdmin(actorId: string, userId: string): Promise<IUser> {
    await this.findManageableAdmin(actorId, userId);
    const user = await this._users.setRole(userId, "user");
    if (!user) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    // Their admin session must end now, not when its token runs out.
    await this._revokeSessions(userId);
    await this._notify(userId, ADMIN_MESSAGES.ADMIN_REMOVED_TITLE, ADMIN_MESSAGES.ADMIN_REMOVED_BODY);
    return user;
  }

  async blockAdmin(actorId: string, userId: string): Promise<IUser> {
    const before = await this.findManageableAdmin(actorId, userId);
    const user = await this._users.setAdminBlocked(userId, true);
    if (!user) throw new AppError(ADMIN_MESSAGES.NOT_AN_ADMIN, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    // Blocking an already blocked admin changes nothing and does not notify again.
    if (!before.blocked) {
      await this._revokeSessions(userId);
      await this._notify(userId, ADMIN_MESSAGES.ADMIN_BLOCKED_TITLE, ADMIN_MESSAGES.ADMIN_BLOCKED_BODY);
    }
    return user;
  }

  async unblockAdmin(actorId: string, userId: string): Promise<IUser> {
    const before = await this.findManageableAdmin(actorId, userId);
    const user = await this._users.setAdminBlocked(userId, false);
    if (!user) throw new AppError(ADMIN_MESSAGES.NOT_AN_ADMIN, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (before.blocked) {
      await this._notify(userId, ADMIN_MESSAGES.ADMIN_UNBLOCKED_TITLE, ADMIN_MESSAGES.ADMIN_UNBLOCKED_BODY);
    }
    return user;
  }

  /** The account a super admin may change: an admin who is neither the actor nor another super admin. */
  private async findManageableAdmin(actorId: string, userId: string): Promise<IUser> {
    const target = await this._users.findById(userId);
    if (!target) throw new AppError(ADMIN_MESSAGES.USER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (target._id.toString() === actorId) throw new AppError(ADMIN_MESSAGES.SUPER_ADMIN_SELF, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.superAdmin) throw new AppError(ADMIN_MESSAGES.SUPER_ADMIN_PROTECTED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    if (target.role !== "admin") throw new AppError(ADMIN_MESSAGES.NOT_AN_ADMIN, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return target;
  }

  async approveOwner(ownerId: string): Promise<IUser> {
    const before = (await this._owners.listOwners()).find((o) => o._id.toString() === ownerId);
    const owner = await this._owners.approveOwner(ownerId);
    if (!owner) throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    // Only the first approval notifies the owner.
    if (before?.ownerStatus !== "approved") {
      await this._notify(owner._id.toString(), ADMIN_MESSAGES.OWNER_APPROVED_TITLE, ADMIN_MESSAGES.OWNER_APPROVED_BODY);
    }
    return owner;
  }

  async blockOwner(ownerId: string): Promise<IUser> {
    const before = (await this._owners.listOwners()).find((o) => o._id.toString() === ownerId);
    const owner = await this._owners.setBlocked(ownerId, true);
    if (!owner) throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (!before?.blocked) {
      await this._revokeSessions(owner._id.toString());
      await this._notify(owner._id.toString(), ADMIN_MESSAGES.OWNER_BLOCKED_TITLE, ADMIN_MESSAGES.OWNER_BLOCKED_BODY);
    }
    return owner;
  }

  async unblockOwner(ownerId: string): Promise<IUser> {
    const before = (await this._owners.listOwners()).find((o) => o._id.toString() === ownerId);
    const owner = await this._owners.setBlocked(ownerId, false);
    if (!owner) throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (before?.blocked) {
      await this._notify(owner._id.toString(), ADMIN_MESSAGES.OWNER_UNBLOCKED_TITLE, ADMIN_MESSAGES.OWNER_UNBLOCKED_BODY);
    }
    return owner;
  }

  async rejectOwner(ownerId: string): Promise<IUser> {
    const before = (await this._owners.listOwners()).find((o) => o._id.toString() === ownerId);
    const owner = await this._owners.rejectOwner(ownerId);
    if (!owner) throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    // Only the first rejection notifies the owner.
    if (before?.ownerStatus !== "rejected") {
      await this._notify(owner._id.toString(), ADMIN_MESSAGES.OWNER_REJECTED_TITLE, ADMIN_MESSAGES.OWNER_REJECTED_BODY);
    }
    return owner;
  }
}
