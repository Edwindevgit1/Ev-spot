import { AUTH_MESSAGES } from "../constants/messages";
import type { AuthUser } from "../types/auth.types";

/** The toast shown after signing in. Station owners are told where their review stands. */
export const welcomeMessage = (user: AuthUser): string => {
  if (user.role !== "owner") return AUTH_MESSAGES.WELCOME_BACK;
  const name = user.name.trim().split(/\s+/)[0] ?? user.name;
  const template =
    user.ownerStatus === "approved" ? AUTH_MESSAGES.OWNER_WELCOME_APPROVED
    : user.ownerStatus === "rejected" ? AUTH_MESSAGES.OWNER_WELCOME_REJECTED
    : AUTH_MESSAGES.OWNER_WELCOME_PENDING;
  return template.replace("{name}", name);
};
