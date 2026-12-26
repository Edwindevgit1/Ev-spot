/* Integration tests for conversations and messages between a driver and a station owner. */
import { getModelToken } from "@nestjs/mongoose";
import mongoose, { type Model } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { MessageSchemaClass } from "../src/chat/infrastructure/persistence/document/entities/message.schema";
import { setupIntegration } from "./utils/integration";

const { app, nest, signedIn, session, bookings, notices } = await setupIntegration("evspot_chat_test");
const Message = nest.get<Model<MessageSchemaClass>>(getModelToken(MessageSchemaClass.name));

let n = 0;
const nextId = () => `client-msg-${++n}`;

type Person = ReturnType<typeof signedIn>;
const open = (who: Person, id: string, kind = "booking") => who.agent.post("/chat/conversations").send({ kind, sessionId: id });
const send = (who: Person, conversation: string, text: string, clientMessageId = nextId()) => who.agent.post(`/chat/conversations/${conversation}/messages`).send({ text, clientMessageId });
const list = async (who: Person) => (await who.agent.get("/chat/conversations").expect(200)).body.data;
const page = async (who: Person, conversation: string, query = "") => (await who.agent.get(`/chat/conversations/${conversation}${query}`).expect(200)).body.data;

async function talking() {
  const s = session();
  const conversation = (await open(s.driver, s.found.id).expect(200)).body.data.conversation.id as string;
  return { ...s, conversation };
}

describe("opening a conversation", () => {
  it("gives the driver and the owner the same one, each named after the other side", async () => {
    const { driver, owner, found } = session();
    const [a, b] = await Promise.all([open(driver, found.id).expect(200), open(owner, found.id).expect(200)]);
    expect(a.body.data.conversation).toMatchObject({ role: "driver", title: "Kochi Central", kind: "booking", sessionId: found.id, unread: 0 });
    expect(b.body.data.conversation).toMatchObject({ role: "owner", title: "Asha Nair", id: a.body.data.conversation.id });
  });

  it("answers anyone else, and a session that does not exist, the same way", async () => {
    const { found } = session();
    const stranger = signedIn();
    const theirs = await open(stranger, found.id).expect(404);
    const none = await open(stranger, new mongoose.Types.ObjectId().toString()).expect(404);
    expect(theirs.body).toEqual(none.body);
    // A walk-in with the same id is a different thing.
    await open(stranger, found.id, "walk_in").expect(404);
  });

  it("is not listed until something is said", async () => {
    const { driver, owner } = await talking();
    expect((await list(driver)).conversations).toEqual([]);
    expect((await list(owner)).conversations).toEqual([]);
  });

  it("needs the booking service", async () => {
    const { driver, found } = session();
    bookings.down = true;
    try {
      expect((await open(driver, found.id).expect(503)).body.code).toBe("UPSTREAM_UNAVAILABLE");
    } finally {
      bookings.down = false;
    }
  });
});

describe("sending and reading messages", () => {
  it("delivers a message, counts it as unread for the other person only, and keeps the order", async () => {
    const { driver, owner, conversation } = await talking();
    const first = await send(driver, conversation, "  I am running 10 minutes late  ").expect(201);
    expect(first.body.data.message).toMatchObject({ text: "I am running 10 minutes late", senderId: driver.id, conversationId: conversation });
    await send(driver, conversation, "Sorry").expect(201);

    expect(await list(owner)).toMatchObject({ unread: 2, conversations: [{ id: conversation, unread: 2, title: "Asha Nair", lastMessage: { text: "Sorry", mine: false } }] });
    expect(await list(driver)).toMatchObject({ unread: 0, conversations: [{ unread: 0, lastMessage: { text: "Sorry", mine: true } }] });
    expect((await owner.agent.get("/chat/unread").expect(200)).body.data).toEqual({ unread: 2 });

    const read = await page(owner, conversation);
    expect(read.messages.map((m: { text: string }) => m.text)).toEqual(["I am running 10 minutes late", "Sorry"]);
    expect(read).toMatchObject({ open: true, hasMore: false });
  });

  it("marks what was received as read, not what was sent", async () => {
    const { driver, owner, conversation } = await talking();
    await send(driver, conversation, "Hello").expect(201);
    await send(owner, conversation, "Hi").expect(201);
    await owner.agent.patch(`/chat/conversations/${conversation}/read`).expect(200);
    expect((await owner.agent.get("/chat/unread")).body.data.unread).toBe(0);
    expect((await driver.agent.get("/chat/unread")).body.data.unread).toBe(1);
  });

  it("stores a message sent twice only once, also when both arrive together", async () => {
    const { driver, owner, conversation } = await talking();
    const id = nextId();
    const [a, b] = await Promise.all([send(driver, conversation, "Once", id), send(driver, conversation, "Once", id)]);
    const again = await send(driver, conversation, "Once", id).expect(201);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(new Set([a, b, again].map((r) => r.body.data.message.id)).size).toBe(1);
    expect((await page(owner, conversation)).messages).toHaveLength(1);
    expect(notices.filter((x) => x.userId === owner.id).map((x) => x.key)).toSatisfy((keys: string[]) => new Set(keys).size === 1);
  });

  it("sends one notice for a run of unread messages, another once they were read, and never what was said", async () => {
    const { driver, owner, conversation } = await talking();
    const toOwner = () => notices.filter((x) => x.userId === owner.id);
    await send(driver, conversation, "secret one").expect(201);
    await send(driver, conversation, "secret two").expect(201);
    expect(toOwner()).toEqual([
      { key: expect.stringMatching(/^chat:[a-f0-9]{24}$/), userId: owner.id, title: "New message", body: "Asha Nair sent you a message. Open Messages to read it.", createdAt: expect.any(String) },
    ]);
    await owner.agent.patch(`/chat/conversations/${conversation}/read`).expect(200);
    await send(driver, conversation, "secret three").expect(201);
    expect(toOwner()).toHaveLength(2);
    await send(owner, conversation, "reply").expect(201);
    expect(notices.find((x) => x.userId === driver.id)?.body).toBe("Kochi Central sent you a message. Open Messages to read it.");
    expect(JSON.stringify(notices)).not.toContain("secret");
  });

  it("pages back through a long conversation", async () => {
    const { driver, owner, conversation } = await talking();
    for (let i = 1; i <= 35; i++) await send(driver, conversation, `m${i}`).expect(201);
    const newest = await page(owner, conversation);
    expect(newest.hasMore).toBe(true);
    expect([newest.messages[0].text, newest.messages.at(-1).text]).toEqual(["m6", "m35"]);
    const older = await page(owner, conversation, `?before=${newest.messages[0].id}`);
    expect(older.hasMore).toBe(false);
    expect(older.messages.map((m: { text: string }) => m.text)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  });

  it("stops new messages once the session is over, and keeps the old ones readable", async () => {
    const { driver, owner, found, conversation } = await talking();
    const id = nextId();
    await send(driver, conversation, "Before the end", id).expect(201);
    bookings.sessions.set(found.id, { ...found, open: false });
    expect((await send(owner, conversation, "Too late").expect(409)).body.code).toBe("CHAT_CLOSED");
    // A repeat of what was already sent is answered as before.
    await send(driver, conversation, "Before the end", id).expect(201);
    expect(await page(owner, conversation)).toMatchObject({ open: false, messages: [{ text: "Before the end" }] });
  });

  it("still shows the messages while the booking service is down, and sends nothing", async () => {
    const { driver, conversation } = await talking();
    await send(driver, conversation, "Kept").expect(201);
    bookings.down = true;
    try {
      expect(await page(driver, conversation)).toMatchObject({ open: null, messages: [{ text: "Kept" }] });
      await send(driver, conversation, "Lost?").expect(503);
    } finally {
      bookings.down = false;
    }
    expect(await Message.countDocuments({ conversationId: conversation })).toBe(1);
  });

  it("lets nobody else read, write or mark a conversation", async () => {
    const { driver, conversation } = await talking();
    await send(driver, conversation, "Private").expect(201);
    for (const other of [signedIn(), signedIn({ role: "admin" })]) {
      await other.agent.get(`/chat/conversations/${conversation}`).expect(404);
      await send(other, conversation, "Intruding").expect(404);
      await other.agent.patch(`/chat/conversations/${conversation}/read`).expect(404);
      expect((await list(other)).conversations).toEqual([]);
    }
    await driver.agent.get("/chat/conversations/not-an-id").expect(404);
  });

  it("refuses empty or over-long text, a bad message id, the signed-out and the blocked", async () => {
    const { driver, conversation } = await talking();
    expect((await send(driver, conversation, "   ").expect(400)).body.errors.text).toBe("Write a message first.");
    await send(driver, conversation, "x".repeat(1001)).expect(400);
    await send(driver, conversation, "x".repeat(1000)).expect(201);
    await send(driver, conversation, "ok", "short").expect(400);
    await request(app).get("/chat/conversations").expect(401);
    await request(app).get("/chat/unread").expect(401);
    await request(app).get("/chat/stream").expect(401);
    const blocked = signedIn({ blocked: true });
    expect((await blocked.agent.get("/chat/conversations").expect(403)).body.code).toBe("ACCOUNT_BLOCKED");
  });

  it("has the health checks, and answers other addresses with 404 JSON", async () => {
    expect((await request(app).get("/health").expect(200)).body.data.service).toBe("ev-spot-chat-service");
    await request(app).get("/ready").expect(200);
    expect((await request(app).get("/chat/nothing").expect(404)).body.success).toBe(false);
  });
});
