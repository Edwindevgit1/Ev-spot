import type { AuthUser } from "../types/auth.types";

const KEY = "ev_session_role";
/** The owner this tab signed in as, kept apart so that owner pages never take a driver's session. */
const TAB_OWNER = "ev_session_owner";
/** The accounts last signed in on this browser. Unlike the tab's own note, these outlive the tab. */
const LAST_ACCOUNT = "ev_last_account";
const LAST_OWNER = "ev_last_owner";

const isOwnerPath = () => window.location.pathname.startsWith("/owner");

/**
 * Which session this browser tab uses. Cookies are shared by all tabs, and each signed-in account has its own
 * session on the server. The address decides for the admin area (always "admin") and for owner pages (always an
 * owner: this tab's, or else the one last used). Elsewhere it is the account this tab signed in as (sessionStorage is
 * per tab, so two tabs can be two different drivers), or else the one last used.
 */
export function getSessionKey(): string | null {
  if (window.location.pathname.startsWith("/admin")) return "admin";
  try {
    const owner = isOwnerPath() ? (sessionStorage.getItem(TAB_OWNER) ?? localStorage.getItem(LAST_OWNER)) : null;
    return owner ?? sessionStorage.getItem(KEY) ?? localStorage.getItem(LAST_ACCOUNT);
  } catch {
    return null;
  }
}

/** Remember the account this tab signed in as. Admins are recognised by the /admin path instead. */
export function rememberSessionAccount(user: AuthUser): void {
  if (user.role === "admin") return;
  try {
    sessionStorage.setItem(KEY, user.id);
    localStorage.setItem(LAST_ACCOUNT, user.id);
    if (user.role === "owner") {
      sessionStorage.setItem(TAB_OWNER, user.id);
      localStorage.setItem(LAST_OWNER, user.id);
    }
  } catch {
    /* storage blocked: the server falls back to whichever session exists */
  }
}

/** The account's session is over (logged out, blocked or expired): no tab should ask for it again. */
export function forgetSessionAccount(id: string): void {
  try {
    for (const key of [KEY, TAB_OWNER]) if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key);
    for (const key of [LAST_ACCOUNT, LAST_OWNER]) if (localStorage.getItem(key) === id) localStorage.removeItem(key);
  } catch {
    /* storage blocked: nothing was remembered */
  }
}

/*
 * A copy of each signed-in account's details (never a token), so the pages can be shown while the server cannot be
 * reached. It only decides what is drawn: every request is still checked by the server.
 */
const SAVED_ACCOUNT = "ev_account_";
const savedKey = (user: AuthUser) => SAVED_ACCOUNT + (user.role === "admin" ? "admin" : user.id);

export function saveAccount(user: AuthUser): void {
  try {
    localStorage.setItem(savedKey(user), JSON.stringify(user));
  } catch {
    /* storage blocked: nothing to show while the server is away */
  }
}

export function forgetAccount(user: AuthUser): void {
  try {
    localStorage.removeItem(savedKey(user));
  } catch {
    /* storage blocked: nothing was saved */
  }
}

/** The saved details for this tab's session, if it has signed in before. */
export function savedAccount(): AuthUser | null {
  try {
    const text = localStorage.getItem(SAVED_ACCOUNT + getSessionKey());
    return text ? (JSON.parse(text) as AuthUser) : null;
  } catch {
    return null;
  }
}
