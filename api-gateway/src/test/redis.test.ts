import { randomUUID } from "node:crypto";
import { connect, createServer, type Socket } from "node:net";
import { Writable } from "node:stream";
import { createClient } from "@redis/client";
import { afterEach, describe, expect, it } from "vitest";
import { type SharedCounts, redisCounts } from "../config/redis.ts";
import { createLimiter } from "../gateway.ts";
import { createLogger } from "../utils/logger.ts";
import { cleanUp, gateway, testEnv } from "./harness.ts";

/**
 * A throwaway Redis, such as `redis-server --port 6390 --save ""` and REDIS_TEST_URL=redis://127.0.0.1:6390. Without one, only
 * the tests that need none run. In CI there always is one.
 */
const REDIS = process.env.REDIS_TEST_URL ?? "";
if (process.env.CI && !REDIS && process.env.GITHUB_JOB === "integration") throw new Error("REDIS_TEST_URL is not set");

const silent = createLogger({ APP_ENV: "test", LOG_LEVEL: "silent" });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  await cleanUp();
});

/** A gateway that asks this Redis, behind one trusted proxy so that a test can choose the client address. */
async function limited(redis: string, perMinute: number) {
  const env = { REDIS_URL: redis, RATE_LIMIT_PER_MINUTE: String(perMinute), TRUST_PROXY_HOPS: "1" };
  const lines: Array<Record<string, unknown>> = [];
  const sink = new Writable({ write: (chunk: Buffer, _e, done) => (lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>), done()) });
  const { url } = await gateway(env, { limiter: createLimiter(testEnv(env), createLogger(testEnv(env), sink)) });
  const hit = async (address: string) => fetch(`${url}/api/auth/refresh`, { method: "POST", headers: { "x-forwarded-for": address } });
  return { hit, lines, status: async (address: string) => (await hit(address)).status };
}
/** An address that no other test and no earlier run used. */
const someone = () => `client-${randomUUID()}`;

/** Something between the gateway and Redis that can go silent, go away and come back. */
async function between(target: string) {
  const { hostname, port } = new URL(target);
  const sockets = new Set<Socket>();
  let frozen = false;
  const make = () =>
    createServer((near) => {
      const far = connect(Number(port), hostname);
      for (const [from, to] of [
        [near, far],
        [far, near],
      ] as const) {
        sockets.add(from);
        from.on("data", (d) => frozen || to.write(d));
        from.on("error", () => undefined);
        from.on("close", () => (sockets.delete(from), to.destroy()));
      }
    });
  let server = make();
  const listen = (at: number) => new Promise<void>((resolve) => server.listen(at, "127.0.0.1", resolve));
  await listen(0);
  const at = (server.address() as { port: number }).port;
  const down = async () => {
    for (const s of sockets) s.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  };
  closers.push(down);
  return { url: `redis://127.0.0.1:${at}`, freeze: (on: boolean) => (frozen = on), down, up: () => ((server = make()), listen(at)) };
}

describe("a Redis that is not there", () => {
  it("costs nothing: the gateway starts, answers and still limits, by its own count, and says so once", async () => {
    const { status, lines } = await limited("redis://someone:not-for-the-log@127.0.0.1:1", 2);
    const client = someone();
    expect([await status(client), await status(client), await status(client), await status(someone())]).toEqual([200, 200, 429, 200]);
    await expect.poll(() => lines.length).toBe(1);
    await sleep(500);
    expect(lines).toEqual([expect.objectContaining({ level: 40, reason: "ECONNREFUSED" })]);
    expect(JSON.stringify(lines)).not.toContain("not-for-the-log");
  });
});

describe.skipIf(!REDIS)("limits in Redis", () => {
  const counts = async (url = REDIS): Promise<SharedCounts> => {
    const made = redisCounts(url, silent);
    closers.push(() => made.close());
    await expect.poll(() => made.count(someone(), 1, 1000)).toBe(0);
    return made;
  };
  const shared = async (perMinute: number, url = REDIS) => {
    const made = await limited(url, perMinute);
    await expect.poll(async () => (await made.status(someone()), made.lines.some((l) => l.level === 30))).toBe(true);
    return made;
  };

  it("are one limit for all gateways, however many ask at once", async () => {
    const gateways = [await shared(20), await shared(20)];
    const client = someone();
    const answers = await Promise.all(Array.from({ length: 60 }, (_, i) => gateways[i % 2]!.hit(client)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(20);
    const refused = answers.find((a) => a.status === 429)!;
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(60);
    expect(refused.headers.get("ratelimit-policy")).toBe("20;w=60");
    expect(await gateways[0]!.status(someone())).toBe(200);
  });

  it("do not start afresh at the turn of the window, and let a client in again when they said", async () => {
    const c = await counts();
    const key = someone();
    const windowMs = 2_000;
    const send = async (n: number) => (await Promise.all(Array.from({ length: n }, () => c.count(key, 10, windowMs)))).filter((wait) => wait === 0).length;
    // Late in a window, then early in the next.
    await sleep((windowMs * 1.8 - (Date.now() % windowMs)) % windowMs);
    expect(await send(10)).toBe(10);
    await sleep(windowMs * 1.05 - (Date.now() % windowMs));
    expect(await send(10)).toBeLessThanOrEqual(3);
    const wait = (await c.count(key, 10, windowMs))!;
    expect(wait).toBeGreaterThan(0);
    await sleep(wait + 20);
    expect(await c.count(key, 10, windowMs)).toBe(0);
  });

  it("leave nothing behind", async () => {
    const c = await counts();
    const client = createClient({ url: REDIS });
    await client.connect();
    closers.push(() => client.close());
    const key = someone();
    await c.count(key, 5, 300);
    expect(await client.pTTL(key)).toBeGreaterThan(0);
    await expect.poll(() => client.exists(key), { timeout: 2_000 }).toBe(0);
  });

  it("go on in memory while Redis hangs or is gone, and are shared again when it is back", async () => {
    const redis = await between(REDIS);
    const { status, lines } = await shared(3, redis.url);

    redis.freeze(true);
    const client = someone();
    const started = Date.now();
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await status(client));
    expect(answers).toEqual([200, 200, 200, 429]);
    // Only the first of them waited for it.
    expect(Date.now() - started).toBeLessThan(700);

    await redis.down();
    const other = someone();
    expect([await status(other), await status(other), await status(other), await status(other)]).toEqual([200, 200, 200, 429]);

    redis.freeze(false);
    await redis.up();
    await expect.poll(async () => (await status(someone()), lines.map((l) => l.level)), { timeout: 15_000, interval: 200 }).toEqual([30, 40, 30]);
  }, 20_000);
});
