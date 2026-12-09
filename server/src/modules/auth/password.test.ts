/*
 * Integration tests for forgot-password, reset-password and change-password: the real app over HTTP (Supertest)
 * against a throwaway MongoDB. Codes are read from the in-memory mailer, so no email is sent.
 * Sign-up, login, tokens and sessions are covered in auth.test.ts.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, createAccount, signIn, signedIn, lastEmailTo } = await setupIntegration("evspot_password_test");
const { User } = await import("./models/user/user.model.js");
const { PasswordReset } = await import("./models/password-reset/passwordReset.model.js");

/** The 6-digit code in the newest email to this address. */
function resetCodeFor(email: string): string {
  const code = lastEmailTo(email)?.text.match(/code is: (\d{6})/)?.[1];
  expect(code, `no code was emailed to ${email}`).toBeDefined();
  return code!;
}

const login = (email: string, password: string) => request(app).post("/auth/login").send({ email, password });

describe("forgot password -> verify code -> reset", () => {
  it("resets the password with the emailed code, signs every device out, and the old password stops working", async () => {
    const account = await createAccount();
    const device = await signIn(account);

    const forgot = await request(app).post("/auth/forgot-password").send({ email: account.email });
    expect(forgot.status).toBe(200);
    const code = resetCodeFor(account.email);
    // Only a hash of the code is stored.
    expect(JSON.stringify(await PasswordReset.findOne({ email: account.email }))).not.toContain(code);

    const verified = await request(app).post("/auth/verify-reset-code").send({ email: account.email, code });
    expect(verified.status).toBe(200);
    const { resetToken } = verified.body.data as { resetToken: string };
    expect(resetToken.length).toBeGreaterThanOrEqual(20);

    const reset = await request(app).post("/auth/reset-password").send({ email: account.email, resetToken, password: "a brand new secret 7" });
    expect(reset.status).toBe(200);

    expect((await login(account.email, account.password)).status).toBe(401);
    expect((await login(account.email, "a brand new secret 7")).status).toBe(200);
    // The session that was open before the reset can no longer be refreshed.
    expect((await device.post("/auth/refresh")).status).toBe(401);
    // The reset is used up.
    expect(await PasswordReset.findOne({ email: account.email })).toBeNull();
  });

  it("answers an unknown email exactly like a known one, and sends nothing", async () => {
    const known = await createAccount();
    const a = await request(app).post("/auth/forgot-password").send({ email: known.email });
    const b = await request(app).post("/auth/forgot-password").send({ email: "nobody-here@example.test" });
    expect(b.status).toBe(a.status);
    expect(b.body).toEqual(a.body);
    expect(lastEmailTo("nobody-here@example.test")).toBeUndefined();
  });

  it("rejects a wrong code and says how many tries are left", async () => {
    const account = await createAccount();
    await request(app).post("/auth/forgot-password").send({ email: account.email }).expect(200);
    const right = resetCodeFor(account.email);
    const wrong = right === "000000" ? "111111" : "000000";

    const res = await request(app).post("/auth/verify-reset-code").send({ email: account.email, code: wrong });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_OTP");
    expect(res.body.message).toMatch(/4 attempts left/);
  });

  it("refuses a forged or reused reset token, and leaves the password alone", async () => {
    const account = await createAccount();
    await request(app).post("/auth/forgot-password").send({ email: account.email }).expect(200);
    const { body } = await request(app)
      .post("/auth/verify-reset-code")
      .send({ email: account.email, code: resetCodeFor(account.email) })
      .expect(200);

    const forged = await request(app)
      .post("/auth/reset-password")
      .send({ email: account.email, resetToken: "x".repeat(43), password: "attacker chosen 1" });
    expect(forged.status).toBe(400);
    expect(forged.body.code).toBe("RESET_SESSION_INVALID");

    await request(app).post("/auth/reset-password").send({ email: account.email, resetToken: body.data.resetToken, password: "first new pass 1" }).expect(200);
    const reused = await request(app).post("/auth/reset-password").send({ email: account.email, resetToken: body.data.resetToken, password: "second new pass 2" });
    expect(reused.status).toBe(400);
    expect((await login(account.email, "first new pass 1")).status).toBe(200);
  });

  it("refuses a reset token issued for another account", async () => {
    const asha = await createAccount();
    const ravi = await createAccount();
    await request(app).post("/auth/forgot-password").send({ email: asha.email }).expect(200);
    const { body } = await request(app)
      .post("/auth/verify-reset-code")
      .send({ email: asha.email, code: resetCodeFor(asha.email) })
      .expect(200);

    const res = await request(app).post("/auth/reset-password").send({ email: ravi.email, resetToken: body.data.resetToken, password: "hijacked pass 1" });
    expect(res.status).toBe(400);
    expect((await login(ravi.email, ravi.password)).status).toBe(200);
  });

  it("applies the password rules to the new password", async () => {
    const account = await createAccount();
    await request(app).post("/auth/forgot-password").send({ email: account.email }).expect(200);
    const { body } = await request(app)
      .post("/auth/verify-reset-code")
      .send({ email: account.email, code: resetCodeFor(account.email) })
      .expect(200);

    const res = await request(app).post("/auth/reset-password").send({ email: account.email, resetToken: body.data.resetToken, password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty("password");
  });
});

describe("change password (signed in)", () => {
  it("needs a session", async () => {
    const res = await request(app).post("/auth/change-password").send({ currentPassword: "x", newPassword: "something new 1" });
    expect(res.status).toBe(401);
  });

  it("changes the password when the current one is right, and the new one works for login", async () => {
    const { account, agent } = await signedIn();
    // passwordHash is never selected by default (select: false), so ask for it.
    const hashOf = async () => (await User.findById(account.id).select("+passwordHash"))?.passwordHash;
    const before = await hashOf();
    expect(before).toBeDefined();

    const res = await agent.post("/auth/change-password").send({ currentPassword: account.password, newPassword: "a changed secret 5" });

    expect(res.status).toBe(200);
    expect(await hashOf()).not.toBe(before);
    expect((await login(account.email, "a changed secret 5")).status).toBe(200);
    expect((await login(account.email, account.password)).status).toBe(401);
  });

  it("answers 400 (not 401) for a wrong current password, so the app does not think the session expired", async () => {
    const { agent } = await signedIn();
    const res = await agent.post("/auth/change-password").send({ currentPassword: "not my password", newPassword: "a changed secret 5" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("CURRENT_PASSWORD_WRONG");
  });

  it("refuses the same password again, and one that breaks the rules", async () => {
    const { account, agent } = await signedIn();
    expect((await agent.post("/auth/change-password").send({ currentPassword: account.password, newPassword: account.password })).status).toBe(400);
    const short = await agent.post("/auth/change-password").send({ currentPassword: account.password, newPassword: "short" });
    expect(short.status).toBe(400);
    expect(short.body.errors).toHaveProperty("newPassword");
  });
});
