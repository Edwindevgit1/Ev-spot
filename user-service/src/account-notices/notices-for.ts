import { NOTICE_MESSAGES, WELCOME_MESSAGES } from "../constants/messages";
import type { Noticed } from "../users/domain/user";

export interface AccountNotice {
  /** Names the kind of news, part of the notice's key. */
  kind: string;
  title: string;
  body: string;
}

/** What to tell the person about the difference between what they were last told and what their account is now. */
export function noticesFor(before: Noticed | null, after: Noticed): AccountNotice[] {
  const m = NOTICE_MESSAGES;
  const w = WELCOME_MESSAGES;
  if (!before) {
    if (after.role === "admin") return [];
    return [after.role === "owner" ? { kind: "welcome", title: w.OWNER_TITLE, body: w.OWNER_BODY } : { kind: "welcome", title: w.DRIVER_TITLE, body: w.DRIVER_BODY }];
  }
  const notices: AccountNotice[] = [];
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
