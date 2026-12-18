import mongoose from "mongoose";
import { ADMIN_MESSAGES, WELCOME_MESSAGES } from "../../../shared/constants/messages.js";
import { type IUser, User } from "../../auth/models/user/user.model.js";
import type { IAccountDTO, IAccountSyncRequestDTO } from "../dtos/account.dto.js";
import type { IAccountSyncService } from "../interfaces/service/IAccountSyncService.js";

type Notify = (userId: string, title: string, body: string) => Promise<void>;
type Copy = Pick<IUser, "role" | "ownerStatus" | "blocked">;

/** What to tell the person about this change, if anything. The same words the admin actions used before they moved. */
export function noticesFor(before: Copy | null, after: IAccountDTO): [string, string][] {
  if (!before) {
    if (after.role === "admin") return [];
    return after.role === "owner" ? [[WELCOME_MESSAGES.OWNER_TITLE, WELCOME_MESSAGES.OWNER_BODY]] : [[WELCOME_MESSAGES.DRIVER_TITLE, WELCOME_MESSAGES.DRIVER_BODY]];
  }
  const notices: [string, string][] = [];
  if (before.role !== "admin" && after.role === "admin") notices.push([ADMIN_MESSAGES.ADMIN_GRANTED_TITLE, ADMIN_MESSAGES.ADMIN_GRANTED_BODY]);
  if (before.role === "admin" && after.role !== "admin") notices.push([ADMIN_MESSAGES.ADMIN_REMOVED_TITLE, ADMIN_MESSAGES.ADMIN_REMOVED_BODY]);
  if (!!before.blocked !== after.blocked) {
    const m = ADMIN_MESSAGES;
    const [blocked, unblocked] =
      after.role === "admin"
        ? [[m.ADMIN_BLOCKED_TITLE, m.ADMIN_BLOCKED_BODY] as const, [m.ADMIN_UNBLOCKED_TITLE, m.ADMIN_UNBLOCKED_BODY] as const]
        : after.role === "owner"
          ? [[m.OWNER_BLOCKED_TITLE, m.OWNER_BLOCKED_BODY] as const, [m.OWNER_UNBLOCKED_TITLE, m.OWNER_UNBLOCKED_BODY] as const]
          : [[m.USER_BLOCKED_TITLE, m.USER_BLOCKED_BODY] as const, [m.USER_UNBLOCKED_TITLE, m.USER_UNBLOCKED_BODY] as const];
    notices.push([...(after.blocked ? blocked : unblocked)]);
  }
  if (after.role === "owner" && before.ownerStatus !== after.ownerStatus) {
    if (after.ownerStatus === "approved") notices.push([ADMIN_MESSAGES.OWNER_APPROVED_TITLE, ADMIN_MESSAGES.OWNER_APPROVED_BODY]);
    if (after.ownerStatus === "rejected") notices.push([ADMIN_MESSAGES.OWNER_REJECTED_TITLE, ADMIN_MESSAGES.OWNER_REJECTED_BODY]);
  }
  return notices;
}

/** Keeps this server's copy of each account (see the User model) in step with the user service. */
export class AccountSyncService implements IAccountSyncService {
  constructor(private _notify: Notify) {}

  async apply({ account, version }: IAccountSyncRequestDTO): Promise<"applied" | "stale"> {
    const before = await User.findById(account.id).select("role ownerStatus blocked syncVersion").lean<Copy & { syncVersion?: number }>();
    if (before?.syncVersion !== undefined && before.syncVersion >= version) return "stale";

    const set: Record<string, unknown> = {
      name: account.name,
      email: account.email,
      role: account.role,
      blocked: account.blocked,
      emailVerified: account.emailVerified,
      superAdmin: !!account.superAdmin,
      syncVersion: version,
      createdAt: new Date(account.createdAt),
      updatedAt: new Date(),
    };
    const unset: Record<string, ""> = {};
    for (const key of ["phone", "ownerStatus"] as const) {
      if (account[key] !== undefined) set[key] = account[key];
      else unset[key] = "";
    }
    try {
      // The version is in the filter, so of two changes racing here only the newer one is stored.
      const r = await User.updateOne(
        { _id: new mongoose.Types.ObjectId(account.id), $or: [{ syncVersion: { $lt: version } }, { syncVersion: { $exists: false } }] },
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { upsert: true, timestamps: false, runValidators: true },
      );
      if (r.matchedCount === 0 && r.upsertedCount === 0) return "stale";
    } catch (e) {
      // The copy exists with a newer version, so the upsert tried to insert a second one: this change is old.
      if ((e as { code?: number }).code === 11000) return "stale";
      throw e;
    }

    // At most once: if this process stops right here, a repeat of this version is old and tells nobody.
    for (const [title, body] of noticesFor(before, account)) await this._notify(account.id, title, body);
    return "applied";
  }
}
