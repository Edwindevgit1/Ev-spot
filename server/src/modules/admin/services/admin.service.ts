import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IUser } from "../../auth/models/user/user.model.js";
import type { IAdminOwnerRepository } from "../interfaces/repository/IAdminOwnerRepository.js";
import type { IAdminService } from "../interfaces/service/IAdminService.js";

export class AdminService implements IAdminService {
  constructor(
    private _owners: IAdminOwnerRepository,
    /** Tells a user something (the user module's notifications). Must not throw. */
    private _notify: (userId: string, title: string, body: string) => Promise<void>,
    /** Ends every session the user has. Used when an owner is blocked. */
    private _revokeSessions: (userId: string) => Promise<void>,
  ) {}

  async listOwners(): Promise<IUser[]> {
    return await this._owners.listOwners();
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
