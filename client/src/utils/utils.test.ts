import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_ROUTES } from "../constants/appRoutes";
import { AUTH_MESSAGES } from "../constants/messages";
import type { AuthUser } from "../types/auth.types";
import { markShown, parseApiError, wasShown } from "./apiError";
import { getHomeRoute } from "./roleHome";
import { getSessionKey, rememberSessionAccount } from "./sessionRole";
import { welcomeMessage } from "./welcome";

const user = (over: Partial<AuthUser> = {}): AuthUser => ({ id: "64b7f0c2a1b2c3d4e5f6a7b8", name: "Asha Kumar", email: "asha@example.test", role: "user", hasPassword: true, ...over });

/** An Axios error as the API layer would receive it: a response with the server's { success:false, ... } body. */
const httpError = (status: number, data: unknown) =>
  new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, { status, statusText: "", headers: {}, config: { headers: new AxiosHeaders() }, data } as AxiosResponse);

describe("getHomeRoute: where each role lands after signing in", () => {
  it("sends admins to the dashboard, owners to their profile and drivers to the map", () => {
    expect(getHomeRoute(user({ role: "admin" }))).toBe(APP_ROUTES.ADMIN.DASHBOARD);
    expect(getHomeRoute(user({ role: "owner" }))).toBe(APP_ROUTES.USER.OWNER_PROFILE);
    expect(getHomeRoute(user({ role: "user" }))).toBe(APP_ROUTES.PUBLIC.HOME);
  });
});

describe("welcomeMessage", () => {
  it("welcomes drivers back plainly", () => {
    expect(welcomeMessage(user())).toBe(AUTH_MESSAGES.WELCOME_BACK);
  });

  it("tells an owner where their review stands, by first name", () => {
    expect(welcomeMessage(user({ role: "owner", ownerStatus: "pending" }))).toBe(AUTH_MESSAGES.OWNER_WELCOME_PENDING.replace("{name}", "Asha"));
    expect(welcomeMessage(user({ role: "owner", ownerStatus: "approved" }))).toBe(AUTH_MESSAGES.OWNER_WELCOME_APPROVED.replace("{name}", "Asha"));
    expect(welcomeMessage(user({ role: "owner", ownerStatus: "rejected" }))).toBe(AUTH_MESSAGES.OWNER_WELCOME_REJECTED.replace("{name}", "Asha"));
  });
});

describe("session key: which signed-in account this tab uses", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));
  // A tab also takes the account last used on the browser, so each test starts with nothing remembered.
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("remembers a driver or owner per tab, but never an admin", () => {
    rememberSessionAccount(user({ id: "aaaaaaaaaaaaaaaaaaaaaaaa" }));
    expect(getSessionKey()).toBe("aaaaaaaaaaaaaaaaaaaaaaaa");
    rememberSessionAccount(user({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", role: "admin" }));
    expect(getSessionKey()).toBe("aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it("always uses the admin session inside the admin area", () => {
    rememberSessionAccount(user());
    window.history.replaceState(null, "", "/admin/users");
    expect(getSessionKey()).toBe("admin");
  });

  it("has no session key where nobody has signed in", () => {
    expect(getSessionKey()).toBeNull();
  });

  it("does not crash when the browser blocks storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(getSessionKey()).toBeNull();
    vi.restoreAllMocks();
  });
});

describe("parseApiError: one shape for every failed request", () => {
  it("reads the server's message, status, code and field errors", () => {
    const parsed = parseApiError(httpError(400, { success: false, message: "Check the form.", code: "VALIDATION", errors: { email: "Enter a valid email address." } }));
    expect(parsed).toEqual({ message: "Check the form.", status: 400, code: "VALIDATION", errors: { email: "Enter a valid email address." } });
  });

  it("falls back to the given message when the server sends no body", () => {
    expect(parseApiError(httpError(502, undefined), "Could not book.")).toMatchObject({ message: "Could not book.", status: 502 });
  });

  it("says the server could not be reached when there is no response at all", () => {
    expect(parseApiError(new AxiosError("Network Error", "ERR_NETWORK"))).toEqual({ message: AUTH_MESSAGES.NETWORK });
  });

  it("handles plain errors and things that are not errors", () => {
    expect(parseApiError(new Error("Boom"))).toEqual({ message: "Boom" });
    expect(parseApiError("??")).toEqual({ message: AUTH_MESSAGES.GENERIC });
  });

  it("remembers which errors already showed a toast", () => {
    const error = new Error("x");
    expect(wasShown(error)).toBe(false);
    markShown(error);
    expect(wasShown(error)).toBe(true);
    expect(wasShown(null)).toBe(false);
  });
});
