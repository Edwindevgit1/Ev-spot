import { WELCOME_MESSAGES, NOTICE_MESSAGES } from "@/constants/messages";
import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { INotificationServiceClient } from "@/interfaces/service/clients/INotificationServiceClient";
import type { INoticed, IUser } from "@/models/user/user.model";
import { Logger } from "@/utils/logger";

const BATCH = 100;

export interface IAccountNotice {
  /** Names the kind of news, part of the notice's key. */
  kind: string;
  title: string;
  body: string;
}

/** What to tell the person about the difference between what they were last told and what their account is now. */
export function noticesFor(before: INoticed | null, after: INoticed): IAccountNotice[] {
  const m = NOTICE_MESSAGES;
  const w = WELCOME_MESSAGES;
  if (!before) {
    if (after.role === "admin") return [];
    return [after.role === "owner" ? { kind: "welcome", title: w.OWNER_TITLE, body: w.OWNER_BODY } : { kind: "welcome", title: w.DRIVER_TITLE, body: w.DRIVER_BODY }];
  }
  const notices: IAccountNotice[] = [];
  if (before.role !== "admin" && after.role === "admin") notices.push({ kind: "admin", title: m.ADMIN_GRANTED_TITLE, body: m.ADMIN_GRANTED_BODY });
  if (before.role === "admin" && after.role !== "admin") notices.push({ kind: "unadmin", title: m.ADMIN_REMOVED_TITLE, body: m.ADMIN_REMOVED_BODY });
  if (!!before.blocked !== !!after.blocked) {
    const [blocked, unblocked] =
      after.role === "admin"
        ? [[m.ADMIN_BLOCKED_TITLE, m.ADMIN_BLOCKED_BODY] as const, [m.ADMIN_UNBLOCKED_TITLE, m.ADMIN_UNBLOCKED_BODY] as const]
        : after.role === "owner"
          ? [[m.OWNER_BLOCKED_TITLE, m.OWNER_BLOCKED_BODY] as const, [m.OWNER_UNBLOCKED_TITLE, m.OWNER_UNBLOCKED_BODY] as const]
          : [[m.USER_BLOCKED_TITLE, m.USER_BLOCKED_BODY] as const, [m.USER_UNBLOCKED_TITLE, m.USER_UNBLOCKED_BODY] as const];
    const [title, body] = after.blocked ? blocked : unblocked;
    notices.push({ kind: after.blocked ? "block" : "unblock", title, body });
  }
  if (after.role === "owner" && before.ownerStatus !== after.ownerStatus) {
    if (after.ownerStatus === "approved") notices.push({ kind: "approve", title: m.OWNER_APPROVED_TITLE, body: m.OWNER_APPROVED_BODY });
    if (after.ownerStatus === "rejected") notices.push({ kind: "reject", title: m.OWNER_REJECTED_TITLE, body: m.OWNER_REJECTED_BODY });
  }
  return notices;
}

const stateOf = (user: IUser): INoticed => ({ role: user.role, blocked: !!user.blocked, ...(user.ownerStatus ? { ownerStatus: user.ownerStatus } : {}) });

/**
 * Tells people about changes to their account: the transactional outbox, kept on the account itself. Every change adds 1
 * to syncVersion; syncedVersion and `noticed` record the version and state the person was last told of. A notice is sent
 * right after the change is saved, so in the normal case it is there before the admin's request is answered; one the
 * notification service did not take is sent again on a timer. Its key names the account, the news and the version, so a
 * repeat is shown once.
 */
export class AccountNotices {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private _users: IUserRepository,
    private _notifications: INotificationServiceClient,
  ) {}

  /** Sends what this version of the account calls for. Never throws: on failure the timer sends it again. */
  async deliver(user: IUser): Promise<void> {
    try {
      const id = user._id.toString();
      const now = stateOf(user);
      for (const { kind, title, body } of noticesFor(user.noticed ?? null, now)) {
        const key = kind === "welcome" ? `a:${id}:welcome` : `a:${id}:${kind}:${user.syncVersion}`;
        if (!(await this._notifications.deliver({ key, userId: id, title, body, createdAt: user.updatedAt }))) return;
      }
      await this._users.markNoticed(id, user.syncVersion, now);
    } catch (e) {
      Logger.error("Could not record an account notice as delivered", e);
    }
  }

  /** One pass over everything not yet told. Returns how many accounts it looked at. */
  async sweep(): Promise<number> {
    if (this._running) return 0;
    this._running = true;
    try {
      const pending = await this._users.findUnsynced(BATCH);
      for (const user of pending) await this.deliver(user);
      return pending.length;
    } catch (e) {
      Logger.error("Account notice pass failed", e);
      return 0;
    } finally {
      this._running = false;
    }
  }

  start(intervalMs: number): void {
    if (this._timer || intervalMs <= 0) return;
    this._timer = setInterval(() => void this.sweep(), intervalMs);
    this._timer.unref();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
}
