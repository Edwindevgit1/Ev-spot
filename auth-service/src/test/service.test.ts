/*
 * Integration tests for what this service does as a service of its own: its health checks, the calls between it and the
 * EV Spot server, blocked accounts, and how it treats odd requests. Sign-up, login and passwords are in auth.test.ts and
 * password.test.ts.
 */
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { routePaths } from "./app";
import { setupIntegration } from "./integration";

/** Stands in for the EV Spot server, and notes what it is told. */
const told: { url?: string; headers: IncomingHttpHeaders; body: unknown }[] = [];
let answer = 200;
const server: Server = createServer((req, res) => {
  let body = "";
  req.on("data", (c: Buffer) => (body += c.toString()));
  req.on("end", () => {
    told.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
    res.writeHead(answer).end("{}");
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
process.env.SERVER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
afterAll(() => server.close());

const { app, env, createAccount, signedIn, lastEmailTo } = await setupIntegration("evspot_auth_service_test");
const { User } = await import("@/models/user/user.model");
const { Session } = await import("@/models/session/session.model");

const login = (a: { email: string; password: string }) => request(app).post("/auth/login").send({ email: a.email, password: a.password });

async function signUp(email: string) {
  await request(app).post("/auth/signup").send({ name: "New Driver", email, password: "correct horse 9" }).expect(201);
  const code = lastEmailTo(email)?.text.match(/code is: (\d{6})/)?.[1];
  return request(app).post("/auth/verify-email").send({ email, code });
}

describe("the addresses it answers", () => {
  it("serves exactly these", () => {
    expect(routePaths).toEqual([
      "/[...path]",
      "/auth/admin/login",
      "/auth/admin/me",
      "/auth/change-password",
      "/auth/forgot-password",
      "/auth/google",
      "/auth/google/signup",
      "/auth/login",
      "/auth/logout",
      "/auth/me",
      "/auth/refresh",
      "/auth/resend-code",
      "/auth/reset-password",
      "/auth/set-password",
      "/auth/set-password/code",
      "/auth/signup",
      "/auth/verify-email",
      "/auth/verify-reset-code",
      "/health",
      "/internal/sessions/revoke",
      "/ready",
    ]);
  });

  it.each(["/auth/change-password", "/auth/set-password", "/auth/set-password/code"])("%s needs a session", async (path) => {
    const res = await request(app).post(path).send({});
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });
});

describe("health", () => {
  it("is ready while the database answers, and stays alive but not ready without it", async () => {
    expect((await request(app).get("/ready")).body).toMatchObject({ data: { ready: true, checks: { database: { status: "up" } } } });
    await mongoose.disconnect();
    try {
      expect((await request(app).get("/health")).status).toBe(200);
      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body.data.ready).toBe(false);
    } finally {
      await mongoose.connect(env.MONGODB_URI);
    }
  });
});

describe("telling the server about a new account", () => {
  it("sends the account id once, with the service key, only when the code is right", async () => {
    told.length = 0;
    const res = await signUp("welcome@example.test");
    expect(res.status).toBe(200);
    const user = await User.findOne({ email: "welcome@example.test" });
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ url: "/internal/accounts/created", body: { userId: user!.id }, headers: { "x-evspot-service-key": env.INTERNAL_SERVICE_KEY } });
  });

  it("still creates the account when the server refuses the call or is down", async () => {
    answer = 500;
    expect((await signUp("server-error@example.test")).status).toBe(200);
    answer = 200;
    expect((await login({ email: "server-error@example.test", password: "correct horse 9" })).status).toBe(200);
  });
});

describe("ending sessions for the server", () => {
  const revoke = (userId: unknown, key?: string) => {
    const req = request(app).post("/internal/sessions/revoke");
    return (key === undefined ? req : req.set("x-evspot-service-key", key)).send({ userId });
  };

  it("ends every session of that account, and nobody else's", async () => {
    const { account, agent } = await signedIn();
    const { agent: other } = await signedIn();
    expect((await revoke(account.id, env.INTERNAL_SERVICE_KEY)).status).toBe(200);
    expect(await Session.countDocuments({ userId: account.id, revokedAt: { $exists: false } })).toBe(0);
    expect((await agent.post("/auth/refresh")).status).toBe(401);
    expect((await other.post("/auth/refresh")).status).toBe(200);
  });

  it("refuses a missing or wrong key, even with a signed-in admin's session, and ends nothing", async () => {
    const { account } = await signedIn();
    const { agent: admin } = await signedIn({ role: "admin" });
    for (const res of [await revoke(account.id), await revoke(account.id, ""), await revoke(account.id, "x".repeat(40)), await admin.post("/internal/sessions/revoke").send({ userId: account.id })]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("SERVICE_KEY_INVALID");
    }
    expect(await Session.countDocuments({ userId: account.id, revokedAt: { $exists: false } })).toBe(1);
  });

  it.each(["", "not-an-id", { $ne: null }, undefined])("refuses the account id %j", async (userId) => {
    expect((await revoke(userId, env.INTERNAL_SERVICE_KEY)).status).toBe(400);
  });
});

describe("blocked accounts", () => {
  it("cannot log in, and say so only when the password is right", async () => {
    const blocked = await createAccount({ blocked: true });
    const right = await login(blocked);
    expect([right.status, right.body.code]).toEqual([403, "ACCOUNT_BLOCKED"]);
    expect(right.headers["set-cookie"]).toBeUndefined();
    const wrong = await login({ ...blocked, password: "wrong password" });
    expect([wrong.status, wrong.body.code]).toEqual([401, "INVALID_CREDENTIALS"]);
  });

  it("lose a session they already had at once, cannot refresh it, and can log in again after the block", async () => {
    const { account, agent } = await signedIn();
    await User.updateOne({ _id: account.id }, { blocked: true });
    expect((await agent.get("/auth/me")).body.code).toBe("ACCOUNT_BLOCKED");
    expect((await agent.post("/auth/refresh")).status).toBe(401);
    await User.updateOne({ _id: account.id }, { blocked: false });
    expect((await login(account)).status).toBe(200);
  });

  it("an account whose email was never verified cannot log in", async () => {
    const res = await login(await createAccount({ emailVerified: false }));
    expect([res.status, res.body.code]).toEqual([403, "EMAIL_NOT_VERIFIED"]);
  });
});

describe("odd requests", () => {
  it("does not read a body that is not sent as JSON, so a form on another site cannot log anyone in", async () => {
    const account = await createAccount();
    const res = await request(app)
      .post("/auth/login")
      .set("content-type", "text/plain")
      .send(JSON.stringify({ email: account.email, password: account.password }));
    expect(res.status).toBe(400);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses a body over 10 KB", async () => {
    const res = await request(app)
      .post("/auth/login")
      .send({ email: "a@example.test", password: "x".repeat(11 * 1024) });
    expect(res.status).toBe(413);
  });

  it.each([[[]], ["text"], [null]])("answers the JSON body %j with a clean 400", async (body) => {
    const res = await request(app).post("/auth/login").set("content-type", "application/json").send(JSON.stringify(body));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
  });

  it("does not accept a query object as an email or password", async () => {
    expect(
      (
        await request(app)
          .post("/auth/login")
          .send({ email: { $ne: null }, password: { $ne: null } })
      ).status,
    ).toBe(400);
  });
});

describe("session cookies", () => {
  it("cannot be read by scripts, are not sent cross-site, and end with the session", async () => {
    const res = await login(await createAccount());
    const cookies = res.headers["set-cookie"] as unknown as string[];
    expect(cookies).toHaveLength(2);
    for (const c of cookies) expect(c).toMatch(/HttpOnly/i);
    for (const c of cookies) expect(c).toMatch(/SameSite=lax/i);
    expect(cookies.find((c) => c.includes("_access="))).toMatch(/Max-Age=900\b/);
    expect(cookies.find((c) => c.includes("_refresh="))).toMatch(/Max-Age=604800\b/);
  });
});
