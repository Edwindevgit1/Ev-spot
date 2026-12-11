import { describe, expect, it, vi } from "vitest";
import type { AppError } from "../../../shared/errors/AppError.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import { DRIVER_ID, OTHER_DRIVER_ID, TOKEN } from "../../../test/stubServer.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";
import type { IEvSpotClient } from "../../evspot/interfaces/IEvSpotClient.js";
import { UpstreamCredentials } from "../session/UpstreamCredentials.js";
import { DriverAuthService } from "./driverAuth.service.js";

const logger: ILogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const creds = new UpstreamCredentials(DRIVER_ID, TOKEN);

const serviceAnswering = (answer: () => Promise<unknown>) => {
  const request = vi.fn(answer);
  const client: IEvSpotClient = { request: request as IEvSpotClient["request"], health: vi.fn() };
  return { service: new DriverAuthService(client, logger), request };
};

const failureOf = async (p: Promise<unknown>): Promise<AppError> => {
  try {
    await p;
  } catch (e) {
    return e as AppError;
  }
  throw new Error("expected a failure");
};

describe("DriverAuthService.verify", () => {
  it("asks the EV Spot server's /auth/me with the driver's own credentials and returns the verified driver", async () => {
    const { service, request } = serviceAnswering(async () => ({ user: { id: DRIVER_ID, role: "user", name: "Asha", email: "a@x.test" } }));
    const driver = await service.verify(creds, "req-12345678");
    expect(request).toHaveBeenCalledWith({ path: "/auth/me", credentials: creds, requestId: "req-12345678" });
    expect(driver.userId).toBe(DRIVER_ID);
    expect(driver.role).toBe("user");
    expect(driver.name).toBe("Asha");
    // Only what the agent needs is kept, and the token is never in its JSON.
    expect(JSON.stringify(driver)).toBe(JSON.stringify({ userId: DRIVER_ID, role: "user" }));
  });

  it("refuses station owners and admins: drivers only", async () => {
    for (const role of ["owner", "admin"]) {
      const { service } = serviceAnswering(async () => ({ user: { id: DRIVER_ID, role } }));
      const e = await failureOf(service.verify(creds));
      expect([e.statusCode, e.code]).toEqual([403, "FORBIDDEN"]);
    }
  });

  it("refuses a token whose account is not the account the session key names", async () => {
    const { service } = serviceAnswering(async () => ({ user: { id: OTHER_DRIVER_ID, role: "user" } }));
    const e = await failureOf(service.verify(creds));
    expect([e.statusCode, e.code]).toEqual([401, "UNAUTHENTICATED"]);
  });

  it.each([
    ["an expired or invalid token", new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in"), 401, "UNAUTHENTICATED"],
    ["a blocked account (the web app then signs the tab out)", new EvSpotApiError(403, "ACCOUNT_BLOCKED", "Your account is blocked."), 403, "ACCOUNT_BLOCKED"],
    ["another 403", new EvSpotApiError(403, "FORBIDDEN", "No"), 403, "FORBIDDEN"],
    ["the EV Spot server's rate limit", new EvSpotApiError(429, "RATE_LIMITED", "Slow down"), 429, "RATE_LIMITED"],
    ["an EV Spot timeout", new EvSpotUnavailableError("timeout"), 503, "UPSTREAM_UNAVAILABLE"],
    ["an EV Spot outage", new EvSpotUnavailableError("server_error", 500), 503, "UPSTREAM_UNAVAILABLE"],
    ["an unexpected failure", new Error("boom"), 503, "UPSTREAM_UNAVAILABLE"],
  ])("maps %s to the matching status and code", async (_label, error, status, code) => {
    const { service } = serviceAnswering(async () => {
      throw error;
    });
    const e = await failureOf(service.verify(creds));
    expect([e.statusCode, e.code]).toEqual([status, code]);
  });

  it("keeps the blocked message from the EV Spot server, so the driver sees the real reason", async () => {
    const { service } = serviceAnswering(async () => {
      throw new EvSpotApiError(403, "ACCOUNT_BLOCKED", "Your account has been blocked by EV Spot.");
    });
    expect((await failureOf(service.verify(creds))).message).toBe("Your account has been blocked by EV Spot.");
  });

  it("treats an answer in an unexpected shape as the EV Spot server being unavailable, not as a sign-in", async () => {
    const { service } = serviceAnswering(async () => ({ user: { id: "not-an-object-id", role: "user" } }));
    const e = await failureOf(service.verify(creds));
    expect([e.statusCode, e.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
  });
});
