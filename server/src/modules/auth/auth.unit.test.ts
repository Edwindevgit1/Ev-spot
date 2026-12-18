/*
 * Unit tests for what this server still does about signing in: checking the access tokens the auth service issues. Sign-up, login, codes and passwords are tested in auth-service/.
 */
import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accessTokenFor } from "../../test/tokens.js";
import { TokenService } from "./services/auth/token.service.js";

const SECRET = process.env.JWT_ACCESS_SECRET!;

afterEach(() => {
  vi.useRealTimers();
});

describe("TokenService: access tokens", () => {
  const tokens = new TokenService(SECRET);

  it("reads the user id and role", () => {
    expect(tokens.verifyAccessToken(accessTokenFor("u1", "owner"))).toEqual({ userId: "u1", role: "owner" });
  });

  it("rejects a token after it expires", () => {
    const token = accessTokenFor("u1", "user");
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000 });
    expect(tokens.verifyAccessToken(token)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    expect(new TokenService("another-secret-another-secret-another").verifyAccessToken(accessTokenFor("u1", "user"))).toBeNull();
  });

  it('rejects an unsigned "alg: none" token claiming to be an admin', () => {
    expect(tokens.verifyAccessToken(jwt.sign({ role: "admin" }, "", { algorithm: "none", subject: "u1" }))).toBeNull();
  });

  it("rejects a validly signed token with an unknown role or no subject", () => {
    expect(tokens.verifyAccessToken(jwt.sign({ role: "root" }, SECRET, { subject: "u1" }))).toBeNull();
    expect(tokens.verifyAccessToken(jwt.sign({ role: "user" }, SECRET))).toBeNull();
  });

  it("rejects garbage without throwing", () => {
    for (const t of ["", "x", "a.b.c"]) expect(tokens.verifyAccessToken(t)).toBeNull();
  });
});
