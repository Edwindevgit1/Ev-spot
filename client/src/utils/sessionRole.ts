import type { Role } from "../types/auth.types";

const KEY = "ev_session_role";

/**
 * Which role's session this browser tab uses. Cookies are shared by all tabs, so the server keeps one pair
 * per role (driver, owner, admin) and this tells it which pair to read. The admin area always uses the admin pair;
 * elsewhere it is whoever signed in on this tab (sessionStorage is per tab).
 */
export function getSessionRole(): Role | null {
  if (window.location.pathname.startsWith("/admin")) return "admin";
  try {
    const stored = sessionStorage.getItem(KEY);
    return stored === "user" || stored === "owner" ? stored : null;
  } catch {
    return null;
  }
}

/** Remember the role this tab signed in as. Admins are recognised by the /admin path instead. */
export function rememberSessionRole(role: Role): void {
  if (role === "admin") return;
  try {
    sessionStorage.setItem(KEY, role);
  } catch {
    /* storage blocked: the server falls back to whichever session exists */
  }
}
