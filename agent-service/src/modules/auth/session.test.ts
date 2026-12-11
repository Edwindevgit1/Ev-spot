/*
 * Authentication, end to end over HTTP: the real agent app and the real EV Spot client, against a stub EV Spot server
 * that answers GET /auth/me the way the real one does.
 */
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { PUBLIC_ROUTES, ROUTES } from "../../shared/constants/routes.js";
import { DRIVER_ID, meReply, OTHER_DRIVER_ID, OWNER_ID, REFRESH, startStubServer, type StubServer, TOKEN } from "../../test/stubServer.js";
import { EvSpotClient } from "../evspot/evspot.client.js";
import { DriverAuthService } from "./services/driverAuth.service.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const readiness = { check: async () => ({ ready: true, checks: {} }) };

const access = (id: string, token = TOKEN) => `ev_${id}_access=${token}`;
const cookies = (...pairs: string[]) => pairs.join("; ");

/** Answers /auth/me for whichever account's access cookie arrives, the way the EV Spot server does. */
const evspotAuth = (roles: Record<string, "user" | "owner" | "admin">) => (req: { path: string; headers: Record<string, unknown> }) => {
  if (req.path !== "/auth/me") return { status: 404, body: { success: false, message: "Not found." } };
  const match = /ev_([a-f0-9]{24})_access=([^;]+)/.exec(String(req.headers.cookie ?? ""));
  const id = match?.[1];
  if (!id || !roles[id]) return { status: 401, body: { success: false, message: "Please sign in.", code: "UNAUTHENTICATED" } };
  return meReply(id, roles[id]!);
};

let evspot: StubServer;
let app: Application;
const appWith = (rateLimits: boolean) =>
  createApp({ driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 500), logger), readiness, conversations: {} as never, turnsPerMinute: 10, trustProxy: 0, rateLimits });

beforeAll(async () => {
  evspot = await startStubServer();
  app = appWith(false);
});
afterAll(async () => {
  await evspot.close();
});
beforeEach(() => {
  evspot.requests.length = 0;
  evspot.handle(evspotAuth({ [DRIVER_ID]: "user", [OTHER_DRIVER_ID]: "user", [OWNER_ID]: "owner" }));
});

describe("GET /session", () => {
  it("returns the driver the EV Spot server verified, relaying only that driver's access cookie", async () => {
    const res = await request(app)
      .get("/session")
      .set("X-Session-Role", DRIVER_ID)
      .set("X-Request-Id", "trace-0001-abcd")
      .set("Cookie", cookies(access(DRIVER_ID), `ev_${DRIVER_ID}_refresh=${REFRESH}`, access(OTHER_DRIVER_ID), "theme=dark"));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: "Session verified", data: { driver: { id: DRIVER_ID, role: "user", name: "Test Driver" } } });
    expect(res.headers["x-request-id"]).toBe("trace-0001-abcd");

    expect(evspot.requests).toHaveLength(1);
    const sent = evspot.requests[0]!;
    expect(sent.path).toBe("/auth/me");
    expect(sent.headers.cookie).toBe(access(DRIVER_ID));
    expect(sent.headers["x-session-role"]).toBe(DRIVER_ID);
    expect(sent.headers["x-request-id"]).toBe("trace-0001-abcd");

    // Nothing the browser does not need: no token, no email, no phone.
    const text = JSON.stringify(res.body);
    for (const secret of [TOKEN, REFRESH, "secret@example.test", "9999999999"]) expect(text).not.toContain(secret);
  });

  it("401 without a session, without calling the EV Spot server", async () => {
    const res = await request(app).get("/session");
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, code: "UNAUTHENTICATED" });
    expect(evspot.requests).toHaveLength(0);
  });

  it("401 when the EV Spot server rejects the token (expired), so the web app refreshes and retries", async () => {
    evspot.handle(() => ({ status: 401, body: { success: false, message: "Please sign in.", code: "UNAUTHENTICATED" } }));
    const res = await request(app).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(DRIVER_ID));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("403 ACCOUNT_BLOCKED, with the EV Spot server's message, for a blocked driver", async () => {
    evspot.handle(() => ({ status: 403, body: { success: false, message: "Your account has been blocked.", code: "ACCOUNT_BLOCKED" } }));
    const res = await request(app).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(DRIVER_ID));
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "ACCOUNT_BLOCKED", message: "Your account has been blocked." });
  });

  it("403 for a station owner: the assistant is for drivers", async () => {
    const res = await request(app).get("/session").set("X-Session-Role", OWNER_ID).set("Cookie", access(OWNER_ID));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("FORBIDDEN");
  });

  it("403 for the admin session, which is never relayed", async () => {
    const res = await request(app).get("/session").set("X-Session-Role", "admin").set("Cookie", "ev_admin_access=a.b.c");
    expect(res.status).toBe(403);
    expect(evspot.requests).toHaveLength(0);
  });

  it("401 when the header names one account and only another account's cookie is present", async () => {
    const res = await request(app).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(OTHER_DRIVER_ID));
    expect(res.status).toBe(401);
    expect(evspot.requests).toHaveLength(0);
  });

  it("401 when a valid token is put under another account's cookie name", async () => {
    // The EV Spot server would accept the token itself (it reads the account from the token), so the agent checks the
    // account the server reports against the account the cookie names.
    evspot.handle(() => meReply(OTHER_DRIVER_ID, "user"));
    const res = await request(app).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(DRIVER_ID));
    expect(res.status).toBe(401);
  });

  it("503 when the EV Spot server is down or too slow, never a sign-in", async () => {
    evspot.handle(() => ({ status: 200, body: meReply(DRIVER_ID, "user").body, delayMs: 1500 }));
    const slow = await request(app).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(DRIVER_ID));
    expect(slow.status).toBe(503);
    expect(slow.body.code).toBe("UPSTREAM_UNAVAILABLE");

    evspot.handle(() => ({ status: 500, body: { success: false, message: "Something went wrong" } }));
    const failing = await request(app).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(DRIVER_ID));
    expect(failing.status).toBe(503);

    const unreachable = createApp({
      driverAuth: new DriverAuthService(new EvSpotClient("http://127.0.0.1:9", 500), logger),
      readiness,
      conversations: {} as never,
      turnsPerMinute: 10,
      trustProxy: 0,
      rateLimits: false,
    });
    const down = await request(unreachable).get("/session").set("X-Session-Role", DRIVER_ID).set("Cookie", access(DRIVER_ID));
    expect(down.status).toBe(503);
    expect(JSON.stringify(down.body)).not.toContain("127.0.0.1");
  });
});

describe("Per-driver rate limiting", () => {
  it("limits each driver by their verified account, not by address: one driver's burst does not block another", async () => {
    const limited = appWith(true);
    const call = (id: string) => request(limited).get("/session").set("X-Session-Role", id).set("Cookie", access(id));
    for (let i = 0; i < 60; i++) expect((await call(DRIVER_ID)).status).toBe(200);
    const over = await call(DRIVER_ID);
    expect(over.status).toBe(429);
    expect(over.body.code).toBe("RATE_LIMITED");
    // Same address (every Supertest call is 127.0.0.1), different driver: still allowed.
    expect((await call(OTHER_DRIVER_ID)).status).toBe(200);
  });

  it("ignores a forged X-Forwarded-For from an address that is not a listed proxy", async () => {
    // TRUST_PROXY=10.1.2.3: only that proxy may report a client address. Supertest connects from 127.0.0.1.
    const limited = createApp({
      driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 500), logger),
      readiness,
      conversations: {} as never,
      turnsPerMinute: 10,
      trustProxy: ["10.1.2.3"],
      rateLimits: true,
    });
    for (let i = 0; i < 120; i++)
      await request(limited)
        .get("/session")
        .set("X-Forwarded-For", `10.0.0.${i % 250}`);
    expect((await request(limited).get("/session").set("X-Forwarded-For", "10.9.9.9")).status).toBe(429);
  });

  it("ignores a forged X-Forwarded-For when no proxy is trusted", async () => {
    const limited = appWith(true);
    for (let i = 0; i < 120; i++)
      await request(limited)
        .get("/session")
        .set("X-Forwarded-For", `10.0.0.${i % 250}`);
    const res = await request(limited).get("/session").set("X-Forwarded-For", "10.9.9.9");
    expect(res.status).toBe(429);
  });
});

describe("Every route except the health probes needs a verified driver", () => {
  const driverRoutes = Object.values(ROUTES).filter((r) => !PUBLIC_ROUTES.includes(r));

  it("covers at least the routes that exist today", () => {
    expect(driverRoutes).toContain(ROUTES.SESSION);
  });

  it.each(Object.values(ROUTES).filter((r) => !PUBLIC_ROUTES.includes(r)))("%s refuses every method without a session, before doing anything", async (route) => {
    for (const method of ["get", "post", "put", "patch", "delete"] as const) {
      const res = await request(app)[method](route).send({ userId: DRIVER_ID, role: "user" });
      expect([method, res.status, res.body.code]).toEqual([method, 401, "UNAUTHENTICATED"]);
    }
    // Identity in the body is ignored: nothing was even sent to the EV Spot server.
    expect(evspot.requests).toHaveLength(0);
  });

  it("the health probes stay open", async () => {
    expect((await request(app).get(ROUTES.HEALTH)).status).toBe(200);
    expect((await request(app).get(ROUTES.READY)).status).toBe(200);
  });
});

describe("Errors", () => {
  it("unknown routes are a JSON 404", async () => {
    const res = await request(app).get("/no-such-route");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: "Not found.", code: "NOT_FOUND" });
  });

  it("a malformed JSON body is a 400, not a 500", async () => {
    const res = await request(app).post("/session").set("content-type", "application/json").send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BAD_JSON");
  });

  it("sends security headers and no X-Powered-By", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});
