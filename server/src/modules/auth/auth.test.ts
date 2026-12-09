import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_auth_test";
process.env.CLIENT_URL = "http://localhost:5173,http://localhost:5174";

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { User } = await import("./models/user/user.model.js");
const { Session } = await import("./models/session/session.model.js");
const { PendingSignup } = await import("./models/pending-signup/pendingSignup.model.js");
const { jwtConfig } = await import("../../shared/config/jwt.js");
const { TokenService } = await import("./services/auth/token.service.js");
const { BcryptPasswordHasher } = await import("./services/auth/bcryptPasswordHasher.js");
const { mailer } = await import("../../shared/config/dependencies.js");

let base = "";
let server: import("node:http").Server;

beforeAll(async () => {
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.syncIndexes();
  server = new App().app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

/** Session cookies are named per account: ev_<account id>_access / _refresh (admin uses "admin"). Find the driver one in a jar. */
const cookieFor = (jar: Map<string, string>, part: "access" | "refresh") => [...jar.keys()].find((k) => new RegExp(`^ev_[a-f0-9]{24}_${part}$`).test(k))!;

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

/** The 6-digit code the app "emailed" to this address. Tests use the in-memory mailer, so no real email is sent. */
function codeFor(email: string): string {
  const code = mailer.lastTo?.(email)?.text.match(/code is: (\d{6})/)?.[1];
  assert.ok(code, `no verification code was emailed to ${email}`);
  return code;
}
const verify = (c: ReturnType<typeof client>, email: string, code = codeFor(email)) =>
  c.call("/auth/verify-email", { body: { email, code } });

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
  it("keeps the sign-up pending with a hashed code, lowercases the email, emails a 6-digit code, and returns no session", async () => {
    const r = await client().call("/auth/signup", { body: good });
    assert.equal(r.status, 201);
    assert.equal(r.json.success, true);
    assert.equal(r.json.data.email, "driver@example.test");
    assert.equal(r.setCookie.length, 0, "no session until the email is verified");
    const text = JSON.stringify(r.json);
    assert.equal(text.includes("passwordHash"), false);
    assert.equal(text.includes("correct horse"), false);
    assert.equal(/accessToken|refreshToken|"user"/.test(text), false);
    assert.match(codeFor("driver@example.test"), /^\d{6}$/);

    assert.equal(await User.exists({ email: "driver@example.test" }), null, "no account is created before the code is entered");
    const pending = await PendingSignup.findOne({ email: "driver@example.test" });
    assert.equal(pending?.name, good.name);
    assert.notEqual(pending?.passwordHash, good.password, "the password is hashed");
    assert.ok(pending?.otp.codeHash, "only a hash of the code is stored");
    assert.equal(JSON.stringify(pending?.otp).includes(codeFor("driver@example.test")), false);
  });

  it("a second sign-up for the same unverified email replaces the first, and still creates no account", async () => {
    const email = "replace@example.test";
    await client().call("/auth/signup", { body: { ...good, email, name: "First Name" } });
    const r = await client().call("/auth/signup", { body: { ...good, email: email.toUpperCase(), name: "Second Name" } });
    assert.equal(r.status, 201);
    assert.equal(await PendingSignup.countDocuments({ email }), 1);
    assert.equal((await PendingSignup.findOne({ email }))?.name, "Second Name");
    assert.equal(await User.exists({ email }), null);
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
    await verify(client(), "owner@example.test");
    const owner = await User.findOne({ email: "owner@example.test" });
    assert.equal(owner?.role, "owner");
    assert.equal(owner?.ownerStatus, "pending");
    assert.equal(owner?.phone, "+91 98765-43210");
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
    await verify(client(), "nophone-driver@example.test");
    assert.equal((await User.findOne({ email: "nophone-driver@example.test" }))?.phone, undefined);
  });

  it("rejects passwords over 72 bytes instead of truncating", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "long@example.test", password: "x".repeat(73) } });
    assert.equal(r.status, 400);
  });

  it("ignores unknown fields such as a smuggled role or id", async () => {
    const r = await client().call("/auth/signup", { body: { ...good, email: "extra@example.test", _id: "000000000000000000000000", isAdmin: true } });
    assert.equal(r.status, 201);
    await verify(client(), "extra@example.test");
    const user = await User.findOne({ email: "extra@example.test" });
    assert.notEqual(user?._id.toString(), "000000000000000000000000");
    assert.equal(user?.role, "user");
  });
});

describe("email verification", () => {
  it("refuses login until the code is entered: no account exists yet, so 401 INVALID_CREDENTIALS, no cookies", async () => {
    const c = client();
    const r = await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    assert.equal(r.status, 401);
    assert.equal(r.json.code, "INVALID_CREDENTIALS");
    assert.equal(r.setCookie.length, 0);
  });

  it("rejects a wrong code, says how many tries are left, and does not verify", async () => {
    const c = client();
    const real = codeFor("driver@example.test");
    const wrong = real === "000000" ? "000001" : "000000";
    const r = await verify(c, "driver@example.test", wrong);
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "INVALID_OTP");
    assert.match(r.json.message, /4 attempts left/);
    assert.equal(await User.exists({ email: "driver@example.test" }), null, "no account until the code is right");
    assert.equal((await PendingSignup.findOne({ email: "driver@example.test" }))?.otp.attempts, 1);
  });

  it("verifying with the right code creates the verified account, and the account can then log in", async () => {
    const c = client();
    const r = await verify(c, "driver@example.test");
    assert.equal(r.status, 200);
    assert.equal(r.setCookie.length, 0, "verifying does not log you in: the login page does");
    const created = await User.findOne({ email: "driver@example.test" });
    assert.equal(created?.emailVerified, true);
    assert.equal(created?.name, good.name);
    assert.equal(await PendingSignup.exists({ email: "driver@example.test" }), null, "the pending sign-up is gone");
    const login = await client().call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    assert.equal(login.status, 200);
  });

  it("a finished sign-up cannot be verified again, and the email cannot sign up again", async () => {
    const r = await verify(client(), "driver@example.test", "123456");
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "INVALID_OTP");
    const again = await client().call("/auth/signup", { body: good });
    assert.equal(again.status, 409);
    assert.equal(again.json.code, "EMAIL_TAKEN");
    assert.ok(again.json.errors.email);
  });

  it("a verified account gets no resend", async () => {
    const before = mailer.sent?.length ?? 0;
    const resend = await client().call("/auth/resend-code", { body: { email: "driver@example.test" } });
    assert.equal(resend.status, 200);
    assert.equal(mailer.sent?.length ?? 0, before, "no mail is sent for a verified account");
  });

  it("locks the code after 5 wrong guesses, even the right one, until a new code is sent", async () => {
    const email = "attempts@example.test";
    await client().call("/auth/signup", { body: { ...good, email } });
    const real = codeFor(email);
    const wrong = real === "000000" ? "000001" : "000000";
    for (let i = 0; i < 4; i++) assert.equal((await verify(client(), email, wrong)).status, 400);
    // The fifth wrong guess is the one that locks the code.
    assert.equal((await verify(client(), email, wrong)).json.code, "OTP_ATTEMPTS_EXCEEDED");
    const locked = await verify(client(), email, real);
    assert.equal(locked.status, 429);
    assert.equal(locked.json.code, "OTP_ATTEMPTS_EXCEEDED");

    await PendingSignup.updateOne({ email }, { "otp.sentAt": new Date(Date.now() - 31_000) });
    await client().call("/auth/resend-code", { body: { email } });
    const fresh = await verify(client(), email, codeFor(email));
    assert.equal(fresh.status, 200, "a new code starts with a fresh attempt count");
  });

  it("rejects an expired code with OTP_EXPIRED", async () => {
    const email = "expired@example.test";
    await client().call("/auth/signup", { body: { ...good, email } });
    await PendingSignup.updateOne({ email }, { "otp.expiresAt": new Date(Date.now() - 1000) });
    const r = await verify(client(), email);
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "OTP_EXPIRED");
  });

  it("enforces the 30-second resend cooldown on the server, then a resend makes the old code useless", async () => {
    const email = "resend@example.test";
    await client().call("/auth/signup", { body: { ...good, email } });
    const oldCode = codeFor(email);

    const tooSoon = await client().call("/auth/resend-code", { body: { email } });
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.json.code, "RESEND_COOLDOWN");
    assert.match(tooSoon.json.message, /wait \d+ seconds/);

    await PendingSignup.updateOne({ email }, { "otp.sentAt": new Date(Date.now() - 31_000) });
    const ok = await client().call("/auth/resend-code", { body: { email } });
    assert.equal(ok.status, 200);
    const newCode = codeFor(email);
    if (newCode !== oldCode) assert.equal((await verify(client(), email, oldCode)).status, 400, "the old code no longer works");
    assert.equal((await verify(client(), email, newCode)).status, 200);
  });

  it("answers resend for an unknown email the same way, and sends nothing", async () => {
    const before = mailer.sent?.length ?? 0;
    const r = await client().call("/auth/resend-code", { body: { email: "nobody@example.test" } });
    assert.equal(r.status, 200);
    assert.equal(mailer.sent?.length ?? 0, before);
  });

  it("validates the code format", async () => {
    const r = await verify(client(), "driver@example.test", "12ab");
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "VALIDATION");
    assert.ok(r.json.errors.code);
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

    const oldRefresh = c.jar.get(cookieFor(c.jar, "refresh"))!;
    const rotated = await c.call("/auth/refresh", { method: "POST" });
    assert.equal(rotated.status, 200);
    assert.notEqual(c.jar.get(cookieFor(c.jar, "refresh")), oldRefresh);

    const out = await c.call("/auth/logout", { method: "POST" });
    assert.equal(out.status, 200);
    assert.equal(out.json.success, true);
    assert.equal((await c.call("/auth/me")).status, 401);
    assert.equal((await c.call("/auth/refresh", { method: "POST" })).status, 401);
  });

  it("two simultaneous refreshes with the same token: exactly one wins, and the loser does not log everyone out", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const token = c.jar.get(cookieFor(c.jar, "refresh"))!;
    const a = client();
    const b = client();
    a.jar.set(cookieFor(c.jar, "refresh"), token);
    b.jar.set(cookieFor(c.jar, "refresh"), token);
    const [ra, rb] = await Promise.all([a.call("/auth/refresh", { method: "POST" }), b.call("/auth/refresh", { method: "POST" })]);
    assert.deepEqual([ra.status, rb.status].sort(), [200, 401]);
    const winner = ra.status === 200 ? a : b;
    assert.equal((await winner.call("/auth/refresh", { method: "POST" })).status, 200, "winner's new session is still valid");
  });

  it("a refresh token reused after the grace window revokes the whole family", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const stolen = c.jar.get(cookieFor(c.jar, "refresh"))!;
    await c.call("/auth/refresh", { method: "POST" });
    const current = c.jar.get(cookieFor(c.jar, "refresh"))!;

    await Session.updateOne({ tokenHash: new TokenService(jwtConfig).hashRefreshToken(stolen) }, { revokedAt: new Date(Date.now() - 60_000) });

    const thief = client();
    thief.jar.set(cookieFor(c.jar, "refresh"), stolen);
    assert.equal((await thief.call("/auth/refresh", { method: "POST" })).status, 401);

    const victim = client();
    victim.jar.set(cookieFor(c.jar, "refresh"), current);
    assert.equal((await victim.call("/auth/refresh", { method: "POST" })).status, 401);
  });

  it("rejects a tampered access token", async () => {
    const c = client();
    await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    c.jar.set(cookieFor(c.jar, "access"), c.jar.get(cookieFor(c.jar, "access"))!.slice(0, -3) + "abc");
    assert.equal((await c.call("/auth/me")).status, 401);
  });
});

describe("admin login", () => {
  const admin = { email: "admin@example.test", password: "an admin passphrase 1" };

  beforeAll(async () => {
    await User.create({ name: "Admin", email: admin.email, passwordHash: await new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS).hash(admin.password), role: "admin", emailVerified: true });
  });

  it("lets an admin in and proves the role server-side", async () => {
    const c = client();
    const r = await c.call("/auth/admin/login", { body: admin });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.user.role, "admin");
    assert.equal(r.setCookie.length, 2);
    const me = await c.call("/auth/admin/me", { headers: { "x-session-role": "admin" } });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.email, admin.email);
  });

  it("refuses an admin on the shared driver/owner login, with the same error as a wrong password", async () => {
    const c = client();
    const r = await c.call("/auth/login", { body: admin });
    const wrong = await client().call("/auth/login", { body: { email: admin.email, password: "wrong password!!" } });
    assert.equal(r.status, 401);
    assert.deepEqual(r.json, wrong.json);
    assert.equal(r.setCookie.length, 0);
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
    assert.equal((await c.call("/auth/admin/me", { headers: { "x-session-role": "admin" } })).status, 403);
    await User.updateOne({ email: admin.email }, { role: "admin" });
  });
});

describe("separate sessions per role in one browser", () => {
  const admin = { email: "both-admin@example.test", password: "an admin passphrase 1" };
  const owner = { email: "both-owner@example.test", password: "an owner passphrase 1" };

  it("lets a driver, an owner and an admin be signed in together, and logging one out leaves the others", async () => {
    const hasher = new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS);
    await User.create({ name: "Admin", email: admin.email, passwordHash: await hasher.hash(admin.password), role: "admin", emailVerified: true });
    await User.create({ name: "Owner", email: owner.email, passwordHash: await hasher.hash(owner.password), role: "owner", ownerStatus: "approved", phone: "9876543210", emailVerified: true });

    const c = client(); // one cookie jar = one browser
    const driverLogin = await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const driverId: string = driverLogin.json.data.user.id;
    const ownerLogin = await c.call("/auth/login", { body: owner });
    assert.equal(ownerLogin.status, 200);
    const ownerId: string = ownerLogin.json.data.user.id;
    assert.equal((await c.call("/auth/login", { body: admin })).status, 401, "admins cannot use the shared login");
    assert.equal((await c.call("/auth/admin/login", { body: admin })).status, 200);
    assert.equal((await c.call("/auth/admin/login", { body: owner })).status, 401, "owners cannot use the admin login");

    const as = (key: string) => ({ headers: { "x-session-role": key } });
    assert.equal((await c.call("/auth/me", as(driverId))).json.data.user.email, "driver@example.test");
    assert.equal((await c.call("/auth/me", as(ownerId))).json.data.user.email, owner.email);
    assert.equal((await c.call("/auth/me", as("admin"))).json.data.user.email, admin.email);

    // The admin logs out: the driver and the owner are still signed in.
    assert.equal((await c.call("/auth/logout", { method: "POST", ...as("admin") })).status, 200);
    assert.equal((await c.call("/auth/me", as("admin"))).status, 401);
    assert.equal((await c.call("/auth/me", as(driverId))).status, 200);
    assert.equal((await c.call("/auth/me", as(ownerId))).status, 200);

    // And the other way round: the owner logs out, the driver stays.
    await c.call("/auth/logout", { method: "POST", ...as(ownerId) });
    assert.equal((await c.call("/auth/me", as(ownerId))).status, 401);
    assert.equal((await c.call("/auth/me", as(driverId))).status, 200);
  });

  it("does not treat a tab with no role header as the admin when only an admin is signed in", async () => {
    const c = client();
    assert.equal((await c.call("/auth/admin/login", { body: admin })).status, 200);
    assert.equal((await c.call("/auth/me")).status, 401, "a new driver/owner tab is not signed in");
    assert.equal((await c.call("/auth/me", { headers: { "x-session-role": "admin" } })).status, 200);
  });

  it("keeps two drivers signed in side by side in one browser, and logging one out leaves the other", async () => {
    const second = { email: "second-driver@example.test", password: "a second driver passphrase 1" };
    await User.create({ name: "Second Driver", email: second.email, passwordHash: await new BcryptPasswordHasher(env.BCRYPT_SALT_ROUNDS).hash(second.password), role: "user", emailVerified: true });
    const c = client();
    const one = await c.call("/auth/login", { body: { email: "driver@example.test", password: good.password } });
    const two = await c.call("/auth/login", { body: second });
    assert.equal(one.status, 200);
    assert.equal(two.status, 200);
    const oneId: string = one.json.data.user.id;
    const twoId: string = two.json.data.user.id;
    const as = (key: string) => ({ headers: { "x-session-role": key } });

    assert.equal((await c.call("/auth/me", as(oneId))).json.data.user.email, "driver@example.test");
    assert.equal((await c.call("/auth/me", as(twoId))).json.data.user.email, second.email);

    await c.call("/auth/logout", { method: "POST", ...as(twoId) });
    assert.equal((await c.call("/auth/me", as(twoId))).status, 401);
    assert.equal((await c.call("/auth/me", as(oneId))).json.data.user.email, "driver@example.test");
  });
});
