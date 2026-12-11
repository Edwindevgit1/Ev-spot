import { describe, expect, it } from "vitest";
import { AppError } from "../../../shared/errors/AppError.js";
import { DRIVER_ID, OTHER_DRIVER_ID, REFRESH, TOKEN } from "../../../test/stubServer.js";
import { extractCredentials } from "./extractCredentials.js";

const access = (id: string) => `ev_${id}_access`;
const refresh = (id: string) => `ev_${id}_refresh`;

const failure = (fn: () => unknown): AppError => {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error("expected a failure");
};

describe("extractCredentials", () => {
  it("uses the account named in X-Session-Role and relays only its access cookie", () => {
    const creds = extractCredentials(DRIVER_ID, { [access(DRIVER_ID)]: TOKEN, [refresh(DRIVER_ID)]: REFRESH, [access(OTHER_DRIVER_ID)]: "x.y.z" });
    expect(creds.sessionKey).toBe(DRIVER_ID);
    expect(creds.headers()).toEqual({ cookie: `${access(DRIVER_ID)}=${TOKEN}`, "x-session-role": DRIVER_ID });
    expect(creds.headers().cookie).not.toContain(REFRESH);
  });

  it("falls back to the only access cookie when the header is missing", () => {
    expect(extractCredentials(undefined, { [access(DRIVER_ID)]: TOKEN, [refresh(DRIVER_ID)]: REFRESH }).sessionKey).toBe(DRIVER_ID);
  });

  it("refuses to guess between several signed-in accounts", () => {
    const e = failure(() => extractCredentials(undefined, { [access(DRIVER_ID)]: TOKEN, [access(OTHER_DRIVER_ID)]: TOKEN }));
    expect(e.statusCode).toBe(401);
  });

  it("refuses the admin session: the assistant is for drivers, and the admin cookie is never relayed", () => {
    const e = failure(() => extractCredentials("admin", { ev_admin_access: TOKEN }));
    expect([e.statusCode, e.code]).toEqual([403, "FORBIDDEN"]);
  });

  it.each([
    ["no cookies at all", DRIVER_ID, {}],
    ["a header that is not an account id", "not-an-id", { [access(DRIVER_ID)]: TOKEN }],
    ["a cookie for a different account than the header names", DRIVER_ID, { [access(OTHER_DRIVER_ID)]: TOKEN }],
    ["only a refresh cookie", DRIVER_ID, { [refresh(DRIVER_ID)]: REFRESH }],
    ["a token that would inject another cookie", DRIVER_ID, { [access(DRIVER_ID)]: `${TOKEN}; ev_admin_access=x.y.z` }],
    ["a token with spaces", DRIVER_ID, { [access(DRIVER_ID)]: "a.b.c d" }],
    ["a token that is not a JWT", DRIVER_ID, { [access(DRIVER_ID)]: "plainvalue" }],
    ["an oversized token", DRIVER_ID, { [access(DRIVER_ID)]: `a.b.${"c".repeat(5000)}` }],
    ["a non-string cookie value", DRIVER_ID, { [access(DRIVER_ID)]: { j: 1 } }],
  ])("401 for %s", (_label, header, cookies) => {
    const e = failure(() => extractCredentials(header, cookies as Record<string, unknown>));
    expect([e.statusCode, e.code]).toEqual([401, "UNAUTHENTICATED"]);
  });

  it("never reveals the token when serialised", () => {
    const creds = extractCredentials(DRIVER_ID, { [access(DRIVER_ID)]: TOKEN });
    expect(JSON.stringify(creds)).not.toContain(TOKEN);
    expect(JSON.stringify({ creds })).not.toContain(TOKEN);
    expect(Object.values(creds)).not.toContain(TOKEN);
  });
});
