/*
 * What a service does with its notices when there is a RabbitMQ, and when it goes away, goes silent or has no queue for them.
 * Needs a throwaway one, in RABBITMQ_TEST_URL (see docs/TESTING.md). Without it only the tests that need none run. In CI there
 * always is one. The publisher is the same file in every service that sends notices, so it is tested here for all.
 */
import { randomUUID } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { ConfigService } from "@nestjs/config";
import { Connection } from "rabbitmq-client";
import { afterEach, describe, expect, it } from "vitest";
import { HttpNotificationClient } from "../src/clients/notification/http-notification.client";
import type { NoticePublisher } from "../src/notices/notice.publisher";
import { RabbitMqNoticePublisher } from "../src/notices/rabbitmq-notice.publisher";

const RABBITMQ = process.env.RABBITMQ_TEST_URL ?? "";
if (process.env.CI && !RABBITMQ && process.env.GITHUB_JOB === "integration") throw new Error("RABBITMQ_TEST_URL is not set");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** Tries until it is so. */
async function until(ready: () => unknown, withinMs = 15_000): Promise<void> {
  const end = Date.now() + withinMs;
  while (!(await ready())) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await sleep(25);
  }
}

const notice = () => ({ key: randomUUID(), userId: "0123456789abcdef01234567", title: "Booking confirmed", body: "See you at 3:00 pm.", createdAt: new Date("2026-12-18T05:00:00.000Z") });

function publisher(url: string, exchange = `test.${randomUUID()}`) {
  const lines: Array<{ level: string; message: string; data?: unknown }> = [];
  const log = {
    log: (message: string, data?: unknown) => void lines.push({ level: "info", message, data }),
    warn: (message: string, data?: unknown) => void lines.push({ level: "warn", message, data }),
  };
  const made = new RabbitMqNoticePublisher(url, "booking", exchange, log);
  closers.push(() => made.onApplicationShutdown());
  return { made, lines, exchange };
}

const clientOf = (notificationServiceUrl: string, through: NoticePublisher) =>
  new HttpNotificationClient(new ConfigService({ clients: { notificationServiceUrl, internalServiceKey: "k".repeat(32) } }), through);

/** The notification service's address, and the notices that reached it over HTTP. */
async function notificationService() {
  const keys: string[] = [];
  const server = createHttpServer((req, res) => {
    let text = "";
    req.on("data", (d: Buffer) => (text += d.toString()));
    req.on("end", () => {
      keys.push((JSON.parse(text) as { key: string }).key);
      res.writeHead(201).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => server.close());
  return { keys, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("without a RabbitMQ that answers", () => {
  it("says so at once, says it in the log once and without the password, and the notice goes over HTTP", async () => {
    const { made, lines } = publisher("amqp://someone:secretpassword@127.0.0.1:1");
    await until(() => lines.length > 0);
    const http = await notificationService();
    const client = clientOf(http.url, made);
    const started = Date.now();
    const sent = [notice(), notice(), notice()];
    for (const n of sent) expect(await client.deliver(n)).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(http.keys).toEqual(sent.map((n) => n.key));
    expect(lines.map((l) => l.level)).toEqual(["warn"]);
    expect(JSON.stringify(lines)).not.toMatch(/secretpassword|someone/);
  });
});

describe.skipIf(!RABBITMQ)("with a RabbitMQ", () => {
  /** Asks it directly. */
  async function broker() {
    const connection = new Connection(RABBITMQ);
    connection.on("error", () => undefined);
    await connection.onConnect(5_000);
    closers.push(() => connection.close());
    return connection;
  }

  /** A queue that wants what comes into this exchange. */
  async function queueFor(exchange: string) {
    const connection = await broker();
    const queue = `test.${randomUUID()}`;
    await connection.exchangeDeclare({ exchange, type: "topic", durable: true });
    await connection.queueDeclare({ queue, durable: true, arguments: { "x-queue-type": "quorum" } });
    await connection.queueBind({ queue, exchange, routingKey: "notice.*" });
    closers.push(async () => {
      await connection.queueDelete(queue);
      await connection.exchangeDelete({ exchange });
    });
    return { queue, next: () => connection.basicGet({ queue, noAck: true }) };
  }

  /** Something in between that can go silent, go away and come back. */
  async function between() {
    const { hostname, port, username, password } = new URL(RABBITMQ);
    const sockets = new Set<Socket>();
    let silent = false;
    const make = () =>
      createServer((near) => {
        const far = connect(Number(port), hostname);
        for (const [from, to] of [
          [near, far],
          [far, near],
        ] as const) {
          sockets.add(from);
          from.on("data", (d) => silent || to.write(d));
          from.on("error", () => undefined);
          from.on("close", () => (sockets.delete(from), to.destroy()));
        }
      });
    let server = make();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const at = (server.address() as AddressInfo).port;
    const down = () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const s of sockets) s.destroy();
      return closed;
    };
    closers.push(() => server.listening && down());
    return {
      url: `amqp://${username}:${password}@127.0.0.1:${at}`,
      silence: (on: boolean) => (silent = on),
      down,
      up: async () => {
        server = make();
        await new Promise<void>((resolve) => server.listen(at, "127.0.0.1", resolve));
      },
    };
  }

  it("keeps the notice, whole and on disk, and nothing goes over HTTP", async () => {
    const { made, lines, exchange } = publisher(RABBITMQ);
    const { next } = await queueFor(exchange);
    const http = await notificationService();
    const client = clientOf(http.url, made);
    const sent = notice();
    await until(() => made.publish(notice()));
    await next();
    expect(await client.deliver(sent)).toBe(true);
    const kept = await next();
    expect(kept?.body).toEqual({ ...sent, createdAt: "2026-12-18T05:00:00.000Z" });
    expect([kept?.routingKey, kept?.durable, kept?.messageId, kept?.appId]).toEqual(["notice.booking", true, sent.key, "evspot-booking"]);
    expect(http.keys).toEqual([]);
    expect(lines.at(-1)).toMatchObject({ level: "info", message: "Notices go through RabbitMQ" });
  });

  it("keeps each of many sent at once", async () => {
    const { made, exchange } = publisher(RABBITMQ);
    const { next } = await queueFor(exchange);
    await until(() => made.publish(notice()));
    await next();
    const sent = Array.from({ length: 200 }, notice);
    expect(await Promise.all(sent.map((n) => made.publish(n)))).toEqual(sent.map(() => true));
    const kept = new Set<unknown>();
    for (let m = await next(); m; m = await next()) kept.add(m.messageId);
    expect(kept).toEqual(new Set(sent.map((n) => n.key)));
  });

  it("does not take a notice that no queue wants for delivered", async () => {
    const { made, lines, exchange } = publisher(RABBITMQ);
    const connection = await broker();
    closers.push(() => connection.exchangeDelete({ exchange }));
    await until(async () => {
      expect(await made.publish(notice())).toBe(false);
      return lines.length;
    });
    expect(lines).toEqual([{ level: "warn", message: expect.stringContaining("RabbitMQ does not take notices") as string, data: { reason: "NO_QUEUE" } }]);
  });

  it("goes over HTTP while it is silent or away, and through RabbitMQ again when it is back", async () => {
    const link = await between();
    const { made, lines, exchange } = publisher(link.url);
    await queueFor(exchange);
    const http = await notificationService();
    const client = clientOf(http.url, made);
    await until(() => made.publish(notice()));

    link.silence(true);
    const first = notice();
    let started = Date.now();
    expect(await client.deliver(first)).toBe(true);
    expect(Date.now() - started).toBeLessThan(3_500);
    // The next one does not wait for it again.
    const second = notice();
    started = Date.now();
    expect(await client.deliver(second)).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);

    await link.down();
    const third = notice();
    expect(await client.deliver(third)).toBe(true);
    expect(http.keys).toEqual([first.key, second.key, third.key]);

    link.silence(false);
    await link.up();
    await until(() => made.publish(notice()), 25_000);
    expect(lines.map((l) => l.level)).toEqual(["info", "warn", "info"]);
  }, 45_000);
});
