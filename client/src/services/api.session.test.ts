import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/notify", () => ({ notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import api from "./api";
import { setCredentials } from "../redux/authSlice";
import { store } from "../redux/store";
import { forgetSessionAccount, getSessionKey, rememberSessionAccount } from "../utils/sessionRole";
import type { AuthUser } from "../types/auth.types";

const account = (id: string, role: "user" | "owner") => ({ id, role, name: id }) as unknown as AuthUser;
const respond = (config: InternalAxiosRequestConfig, status: number, data: unknown = {}) => {
  const response = { config, status, statusText: "", headers: {}, data };
  return status < 400 ? Promise.resolve(response) : Promise.reject(new AxiosError("failed", "ERR", config, undefined, response));
};
const original = api.defaults.adapter;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.pushState({}, "", "/profile");
});
afterEach(() => {
  api.defaults.adapter = original;
});

describe("restoring a driver or owner session", () => {
  it("names the renewed account when it retries, in a tab that had none", async () => {
    const asked: (string | undefined)[] = [];
    api.defaults.adapter = ((config) => {
      const named = config.headers.get("X-Session-Role") as string | undefined;
      if (config.url?.endsWith("/refresh")) return respond(config, 200, { data: { user: account("owner-1", "owner") } });
      asked.push(named);
      return respond(config, named === "owner-1" ? 200 : 401);
    }) as AxiosAdapter;

    await expect(api.get("/auth/me")).resolves.toMatchObject({ status: 200 });
    expect(asked).toEqual([undefined, "owner-1"]);
  });

  it.each([
    ["keeps the person signed in while the server is down", 502, "driver-1"],
    ["signs the person out when the session is refused", 401, null],
  ])("%s", async (_name, status, expected) => {
    store.dispatch(setCredentials({ user: account("driver-1", "user") }));
    api.defaults.adapter = ((config) => respond(config, config.url?.endsWith("/refresh") ? status : 401)) as AxiosAdapter;

    await expect(api.get("/auth/me")).rejects.toBeInstanceOf(AxiosError);
    expect(store.getState().auth.user?.id ?? null).toBe(expected);
    expect(getSessionKey()).toBe(expected);
  });

  it("gives a new tab the last owner on owner pages and the last account elsewhere, until it is forgotten", () => {
    rememberSessionAccount(account("owner-1", "owner"));
    rememberSessionAccount(account("driver-1", "user"));
    sessionStorage.clear(); // the tab was closed and reopened

    expect(getSessionKey()).toBe("driver-1");
    window.history.pushState({}, "", "/owner/bookings");
    expect(getSessionKey()).toBe("owner-1");
    forgetSessionAccount("owner-1");
    expect(getSessionKey()).toBe("driver-1"); // no owner is left, so the other account stays signed in
  });

  it("uses the owner on owner pages, even in a tab that was last a driver", () => {
    rememberSessionAccount(account("owner-1", "owner"));
    sessionStorage.clear();
    rememberSessionAccount(account("driver-1", "user"));

    expect(getSessionKey()).toBe("driver-1");
    window.history.pushState({}, "", "/owner/profile");
    expect(getSessionKey()).toBe("owner-1");
  });
});
