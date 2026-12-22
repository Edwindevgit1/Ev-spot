/* Integration tests for what the other services send here: notices (stored once per key) and emails. */
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { routePaths } from "./app";
import { setupIntegration } from "./integration";

const { app, env, mailer, internal } = await setupIntegration("evspot_notification_internal_test");
const { Notification } = await import("@/models/notification/notification.model");

const userId = () => new mongoose.Types.ObjectId().toString();
const email = { to: "asha@example.test", subject: "Your EV Spot code: 123456", text: "Your EV Spot verification code is: 123456", html: "<p>123456</p>" };

describe("the addresses it answers", () => {
  it("serves exactly these", () => {
    expect(routePaths).toEqual([
      "/[...path]",
      "/health",
      "/internal/emails",
      "/internal/notifications",
      "/ready",
      "/user/notifications",
      "/user/notifications/[id]/read",
      "/user/notifications/read-all",
      "/user/notifications/stream",
    ]);
  });
});

describe("storing a notice", () => {
  it("stores it once per key, however often it is sent, and keeps the time the sender gave", async () => {
    const id = userId();
    const sent = { key: "outbox-1", userId: id, title: "Booking confirmed", body: "See you at 3:00 pm.", createdAt: "2026-12-18T05:00:00.000Z" };
    const first = await internal("/internal/notifications", sent);
    const again = await internal("/internal/notifications", sent);
    expect([first.status, first.body.data.created]).toEqual([201, true]);
    expect([again.status, again.body.data.created]).toEqual([200, false]);
    const stored = await Notification.find({ userId: id });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.createdAt.toISOString()).toBe("2026-12-18T05:00:00.000Z");
  });

  it("checks what it is sent", async () => {
    for (const body of [
      { key: "", userId: userId(), title: "t", body: "b" },
      { key: "k", userId: "nope", title: "t", body: "b" },
      { key: "k", userId: userId(), title: "", body: "b" },
      { key: "k", userId: userId(), title: "t", body: "x".repeat(501) },
    ]) {
      expect((await internal("/internal/notifications", body)).status).toBe(400);
    }
  });

  it("is for the other services only", async () => {
    const id = userId();
    for (const key of ["", "wrong".repeat(10)]) {
      const res = await internal("/internal/notifications", { key: "k-x", userId: id, title: "t", body: "b" }, key);
      expect([res.status, res.body.code]).toEqual([401, "SERVICE_KEY_INVALID"]);
    }
    expect(await Notification.countDocuments({ userId: id })).toBe(0);
  });
});

describe("sending an email", () => {
  it("sends it as written", async () => {
    expect((await internal("/internal/emails", email)).status).toBe(200);
    expect(mailer.lastTo("asha@example.test")).toEqual(email);
  });

  it("answers 502 when the mail server fails, so the caller can say so", async () => {
    const spy = vi.spyOn(mailer, "send").mockRejectedValueOnce(new Error("smtp down"));
    const res = await internal("/internal/emails", { ...email, to: "ravi@example.test" });
    expect([res.status, res.body.code]).toEqual([502, "EMAIL_NOT_SENT"]);
    spy.mockRestore();
  });

  it("checks what it is sent, and is for the other services only", async () => {
    expect((await internal("/internal/emails", { ...email, to: "nope" })).status).toBe(400);
    expect((await internal("/internal/emails", email, "")).status).toBe(401);
    expect((await request(app).post("/internal/emails").send(email)).status).toBe(401);
  });
});

describe("health", () => {
  it("is ready while the database answers", async () => {
    expect((await request(app).get("/ready")).body.data.ready).toBe(true);
    await mongoose.disconnect();
    try {
      expect((await request(app).get("/health")).status).toBe(200);
      expect((await request(app).get("/ready")).status).toBe(503);
    } finally {
      await mongoose.connect(env.MONGODB_URI);
    }
  });
});
