/* Integration tests for the live stream (Server-Sent Events): both people of a conversation hear of a new message at once. */
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./utils/integration";

const { app, session, signedIn } = await setupIntegration("evspot_chat_stream_test");

const base = () => `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

/** Opens a stream the way the browser's EventSource does, and collects what arrives. */
async function open(who: { id: string; cookie: string }, session: string | null = who.id) {
  const controller = new AbortController();
  const res = await fetch(`${base()}/chat/stream${session ? `?session=${session}` : ""}`, { headers: { cookie: who.cookie, accept: "text/event-stream" }, signal: controller.signal });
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

describe("the live stream", () => {
  it("sends a new message to both people and to nobody else, and tells the reader when it is read", async () => {
    const { driver, owner, found } = session();
    const stranger = signedIn();
    const [d, o, x] = await Promise.all([open(driver), open(owner), open(stranger)]);
    await Promise.all([d.waitFor(1), o.waitFor(1), x.waitFor(1)]);
    expect(o.res.headers.get("content-type")).toContain("text/event-stream");
    expect(o.events).toEqual([{ event: "ready", data: {} }]);

    const conversation = (await driver.agent.post("/chat/conversations").send({ kind: "booking", sessionId: found.id }).expect(200)).body.data.conversation.id;
    await driver.agent.post(`/chat/conversations/${conversation}/messages`).send({ text: "On my way", clientMessageId: "stream-msg-1" }).expect(201);
    for (const stream of [d, o]) {
      const events = await stream.waitFor(2);
      expect(events[1]).toMatchObject({ event: "message", data: { conversationId: conversation, message: { text: "On my way", senderId: driver.id } } });
    }

    await owner.agent.patch(`/chat/conversations/${conversation}/read`).expect(200);
    expect((await o.waitFor(3))[2]).toEqual({ event: "read", data: { type: "read", conversationId: conversation } });
    expect(x.events).toHaveLength(1);
    expect(d.events).toHaveLength(2);
    for (const stream of [d, o, x]) stream.close();
    await Promise.all([d.done, o.done, x.done]);
  });
});
