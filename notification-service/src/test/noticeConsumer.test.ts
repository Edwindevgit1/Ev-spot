/*
 * What becomes of the notices that the other services give to RabbitMQ. Needs a throwaway one, in RABBITMQ_TEST_URL (see
 * docs/TESTING.md). Without it nothing here runs. In CI there always is one.
 */
import { randomUUID } from "node:crypto";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import mongoose from "mongoose";
import { Connection } from "rabbitmq-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { setupIntegration } from "@/test/integration";
import { NOTICE_QUEUE, NoticeConsumer, type NoticeQueue } from "@/services/notification/noticeConsumer";
import type { NotificationService } from "@/services/notification/notification.service";

const RABBITMQ = process.env.RABBITMQ_TEST_URL ?? "";
if (process.env.CI && !RABBITMQ && process.env.GITHUB_JOB === "integration") throw new Error("RABBITMQ_TEST_URL is not set");

const { signedIn } = await setupIntegration("evspot_notification_consumer_test");
const { Notification, NOTIFICATION_TTL_SECONDS } = await import("@/models/notification/notification.model");
const { NotificationRepository } = await import("@/repositories/notification/notification.repository");
const { NotificationService: Service } = await import("@/services/notification/notification.service");
const { LiveHub } = await import("@/services/live/liveHub");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(ready: () => unknown, withinMs = 10_000): Promise<void> {
  const end = Date.now() + withinMs;
  while (!(await ready())) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await sleep(25);
  }
}
/** From an hour ago: old enough to tell from now, and still shown. */
const SENT_AT = new Date(Date.now() - 3_600_000).toISOString();
const notice = (userId = new mongoose.Types.ObjectId().toString()) => ({ key: randomUUID(), userId, title: "Booking confirmed", body: "See you at 3:00 pm.", createdAt: SENT_AT });

it("gives a notice six hours before it is set aside, well within the day that it is shown", () => {
  expect((NOTICE_QUEUE.retryAfterMs * NOTICE_QUEUE.attempts) / 3_600_000).toBe(6);
  expect(NOTIFICATION_TTL_SECONDS / 3_600).toBe(24);
});

describe.skipIf(!RABBITMQ)("notices through RabbitMQ", () => {
  let broker: Connection;
  const closers: Array<() => unknown> = [];
  beforeAll(async () => {
    broker = new Connection(RABBITMQ);
    broker.on("error", () => undefined);
    await broker.onConnect(5_000);
  });
  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
  });
  afterAll(() => broker.close());

  const make = (over: Partial<NoticeQueue> = {}): NoticeQueue => {
    const name = `test.${randomUUID()}`;
    const queue = { exchange: name, name, retryAfterMs: 100, attempts: 3, ...over };
    closers.push(async () => {
      for (const q of [name, `${name}.retry`, `${name}.dead`]) await broker.queueDelete(q);
      await broker.exchangeDelete({ exchange: name });
    });
    return queue;
  };
  /** The service's own consumer, on queues of this test's own. */
  async function consumer(queue: NoticeQueue, store?: NotificationService["store"], url = RABBITMQ) {
    const live = new LiveHub();
    const service = new Service(new NotificationRepository(), live);
    const lines: Array<{ level: string; message: string; data?: unknown }> = [];
    const at = (level: string) => (message: string, data?: unknown) => void lines.push({ level, message, data });
    const made = new NoticeConsumer(url, { store: store ?? ((data) => service.store(data)) }, { info: at("info"), warn: at("warn"), error: at("error") }, queue);
    made.start();
    let stopped = false;
    const stop = async () => {
      if (!stopped) await made.stop();
      stopped = true;
    };
    closers.push(stop);
    await until(() => lines.some((l) => l.message === "Notices arrive through RabbitMQ"));
    return { live, lines, stop };
  }
  /** As a sending service does. */
  const send = async (queue: NoticeQueue, body: unknown) => {
    const publisher = broker.createPublisher({ confirm: true });
    const { key } = body as { key?: string };
    await publisher.send({ exchange: queue.exchange, routingKey: "notice.booking", mandatory: true, durable: true, messageId: key, appId: "evspot-booking", type: "notice" }, body);
    await publisher.close();
  };
  const waiting = async (queue: string) => (await broker.queueDeclare({ queue, passive: true })).messageCount;

  it("stores each one once, however often it is sent, with the sender's time, and tells the open stream", async () => {
    const queue = make();
    const { live } = await consumer(queue);
    const { id, agent } = signedIn();
    const seen: string[] = [];
    live.subscribe(
      id,
      (e) => seen.push(e.title),
      () => undefined,
    );
    const sent = notice(id);
    for (let i = 0; i < 5; i++) await send(queue, sent);
    await until(async () => (await waiting(queue.name)) === 0 && seen.length);
    await sleep(200);
    const stored = await Notification.find({ userId: id });
    expect(stored.map((n) => n.createdAt.toISOString())).toEqual([SENT_AT]);
    expect(seen).toEqual(["Booking confirmed"]);
    const listed = await agent.get("/user/notifications");
    expect(listed.body.data.unreadCount).toBe(1);
  });

  it("finds what was sent while it was away", async () => {
    const queue = make();
    await (await consumer(queue)).stop();
    const { id } = signedIn();
    const sent = Array.from({ length: 50 }, () => notice(id));
    for (const n of sent) await send(queue, n);
    expect(await Notification.countDocuments({ userId: id })).toBe(0);
    await consumer(queue);
    await until(async () => (await Notification.countDocuments({ userId: id })) === 50);
  });

  it("tries one again, a while later, when it could not be stored", async () => {
    const queue = make({ attempts: 10 });
    const at: number[] = [];
    const { lines } = await consumer(queue, async () => {
      at.push(Date.now());
      if (at.length < 4) throw new Error("the database is away");
      return true;
    });
    await send(queue, notice());
    await until(() => at.length === 4);
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(95);
    await sleep(300);
    expect(at).toHaveLength(4);
    expect(await waiting(`${queue.name}.dead`)).toBe(0);
    expect(lines.filter((l) => l.level === "warn")).toHaveLength(1);
  });

  it("sets one aside that was tried too often, says so, and goes on with the others", async () => {
    const queue = make();
    const bad = notice();
    const tried: string[] = [];
    const { lines } = await consumer(queue, async ({ key }) => {
      tried.push(key);
      if (key === bad.key) throw new Error("never");
      return true;
    });
    await send(queue, bad);
    const good = notice();
    await send(queue, good);
    await until(async () => (await waiting(`${queue.name}.dead`)) === 1);
    expect(tried.filter((k) => k === bad.key)).toHaveLength(3);
    expect(tried).toContain(good.key);
    const dead = await broker.basicGet({ queue: `${queue.name}.dead`, noAck: true });
    expect(dead?.body).toEqual(bad);
    expect(dead?.headers).toEqual({ "evspot-reason": "Error", "evspot-attempts": 3 });
    expect(lines.filter((l) => l.level === "error")).toEqual([
      { level: "error", message: expect.stringContaining("dead-letter queue") as string, data: { key: bad.key, from: "evspot-booking", attempts: 3, reason: "Error" } },
    ]);
  });

  it("sets aside at once what is no notice", async () => {
    const queue = make();
    const stored: string[] = [];
    await consumer(queue, async ({ key }) => (stored.push(key), true));
    for (const body of ["not json", { key: "k" }, { ...notice(), userId: "nope" }, { ...notice(), title: "" }]) await send(queue, body);
    await until(async () => (await waiting(`${queue.name}.dead`)) === 4);
    expect(stored).toEqual([]);
  });

  it("comes back by itself after the connection is cut, and loses nothing", async () => {
    const { hostname, port, username, password } = new URL(RABBITMQ);
    const sockets = new Set<Socket>();
    let connections = 0;
    const between = createServer((near) => {
      connections++;
      const far = connect(Number(port), hostname);
      for (const s of [near, far]) sockets.add(s.on("error", () => undefined).on("close", () => (near.destroy(), far.destroy())));
      near.pipe(far).pipe(near);
    });
    await new Promise<void>((resolve) => between.listen(0, "127.0.0.1", resolve));
    closers.push(() => between.close());

    const queue = make();
    const { id } = signedIn();
    const service = new Service(new NotificationRepository());
    const slowly: NotificationService["store"] = async (data) => {
      await sleep(20);
      return await service.store(data);
    };
    const { lines } = await consumer(queue, slowly, `amqp://${username}:${password}@127.0.0.1:${(between.address() as AddressInfo).port}`);
    for (let i = 0; i < 60; i++) {
      await send(queue, notice(id));
      // While some are being stored and others are on their way.
      if (i === 30) for (const s of sockets) s.destroy();
    }
    await until(async () => (await Notification.countDocuments({ userId: id })) === 60);
    await until(async () => (await waiting(queue.name)) === 0);
    expect(connections).toBeGreaterThan(1);
    expect(await waiting(`${queue.name}.dead`)).toBe(0);
    expect(lines.map((l) => l.level)).toEqual(["info", "warn", "info"]);
    expect(JSON.stringify(lines)).not.toContain(password);
  });
});
