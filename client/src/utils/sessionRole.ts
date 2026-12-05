import type { AuthUser } from "../types/auth.types";

const KEY = "ev_session_role";

/**
 * Which session this browser tab uses. Cookies are shared by all tabs, and each signed-in account has its own
 * session on the server. The admin area always uses the admin session ("admin"). Elsewhere it is the account this
 * tab signed in as (sessionStorage is per tab, so two tabs can be two different drivers).
 */
export function getSessionKey(): string | null {
  if (window.location.pathname.startsWith("/admin")) return "admin";
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Remember the account this tab signed in as. Admins are recognised by the /admin path instead. */
export function rememberSessionAccount(user: AuthUser): void {
  if (user.role === "admin") return;
  try {
    sessionStorage.setItem(KEY, user.id);
  } catch {
    /* storage blocked: the server falls back to whichever session exists */
  }
}
