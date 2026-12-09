/*
 * Unit tests for role and permission checks and request validation. Requests are small fakes and the token service and
 * account lookup are mocks, so each rule is checked on its own. auth.test.ts checks the same rules over real HTTP.
 */
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { AppError } from "../errors/AppError.js";
import { resolveSessionKey } from "../utils/sessionRole.js";
import { AuthMiddleware } from "./auth.middleware.js";
import { errorMiddleware } from "./error.middleware.js";
import { validateRequest } from "./validate.middleware.js";

const DRIVER_ID = "64b7f0c2a1b2c3d4e5f6a7b8";
const OTHER_ID = "64b7f0c2a1b2c3d4e5f6a7b9";

/** A minimal Express request: headers (lower-case names), cookies and an optional signed-in user. */
function fakeRequest({
  headers = {},
  cookies = {},
  user,
  body,
  query = {},
  params = {},
}: { headers?: Record<string, string>; cookies?: Record<string, string>; user?: Request["user"]; body?: unknown; query?: object; params?: object } = {}): Request {
  return { get: (name: string) => headers[name.toLowerCase()], cookies, user, body, query, params } as unknown as Request;
}

/** Runs a middleware and returns what it passed to next(): undefined when it let the request through. */
async function run(middleware: (req: Request, res: Response, next: NextFunction) => unknown, req: Request): Promise<AppError | undefined> {
  const next = vi.fn();
  await middleware(req, {} as Response, next);
  expect(next).toHaveBeenCalledOnce();
  return next.mock.calls[0]![0] as AppError | undefined;
}

describe("resolveSessionKey: which signed-in session a request is for", () => {
  it("uses the session named in the header: admin or an account id", () => {
    expect(resolveSessionKey(fakeRequest({ headers: { "x-session-role": "admin" } }))).toBe("admin");
    expect(resolveSessionKey(fakeRequest({ headers: { "x-session-role": DRIVER_ID } }))).toBe(DRIVER_ID);
  });

  it("without a header, uses the first driver or owner cookie", () => {
    expect(resolveSessionKey(fakeRequest({ cookies: { theme: "dark", [`ev_${DRIVER_ID}_access`]: "t" } }))).toBe(DRIVER_ID);
  });

  it("never guesses the admin session from cookies alone", () => {
    expect(resolveSessionKey(fakeRequest({ cookies: { ev_admin_access: "t" } }))).toBeNull();
  });

  it("ignores a header that is neither admin nor an account id", () => {
    expect(resolveSessionKey(fakeRequest({ headers: { "x-session-role": "owner" } }))).toBeNull();
    expect(resolveSessionKey(fakeRequest({ headers: { "x-session-role": "../../etc" }, cookies: { [`ev_${DRIVER_ID}_access`]: "t" } }))).toBe(DRIVER_ID);
  });
});

describe("AuthMiddleware.authenticate", () => {
  function make(payload: { userId: string; role: "user" | "owner" | "admin" } | null, account: { blocked?: boolean; role?: "user" | "owner" | "admin" } | null) {
    const tokens = { verifyAccessToken: vi.fn().mockReturnValue(payload) };
    const findAccount = vi.fn().mockResolvedValue(account);
    return { auth: new AuthMiddleware(tokens as never, findAccount), tokens, findAccount };
  }
  const signedIn = (id = DRIVER_ID) => fakeRequest({ headers: { "x-session-role": id }, cookies: { [`ev_${id}_access`]: "token" } });

  it("lets a valid session through and puts the user on the request", async () => {
    const { auth } = make({ userId: DRIVER_ID, role: "user" }, { role: "user" });
    const req = signedIn();
    expect(await run(auth.authenticate, req)).toBeUndefined();
    expect(req.user).toEqual({ userId: DRIVER_ID, role: "user" });
  });

  it("answers 401 with no cookie, without checking any token", async () => {
    const { auth, tokens } = make(null, null);
    const error = await run(auth.authenticate, fakeRequest());
    expect(error?.statusCode).toBe(401);
    expect(error?.code).toBe(ERROR_CODES.UNAUTHENTICATED);
    expect(tokens.verifyAccessToken).not.toHaveBeenCalled();
  });

  it("answers 401 for an invalid or expired token", async () => {
    const { auth } = make(null, { role: "user" });
    expect((await run(auth.authenticate, signedIn()))?.statusCode).toBe(401);
  });

  it("answers 401 when the account no longer exists", async () => {
    const { auth } = make({ userId: DRIVER_ID, role: "user" }, null);
    expect((await run(auth.authenticate, signedIn()))?.statusCode).toBe(401);
  });

  it("answers 403 the moment an account is blocked, even with a valid token", async () => {
    const { auth } = make({ userId: DRIVER_ID, role: "user" }, { role: "user", blocked: true });
    const error = await run(auth.authenticate, signedIn());
    expect(error?.statusCode).toBe(403);
    expect(error?.code).toBe(ERROR_CODES.ACCOUNT_BLOCKED);
  });

  it("takes the role from the account, not the token, so a demoted admin loses access at once", async () => {
    const { auth } = make({ userId: DRIVER_ID, role: "admin" }, { role: "user" });
    const req = signedIn();
    await run(auth.authenticate, req);
    expect(req.user?.role).toBe("user");
  });

  it("passes a lookup failure on to the error handler", async () => {
    const tokens = { verifyAccessToken: vi.fn().mockReturnValue({ userId: DRIVER_ID, role: "user" }) };
    const auth = new AuthMiddleware(tokens as never, vi.fn().mockRejectedValue(new Error("db down")));
    expect((await run(auth.authenticate, signedIn()))?.message).toBe("db down");
  });
});

describe("AuthMiddleware.authorize and authorizeSuperAdmin: roles", () => {
  const auth = new AuthMiddleware({} as never, vi.fn());

  it.each([
    ["user", ["user"], true],
    ["owner", ["owner"], true],
    ["admin", ["admin"], true],
    ["user", ["owner"], false],
    ["owner", ["user"], false],
    ["user", ["admin"], false],
    ["owner", ["admin"], false],
    ["admin", ["user", "owner"], false],
  ] as const)("a %s on a route for %j: allowed = %s", async (role, allowed, ok) => {
    const error = await run(auth.authorize(...allowed), fakeRequest({ user: { userId: DRIVER_ID, role } }));
    if (ok) expect(error).toBeUndefined();
    else expect(error?.statusCode).toBe(403);
  });

  it("refuses a request with no signed-in user", async () => {
    expect((await run(auth.authorize("user"), fakeRequest()))?.statusCode).toBe(403);
  });

  it("lets only an admin who is a super admin right now through the super admin routes", async () => {
    const findAccount = vi.fn();
    const superAuth = new AuthMiddleware({} as never, findAccount);
    const req = () => fakeRequest({ user: { userId: OTHER_ID, role: "admin" } });

    findAccount.mockResolvedValue({ role: "admin", superAdmin: true });
    expect(await run(superAuth.authorizeSuperAdmin, req())).toBeUndefined();

    findAccount.mockResolvedValue({ role: "admin", superAdmin: false });
    expect((await run(superAuth.authorizeSuperAdmin, req()))?.statusCode).toBe(403);

    findAccount.mockResolvedValue({ role: "user", superAdmin: true });
    expect((await run(superAuth.authorizeSuperAdmin, req()))?.statusCode).toBe(403);

    expect((await run(superAuth.authorizeSuperAdmin, fakeRequest()))?.statusCode).toBe(403);
  });
});

describe("errorMiddleware: the one place errors become responses", () => {
  function respond(error: unknown) {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
    errorMiddleware(error, fakeRequest(), res as unknown as Response, vi.fn());
    return { status: res.status.mock.calls[0]![0] as number, body: res.json.mock.calls[0]![0] as Record<string, unknown> };
  }

  it("sends an AppError's status, message, code and field errors", () => {
    expect(respond(new AppError("Bad input", 400, ERROR_CODES.VALIDATION, { email: "Bad email" }))).toEqual({
      status: 400,
      body: { success: false, message: "Bad input", code: ERROR_CODES.VALIDATION, errors: { email: "Bad email" } },
    });
  });

  it("turns malformed and oversized JSON into 400 and 413", () => {
    expect(respond({ type: "entity.parse.failed" }).status).toBe(400);
    expect(respond({ type: "entity.parse.failed" }).body.code).toBe(ERROR_CODES.BAD_JSON);
    expect(respond({ type: "entity.too.large" }).status).toBe(413);
  });

  it("answers anything unexpected with a plain 500 that reveals no internals", () => {
    const { status, body } = respond(new Error("connect ECONNREFUSED 10.0.0.5:27017 at Mongo.connect (/srv/app/db.js:12)"));
    expect(status).toBe(500);
    expect(body.code).toBe(ERROR_CODES.INTERNAL);
    expect(JSON.stringify(body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|db\.js/);
  });
});

describe("validateRequest: user input validation", () => {
  const schema = z.object({
    body: z.object({ email: z.string().trim().toLowerCase().email("Bad email"), age: z.number().min(18, "Too young").default(30) }),
    params: z.object({ id: z.string().regex(/^\d+$/, "Bad id") }),
  });

  it("replaces the body with the parsed value: trimmed, lower-cased, defaults applied", async () => {
    const req = fakeRequest({ body: { email: "  A@B.TEST " }, params: { id: "7" } });
    expect(await run(validateRequest(schema), req)).toBeUndefined();
    expect(req.body).toEqual({ email: "a@b.test", age: 30 });
  });

  it("answers 400 VALIDATION with the first message for each bad field", async () => {
    const error = await run(validateRequest(schema), fakeRequest({ body: { email: "nope", age: 3 }, params: { id: "x" } }));
    expect(error).toBeInstanceOf(AppError);
    expect(error?.statusCode).toBe(400);
    expect(error?.code).toBe(ERROR_CODES.VALIDATION);
    expect(error?.errors).toEqual({ email: "Bad email", age: "Too young", id: "Bad id" });
  });

  it("passes errors that are not validation errors on unchanged", async () => {
    const boom = z.object({
      body: z.any().transform(() => {
        throw new Error("boom");
      }),
    });
    expect((await run(validateRequest(boom), fakeRequest({ body: {} })))?.message).toBe("boom");
  });
});
