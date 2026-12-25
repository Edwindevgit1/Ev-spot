/*
 * Unit tests for checking a "Continue with Google" access token. Google is an external service, so `fetch` is replaced
 * with a fake for every test: nothing here reaches the network.
 */
import { ConfigService } from "@nestjs/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "../../constants/error-codes";
import type { AppError } from "../../utils/app-error";
import { HttpGoogleVerifier } from "./http-google-verifier";

const CLIENT_ID = "evspot-test.apps.googleusercontent.com";
const verifier = (googleClientId: string | undefined) => new HttpGoogleVerifier(new ConfigService({ auth: { googleClientId } }));

/** Fakes Google: the token-info answer, then the user-info answer. `false` means Google refused (HTTP 400). */
function fakeGoogle(tokenInfo: object | false, userInfo: object | false = {}) {
  const reply = (body: object | false) => (body === false ? new Response("{}", { status: 400 }) : Response.json(body));
  const fetchMock = vi.fn(async (url: string | URL, _init?: RequestInit) => (String(url).includes("tokeninfo") ? reply(tokenInfo) : reply(userInfo)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const failure = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error("expected a failure");
    },
    (e: unknown) => e as AppError,
  );

afterEach(() => vi.unstubAllGlobals());

describe("HttpGoogleVerifier", () => {
  it("returns the Google id, a lower-cased email and the name for a valid token issued to this app", async () => {
    const fetchMock = fakeGoogle({ aud: CLIENT_ID }, { sub: "google-123", email: " Asha@Gmail.COM ", email_verified: true, name: "  Asha K  " });

    const profile = await verifier(CLIENT_ID).verifyAccessToken("tok/en+1");

    expect(profile).toEqual({ googleId: "google-123", email: "asha@gmail.com", name: "Asha K" });
    // The token is URL-encoded for token-info, and sent as a bearer token for user-info.
    expect(String(fetchMock.mock.calls[0]![0])).toContain("access_token=tok%2Fen%2B1");
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ headers: { Authorization: "Bearer tok/en+1" } });
  });

  it("uses the start of the email as the name when Google gives none, and caps a long name at 80 characters", async () => {
    fakeGoogle({ aud: CLIENT_ID }, { sub: "g", email: "ravi@gmail.com", email_verified: true });
    expect((await verifier(CLIENT_ID).verifyAccessToken("t")).name).toBe("ravi");

    fakeGoogle({ aud: CLIENT_ID }, { sub: "g", email: "ravi@gmail.com", email_verified: true, name: "x".repeat(200) });
    expect((await verifier(CLIENT_ID).verifyAccessToken("t")).name).toHaveLength(80);
  });

  it("refuses a token issued to another app, without asking for the profile", async () => {
    const fetchMock = fakeGoogle({ aud: "someone-elses-app.apps.googleusercontent.com" });
    const error = await failure(verifier(CLIENT_ID).verifyAccessToken("t"));
    expect(error.statusCode).toBe(401);
    expect(error.code).toBe(ERROR_CODES.GOOGLE_AUTH_FAILED);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("refuses a token Google says is invalid or expired", async () => {
    fakeGoogle(false);
    expect((await failure(verifier(CLIENT_ID).verifyAccessToken("t"))).statusCode).toBe(401);
  });

  it("refuses an account whose email Google has not verified", async () => {
    fakeGoogle({ aud: CLIENT_ID }, { sub: "g", email: "x@gmail.com", email_verified: false });
    expect((await failure(verifier(CLIENT_ID).verifyAccessToken("t"))).statusCode).toBe(400);
  });

  it("refuses a profile without an id or an email", async () => {
    fakeGoogle({ aud: CLIENT_ID }, { email: "x@gmail.com", email_verified: true });
    expect((await failure(verifier(CLIENT_ID).verifyAccessToken("t"))).statusCode).toBe(401);
  });

  it("reports a network failure as a server error, not as the user's fault", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const error = await failure(verifier(CLIENT_ID).verifyAccessToken("t"));
    expect(error.statusCode).toBe(500);
    expect(error.code).toBe(ERROR_CODES.GOOGLE_AUTH_FAILED);
  });

  it("is switched off with no client id, and never calls Google", async () => {
    const fetchMock = fakeGoogle({ aud: CLIENT_ID });
    const error = await failure(verifier(undefined).verifyAccessToken("t"));
    expect(error.code).toBe(ERROR_CODES.GOOGLE_NOT_CONFIGURED);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
