/*
 * Integration tests for the live stream (Server-Sent Events): a person's open stream hears about each notice stored for
 * them, at once, and nobody else's.
 */
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, env, users, internal } = await setupIntegration("evspot_notification_stream_test");
const { getDependencies } = await import("@/config/dependencies");
const { MAX_STREAMS_PER_USER } = await import("@/services/live/liveHub");

const base = () => `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
let n = 0;

function account(blocked = false) {
  const id = new mongoose.Types.ObjectId().toString();
  users.accounts.set(id, { blocked });
  return { id, cookie: `ev_${id}_access=${jwt.sign({ role: "owner" }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: id, expiresIn: "15m" })}` };
}

/** Opens a stream the way the browser's EventSource does, and collects what arrives. */
async function open(who: { id: string; cookie: string }, session: string | null = who.id) {
  const controller = new AbortController();
  const res = await fetch(`${base()}/user/notifications/stream${session ? `?session=${session}` : ""}`, { headers: { cookie: who.cookie, accept: "text/event-stream" }, signal: controller.signal });
  const events: { event: string; data: unknown }[] = [];
  let text = "";
  const done = (async () => {
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader();
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        text += new TextDecoder().decode(chunk.value);
        for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
          const block = text.slice(0, end);
          text = text.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event) events.push({ event, data: data ? JSON.parse(data) : undefined });
        }
      }
    } catch {
      /* closed */
    }
  })();
  const waitFor = async (count: number) => {
    for (let i = 0; i < 100 && events.length < count; i++) await new Promise((r) => setTimeout(r, 20));
    return events;
  };
  return { res, events, waitFor, done, close: () => controller.abort() };
}

const notify = (userId: string, title: string, key = `s${++n}`) => internal("/internal/notifications", { key, userId, title, body: "b" });

describe("the live stream", () => {
  it("is an event stream that says it is ready, then sends an event for each new notice, at once", async () => {
    const owner = account();
    const stream = await open(owner);
    expect(stream.res.status).toBe(200);
    expect(stream.res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect((await stream.waitFor(1))[0]?.event).toBe("ready");

    await notify(owner.id, "New walk-in");
    const events = await stream.waitFor(2);
    expect(events[1]).toMatchObject({ event: "notification", data: { type: "notification", title: "New walk-in" } });
    stream.close();
  });

  it("does not announce a repeat of a notice it already has", async () => {
    const owner = account();
    const stream = await open(owner);
    await stream.waitFor(1);
    await notify(owner.id, "Once", "same-key");
    await notify(owner.id, "Once", "same-key");
    await stream.waitFor(3);
    expect(stream.events.filter((e) => e.event === "notification")).toHaveLength(1);
    stream.close();
  });

  it("tells only that person, on every stream they have open", async () => {
    const owner = account();
    const other = account();
    const [a, b, c] = await Promise.all([open(owner), open(owner), open(other)]);
    await Promise.all([a.waitFor(1), b.waitFor(1), c.waitFor(1)]);
    await notify(owner.id, "Booking request");
    expect((await a.waitFor(2)).at(-1)?.event).toBe("notification");
    expect((await b.waitFor(2)).at(-1)?.event).toBe("notification");
    await c.waitFor(2);
    expect(c.events.map((e) => e.event)).toEqual(["ready"]);
    for (const s of [a, b, c]) s.close();
  });

  it("forgets a stream once the browser goes away", async () => {
    const owner = account();
    const stream = await open(owner);
    await stream.waitFor(1);
    expect(getDependencies().liveHub.count(owner.id)).toBe(1);
    stream.close();
    for (let i = 0; i < 50 && getDependencies().liveHub.count(owner.id) > 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(getDependencies().liveHub.count(owner.id)).toBe(0);
  });

  it(`keeps at most ${MAX_STREAMS_PER_USER} streams per person, closing the oldest`, async () => {
    const owner = account();
    const streams = [];
    for (let i = 0; i <= MAX_STREAMS_PER_USER; i++) {
      const s = await open(owner);
      await s.waitFor(1);
      streams.push(s);
    }
    await streams[0]!.done;
    expect(getDependencies().liveHub.count(owner.id)).toBe(MAX_STREAMS_PER_USER);
    for (const s of streams) s.close();
  });

  it("is refused without a session, to a blocked account, and to a session the cookie does not hold", async () => {
    expect((await fetch(`${base()}/user/notifications/stream`)).status).toBe(401);
    const blocked = account(true);
    const res = await fetch(`${base()}/user/notifications/stream?session=${blocked.id}`, { headers: { cookie: blocked.cookie } });
    expect(res.status).toBe(403);
    const owner = account();
    expect((await fetch(`${base()}/user/notifications/stream?session=${account().id}`, { headers: { cookie: owner.cookie } })).status).toBe(401);
  });
});
