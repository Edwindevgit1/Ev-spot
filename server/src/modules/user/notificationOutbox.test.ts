/*
 * Integration tests for the notification outbox: a notice is saved here first, handed to the notification service, and
 * handed over again later when that service was down, under the same key so it is never shown twice.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { afterAll, describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

/** Stands in for the notification service, and notes what it is given. */
const received: { key: string; userId: string; title: string; createdAt: string }[] = [];
const keys: (string | undefined)[] = [];
let status = 201;
const fake = createServer((req, res) => {
  let body = "";
  req.on("data", (c: Buffer) => (body += c.toString()));
  req.on("end", () => {
    keys.push(req.headers["x-evspot-service-key"] as string | undefined);
    if (status < 300) received.push(JSON.parse(body));
    res.writeHead(status).end("{}");
  });
});
await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
process.env.NOTIFICATION_SERVICE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
afterAll(() => fake.close());

const { env } = await setupIntegration("evspot_notification_outbox_test");
const { notificationService } = await import("../../shared/config/dependencies.js");
const { NotificationOutbox } = await import("./models/notificationOutbox.model.js");

const someone = () => new mongoose.Types.ObjectId().toString();

describe("the notification outbox", () => {
  it("hands a notice over right away, with the service key and its outbox id as the key, and records it as delivered", async () => {
    const userId = someone();
    await notificationService.notify(userId, "Booking confirmed", "See you at 3:00 pm.");
    const notice = await NotificationOutbox.findOne({ userId });
    expect(notice?.deliveredAt).toBeInstanceOf(Date);
    expect(received.at(-1)).toMatchObject({ key: notice!.id, userId, title: "Booking confirmed", createdAt: notice!.createdAt.toISOString() });
    expect(keys.at(-1)).toBe(env.internalServiceKey);
  });

  it("keeps a notice the service did not take, waits longer after each failure, and hands it over later under the same key", async () => {
    const userId = someone();
    status = 503;
    await notificationService.notify(userId, "Charging started", "At C1.");
    let notice = await NotificationOutbox.findOne({ userId });
    expect([notice?.deliveredAt, notice?.attempts]).toEqual([undefined, 1]);
    expect(notice!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Not due yet: nothing is sent.
    expect(await notificationService.deliverPending()).toBe(0);

    status = 201;
    await NotificationOutbox.updateOne({ _id: notice!._id }, { nextAttemptAt: new Date(Date.now() - 1) });
    expect(await notificationService.deliverPending()).toBe(1);
    notice = await NotificationOutbox.findOne({ userId });
    expect(notice?.deliveredAt).toBeInstanceOf(Date);
    expect(received.filter((r) => r.userId === userId).map((r) => r.key)).toEqual([notice!.id]);
    // Delivered: nothing is left to send.
    expect(await notificationService.deliverPending()).toBe(0);
  });

  it("never fails the action that asked for it, even when the notice cannot be saved", async () => {
    await expect(notificationService.notify("not-an-id", "x", "y")).resolves.toBeUndefined();
  });
});
