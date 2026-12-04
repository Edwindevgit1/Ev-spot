import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_auth_test";
process.env.CLIENT_URL = "http://localhost:5173,http://localhost:5174";

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("./models/user/user.model.js");
const { Session } = await import("./models/session/session.model.js");
const { jwtConfig } = await import("../../shared/config/jwt.js");
const { TokenService } = await import("./services/auth/token.service.js");
const { BcryptPasswordHasher } = await import("./services/auth/bcryptPasswordHasher.js");

let base = "";
let server: import("node:http").Server;

before(async () => {
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  server = new App().app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

/** Tiny cookie-jar fetch so tests behave like a browser. */
function client() {
  const jar = new Map<string, string>();
  return {
    jar,
    async call(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string } = {}) {
      const res = await fetch(base + path, {
        method: init.method ?? (init.body || init.rawBody ? "POST" : "GET"),
        headers: { "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...init.headers },
        body: init.rawBody ?? (init.body ? JSON.stringify(init.body) : undefined),
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(";");
        const [k, ...v] = pair!.split("=");
        const val = v.join("=");
        if (/max-age=0|expires=thu, 01 jan 1970/i.test(c) || val === "") jar.delete(k!);
        else jar.set(k!, val);
      }
      const text = await res.text();
      return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null, setCookie: res.headers.getSetCookie() };
    },
  };
}

const good = { name: "Test Driver", email: "Driver@Example.test", password: "correct horse 9", role: "user" };

describe("response envelope", () => {
  it("wraps success as { success, message, data } and errors as { success:false, message, code }", async () => {
    const ok = await client().call("/health");
    assert.equal(ok.json.success, true);
    assert.equal(typeof ok.json.message, "string");
    assert.equal(ok.json.data.service, "ev-spot-server");

    const nf = await client().call("/nope");
    assert.equal(nf.status, 404);
    assert.deepEqual(Object.keys(nf.json).sort(), ["code", "message", "success"]);
    assert.equal(nf.json.success, false);
    assert.equal(nf.json.code, "NOT_FOUND");
  });

  it("answers malformed JSON with a clean 400, not a stack trace", async () => {
    const r = await client().call("/auth/login", { rawBody: "{ not json" });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "BAD_JSON");
    assert.equal(JSON.stringify(r.json).includes("SyntaxError"), false);
  });
});

describe("CORS", () => {
  it("allows only the configured web origins, with credentials", async () => {
    const allowed = await client().call("/health", { headers: { origin: "http://localhost:5173" } });
    assert.equal(allowed.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");

    const evil = await client().call("/health", { headers: { origin: "https://evil.example" } });
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
  });
});

describe("signup", () => {
  it("creates an account, lowercases the email, sets httpOnly cookies, never returns the hash or a token", async () => {
    const c = client();
    const r = await c.call("/auth/signup", { body: good });
    assert.equal(r.status, 201);
    assert.equal(r.json.success, true);
    assert.equal(r.json.data.user.email, "driver@example.test");
    assert.equal(r.json.data.user.role, "user");
    const text = JSON.stringify(r.json);
    assert.equal(text.includes("passwordHash"), false);
    assert.equal(text.includes("correct horse"), false);
    assert.equal(/accessToken|refreshToken/.test(text), false, "tokens must only travel in cookies");
    assert.equal(r.setCookie.length, 2);
    assert.ok(r.setCookie.every((x) => /HttpOnly/i.test(x) && /SameSite=Lax/i.test(x)));
  });

  it("rejects a duplicate email with EMAIL_TAKEN and a per-field error", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "DRIVER@example.test" } });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, "EMAIL_TAKEN");
    assert.ok(r.json.errors.email);
  });

  it("validates input and reports per-field messages", async () => {
    const r = await client().call("/auth/signup", { body: { name: "A", email: "nope", password: "short" } });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "VALIDATION");
    assert.ok(r.json.errors.name && r.json.errors.email && r.json.errors.password);
  });

  it("cannot self-register as admin", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "sneaky@example.test", role: "admin" } });
    assert.equal(r.status, 400);
    assert.equal(await User.exists({ email: "sneaky@example.test" }), null);
  });

  it("owners start as pending", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "owner@example.test", role: "owner", phone: "+91 98765-43210" } });
    assert.equal(r.status, 201);
    assert.equal(r.json.data.user.role, "owner");
    assert.equal(r.json.data.user.ownerStatus, "pending");
    assert.equal(r.json.data.user.phone, "+91 98765-43210");
  });

  it("owners must give a mobile number, with a field error", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "nophone@example.test", role: "owner" } });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "VALIDATION");
    assert.ok(r.json.errors.phone);
  });

  it("rejects a malformed mobile number for owners and for drivers who give one", async () => {
    const owner = await client().call("/auth/signup", { body: { ...good, email: "badphone@example.test", role: "owner", phone: "12-ab" } });
    assert.equal(owner.status, 400);
    assert.ok(owner.json.errors.phone);
    const driver = await client().call("/auth/signup", { body: { ...good, email: "badphone2@example.test", phone: "abc" } });
    assert.equal(driver.status, 400);
  });

  it("drivers may sign up without a mobile number", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "nophone-driver@example.test" } });
    assert.equal(r.status, 201);
    assert.equal(r.json.data.user.phone, undefined);
  });

  it("rejects passwords over 72 bytes instead of truncating", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "long@example.test", password: "x".repeat(73) } });
    assert.equal(r.status, 400);
  });

  it("ignores unknown fields such as a smuggled role or id", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "extra@example.test", _id: "000000000000000000000000", isAdmin: true } });
    assert.equal(r.status, 201);
    assert.notEqual(r.json.data.user.id, "000000000000000000000000");
    assert.equal(r.json.data.user.role, "user");
  });
});

describe("login, me, refresh, logout", () => {
  it("gives the same error for a wrong password and an unknown email", async () => {
    const a = await client().call("/auth/login", { body: { email: "driver@example.test", password: "wrong password!" } });
    const b = await client().call("/auth/login", { body: { email: "ghost@example.test", password: "wrong password!" } });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.deepEqual(a.json, b.json);
    assert.equal(a.json.code, "INVALID_CREDENTIALS");
  });

  it("logs in, serves /me, refreshes with rotation, and logs out", async () => {
    const c = client();
    assert.equal((await c.call("/auth/me")).status, 401);

    const login = await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    assert.equal(login.status, 200);
    assert.equal((await c.call("/auth/me")).json.data.user.email, "driver@example.test");

    const oldRefresh = c.jar.get("ev_refresh")!;
    const rotated = await c.call("/auth/refresh", { method: "POST" });
    assert.equal(rotated.status, 200);
    assert.notEqual(c.jar.get("ev_refresh"), oldRefresh);

    const out = await c.call("/auth/logout", { method: "POST" });
    assert.equal(out.status, 200);
    assert.equal(out.json.success, true);
    assert.equal((await c.call("/auth/me")).status, 401);
    assert.equal((await c.call("/auth/refresh", { method: "POST" })).status, 401);
  });

  it("two simultaneous refreshes with the same token: exactly one wins, and the loser does not log everyone out", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const token = c.jar.get("ev_refresh")!;
    const a = client();
    const b = client();
    a.jar.set("ev_refresh", token);
    b.jar.set("ev_refresh", token);
    const [ra, rb] = await Promise.all([a.call("/auth/refresh", { method: "POST" }), b.call("/auth/refresh", { method: "POST" })]);
    assert.deepEqual([ra.status, rb.status].sort(), [200, 401]);
    const winner = ra.status === 200 ? a : b;
    assert.equal((await winner.call("/auth/refresh", { method: "POST" })).status, 200, "winner's new session is still valid");
  });

  it("a refresh token reused after the grace window revokes the whole family", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const stolen = c.jar.get("ev_refresh")!;
    await c.call("/auth/refresh", { method: "POST" });
    const current = c.jar.get("ev_refresh")!;

    await Session.updateOne({ tokenHash: new TokenService(jwtConfig).hashRefreshToken(stolen) }, { revokedAt: new Date(Date.now() - 60_000) });

    const thief = client();
    thief.jar.set("ev_refresh", stolen);
    assert.equal((await thief.call("/auth/refresh", { method: "POST" })).status, 401);

    const victim = client();
    victim.jar.set("ev_refresh", current);
    assert.equal((await victim.call("/auth/refresh", { method: "POST" })).status, 401);
  });

  it("rejects a tampered access token", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    c.jar.set("ev_access", c.jar.get("ev_access")!.slice(0, -3) + "abc");
    assert.equal((await c.call("/auth/me")).status, 401);
  });
});

describe("admin login", () => {
  const admin = { email: "admin@example.test", password: "an admin passphrase 1" };

  before(async () => {
    await User.create({ name: "Admin", email: admin.email, passwordHash: await new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS).hash(admin.password), role: "admin" });
  });

  it("lets an admin in and proves the role server-side", async () => {
    const c = client();
    const r = await c.call("/auth/admin/login", { body: admin });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.user.role, "admin");
    assert.equal(r.setCookie.length, 2);
    const me = await c.call("/auth/admin/me");
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.email, admin.email);
  });

  it("gives a non-admin the same error as a wrong password, with no session and no cookies", async () => {
    const asDriver = await client().call("/auth/admin/login", { body: { email: "driver@example.test", password: good.password } });
    const wrongPw = await client().call("/auth/admin/login", { body: { email: admin.email, password: "wrong password!!" } });
    const unknown = await client().call("/auth/admin/login", { body: { email: "ghost@example.test", password: "whatever123" } });
    for (const r of [asDriver, wrongPw, unknown]) {
      assert.equal(r.status, 401);
      assert.equal(r.setCookie.length, 0);
    }
    assert.deepEqual(asDriver.json, wrongPw.json);
    assert.deepEqual(asDriver.json, unknown.json);
  });

  it("refuses /admin/me to a signed-in non-admin (403) and to a signed-out visitor (401)", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const r = await c.call("/auth/admin/me");
    assert.equal(r.status, 403);
    assert.equal(r.json.code, "FORBIDDEN");
    assert.equal((await client().call("/auth/admin/me")).status, 401);
  });

  it("loses admin access immediately when the account is demoted", async () => {
    const c = client();
    await c.call("/auth/admin/login", { body: admin });
    await User.updateOne({ email: admin.email }, { role: "user" });
    assert.equal((await c.call("/auth/admin/me")).status, 403);
    await User.updateOne({ email: admin.email }, { role: "admin" });
  });
});
