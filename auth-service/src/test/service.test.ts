/*
 * Integration tests for what this service does as a service of its own: its health checks, the calls between it and the
 * EV Spot server, blocked accounts, and how it treats odd requests. Sign-up, login and passwords are in auth.test.ts and
 * password.test.ts.
 */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { routePaths } from "./app";
import { setupIntegration } from "./integration";

const { app, env, users, User, Credentials, createAccount, signedIn, lastEmailTo } = await setupIntegration("evspot_auth_service_test");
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
      "/internal/credentials/[id]",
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

describe("its own database", () => {
  it("holds the four auth collections, each with the indexes the sign-in rules rest on, and no accounts", async () => {
    const db = mongoose.connection.db!;
    const unique = async (name: string) => (await db.collection(name).indexes()).filter((i) => i.unique).map((i) => Object.keys(i.key).join());
    expect(await unique("auth_credentials")).toEqual(expect.arrayContaining(["email", "googleId"]));
    // The person (name, role, block) lives in the user service.
    expect((await db.listCollections().toArray()).map((c) => c.name)).not.toContain("auth_users");
    expect(await unique("auth_sessions")).toContain("tokenHash");
    expect(await unique("auth_pending_signups")).toContain("email");
    expect(await unique("auth_password_resets")).toContain("email");
    expect((await db.collection("auth_sessions").indexes()).some((i) => i.expireAfterSeconds === 0)).toBe(true);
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

describe("the account lives in the user service", () => {
  it("is created there when the code is right, with the service key; only the credentials are kept here", async () => {
    const before = users.state.created.length;
    expect((await signUp("split@example.test")).status).toBe(200);
    const made = users.state.created.slice(before);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ email: "split@example.test", name: "New Driver", role: "user" });
    const credentials = await Credentials.findById(made[0]!.id).select("+passwordHash").lean();
    expect(Object.keys(credentials!).sort()).toEqual(["__v", "_id", "createdAt", "email", "emailVerified", "passwordHash", "updatedAt"]);
  });

  it("finishes a sign-up whose account was made but whose credentials were not (a crash between the two)", async () => {
    users.add({ name: "Half Done", email: "half@example.test", role: "user" });
    expect((await signUp("half@example.test")).status).toBe(200);
    expect((await login({ email: "half@example.test", password: "correct horse 9" })).status).toBe(200);
  });

  it("does not create a second account for an email that has one", async () => {
    const account = await createAccount();
    const res = await request(app).post("/auth/signup").send({ name: "Again", email: account.email, password: "correct horse 9" });
    expect([res.status, res.body.code]).toEqual([409, "EMAIL_TAKEN"]);
  });

  it("answers 503, not 'wrong password', while the user service is down, and creates nothing", async () => {
    const account = await createAccount();
    users.state.down = true;
    try {
      const res = await login(account);
      expect([res.status, res.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
      expect(res.headers["set-cookie"]).toBeUndefined();
      await request(app).post("/auth/signup").send({ name: "Later", email: "later@example.test", password: "correct horse 9" }).expect(201);
      const code = lastEmailTo("later@example.test")?.text.match(/code is: (\d{6})/)?.[1];
      expect((await request(app).post("/auth/verify-email").send({ email: "later@example.test", code })).status).toBe(503);
    } finally {
      users.state.down = false;
    }
    expect(await Credentials.exists({ email: "later@example.test" })).toBeNull();
  });
});

describe("credentials for the user service", () => {
  const ask = (id: string, key: string = env.INTERNAL_SERVICE_KEY) => request(app).get(`/internal/credentials/${id}`).set("x-evspot-service-key", key);

  it("says whether an account has a password, and nothing else", async () => {
    const account = await createAccount();
    const res = await ask(account.id);
    expect(res.body.data).toEqual({ hasPassword: true, emailVerified: true });
    expect(JSON.stringify(res.body)).not.toContain("$2");
  });

  it("is 404 for an unknown or malformed id, and refused without the key", async () => {
    expect((await ask("64b7f0c2a1b2c3d4e5f6a7b8")).status).toBe(404);
    expect((await ask("nope")).status).toBe(404);
    expect((await ask((await createAccount()).id, "wrong".repeat(10))).status).toBe(401);
  });
});

describe("ending sessions for the user service", () => {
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
