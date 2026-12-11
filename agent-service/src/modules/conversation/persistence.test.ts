/*
 * Conversation persistence against a throwaway MongoDB (evspot_agent_test): driver isolation on every method, expired
 * documents treated as gone before TTL removes them, indexes, the turn lock and duplicate sends under concurrency, and
 * retention covering messages and tool records too.
 */
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentDatabase } from "../../shared/config/db.js";
import { Conversation } from "./models/conversation.model.js";
import { ensureAgentIndexes } from "./models/index.js";
import { Message } from "./models/message.model.js";
import { DAY_MS, expiryFrom, MAX_MESSAGES_PER_CONVERSATION } from "./models/retention.js";
import { ToolExecution } from "./models/toolExecution.model.js";
import { ConversationRepository } from "./repositories/conversation.repository.js";
import { MessageRepository } from "./repositories/message.repository.js";
import { ToolExecutionRepository } from "./repositories/toolExecution.repository.js";

// Its own database: test files run in parallel, and another file drops evspot_agent_test.
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_persistence_test$1"));
const idOf = (doc: { _id: unknown }) => String(doc._id);
const conversations = new ConversationRepository();
const messages = new MessageRepository();
const tools = new ToolExecutionRepository();

const A = new Types.ObjectId().toString();
const B = new Types.ObjectId().toString();
const later = (days = 30) => expiryFrom(new Date(), days);
const userMsg = (clientMessageId: string, text = "nearest charger?") => ({ clientMessageId, text, inputMode: "text" as const, requestId: "req-1", expiresAt: later() });
const record = { iteration: 1, tool: "get_selected_vehicle", args: {}, argsRaw: {}, normalizations: [], ok: true, durationMs: 12, resultDigest: "Nexon, CCS2" };

beforeAll(async () => {
  await database.connect();
  await mongoose.connection.dropDatabase();
  await ensureAgentIndexes();
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await database.disconnect();
});
beforeEach(async () => {
  await Promise.all([Conversation.deleteMany({}), Message.deleteMany({}), ToolExecution.deleteMany({})]);
});

describe("indexes", () => {
  it("has TTL indexes on all three collections, and the unique indexes that stop duplicate sends and duplicate answers", async () => {
    for (const model of [Conversation, Message, ToolExecution]) {
      const ttl = (await model.collection.indexes()).find((i) => i.key.expiresAt === 1);
      expect(ttl?.expireAfterSeconds).toBe(0);
    }
    const msgIdx = await Message.collection.indexes();
    expect(msgIdx.find((i) => i.key.clientMessageId === 1)).toMatchObject({ unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } });
    expect(msgIdx.find((i) => i.key.replyToMessageId === 1)).toMatchObject({ unique: true, partialFilterExpression: { replyToMessageId: { $type: "objectId" } } });
    expect((await Conversation.collection.indexes()).some((i) => i.key.driverId === 1 && i.key.lastMessageAt === -1)).toBe(true);
  });
});

describe("driver isolation: another driver's conversation looks absent to every method", () => {
  it("find, list, count, lock, complete, select station, messages, tool records and delete", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    const { message } = await messages.upsertUserMessage(A, id, userMsg("m-1"));
    await tools.insertMany(A, id, message._id as Types.ObjectId, [record], later());

    expect(await conversations.findOwned(B, id)).toBeNull();
    expect(await conversations.listOwned(B, 10)).toEqual([]);
    expect(await conversations.countActive(B)).toBe(0);
    expect(await conversations.acquireTurnLock(B, id, "b-req", new Date(Date.now() + 60_000))).toBeNull();
    expect(await conversations.setSelectedStation(B, id, { stationId: new Types.ObjectId().toString(), name: "x" })).toBeNull();
    expect(await messages.findByClientMessageId(B, id, "m-1")).toBeNull();
    expect(await messages.listPage(B, id, 50)).toEqual([]);
    expect(await messages.recentExchanges(B, id, 10)).toEqual([]);
    expect(await tools.listForConversation(B, id)).toEqual([]);
    expect(await conversations.deleteOwned(B, id)).toBe(false);
    await messages.deleteForConversation(B, id);
    await tools.deleteForConversation(B, id);
    await messages.extendRetention(B, id, new Date(0));

    // A's data is untouched by all of that.
    expect(await conversations.findOwned(A, id)).not.toBeNull();
    expect(await messages.listPage(A, id, 50)).toHaveLength(1);
    expect(await tools.listForConversation(A, id)).toHaveLength(1);
    expect((await Message.findById(message._id))!.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses ids that are not ObjectIds instead of querying with them", async () => {
    for (const bad of ["", "abc", "{ $ne: null }", "123456789012"]) {
      expect(await conversations.findOwned(A, bad)).toBeNull();
      expect(await conversations.acquireTurnLock(A, bad, "r", new Date())).toBeNull();
    }
  });
});

describe("expired documents count as gone before MongoDB's TTL monitor removes them", () => {
  it("an expired conversation, and its messages and tool records, are invisible though still stored", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    const { message } = await messages.upsertUserMessage(A, id, userMsg("m-1"));
    await tools.insertMany(A, id, message._id as Types.ObjectId, [record], later());
    const past = new Date(Date.now() - 1000);
    await Conversation.updateOne({ _id: c._id }, { $set: { expiresAt: past } });
    await messages.extendRetention(A, id, past);
    await tools.extendRetention(A, id, past);

    expect(await Conversation.countDocuments({ _id: c._id })).toBe(1); // still in the collection
    expect(await conversations.findOwned(A, id)).toBeNull();
    expect(await conversations.listOwned(A, 10)).toEqual([]);
    expect(await conversations.countActive(A)).toBe(0);
    expect(await conversations.acquireTurnLock(A, id, "r", new Date(Date.now() + 60_000))).toBeNull();
    expect(await messages.listPage(A, id, 50)).toEqual([]);
    expect(await messages.findByClientMessageId(A, id, "m-1")).toBeNull();
    expect(await tools.listForConversation(A, id)).toEqual([]);
  });

  it("retention moves all three together on each turn", async () => {
    const c = await conversations.create(A, new Date(), later(1));
    const id = idOf(c);
    const { message } = await messages.upsertUserMessage(A, id, { ...userMsg("m-1"), expiresAt: later(1) });
    await tools.insertMany(A, id, message._id as Types.ObjectId, [record], later(1));
    const lock = await conversations.acquireTurnLock(A, id, "req-x", new Date(Date.now() + 60_000));
    expect(lock).not.toBeNull();
    const newExpiry = later(30);
    await conversations.completeTurn(A, id, "req-x", { state: { lastResults: [] }, addedMessages: 2, lastMessageAt: new Date(), expiresAt: newExpiry, closeAtMessages: MAX_MESSAGES_PER_CONVERSATION });
    await messages.extendRetention(A, id, newExpiry);
    await tools.extendRetention(A, id, newExpiry);
    const times = [(await Conversation.findById(c._id))!.expiresAt, (await Message.findById(message._id))!.expiresAt, (await ToolExecution.findOne({ conversationId: c._id }))!.expiresAt];
    for (const t of times) expect(t.getTime()).toBe(newExpiry.getTime());
    expect(newExpiry.getTime() - Date.now()).toBeGreaterThan(29 * DAY_MS);
  });
});

describe("turn lock", () => {
  it("of ten requests at once, exactly one gets the lock", async () => {
    const c = await conversations.create(A, new Date(), later());
    const until = new Date(Date.now() + 60_000);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => conversations.acquireTurnLock(A, idOf(c), `req-${i}`, until)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("a lock left behind by a crashed request expires, and only its holder can release it", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    expect(await conversations.acquireTurnLock(A, id, "dead", new Date(Date.now() - 1))).not.toBeNull(); // already expired
    expect(await conversations.acquireTurnLock(A, id, "next", new Date(Date.now() + 60_000))).not.toBeNull();
    await conversations.releaseTurnLock(A, id, "dead"); // not the holder: no effect
    expect(await conversations.acquireTurnLock(A, id, "third", new Date(Date.now() + 60_000))).toBeNull();
    await conversations.releaseTurnLock(A, id, "next");
    expect(await conversations.acquireTurnLock(A, id, "third", new Date(Date.now() + 60_000))).not.toBeNull();
  });

  it("a turn that lost its lock cannot record its result over a newer turn", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    await conversations.acquireTurnLock(A, id, "slow", new Date(Date.now() - 1));
    await conversations.acquireTurnLock(A, id, "fresh", new Date(Date.now() + 60_000));
    const late = await conversations.completeTurn(A, id, "slow", { state: { lastResults: [] }, addedMessages: 2, lastMessageAt: new Date(), expiresAt: later(), closeAtMessages: 200 });
    expect(late).toBeNull();
    expect((await Conversation.findById(c._id))!.turnLock?.requestId).toBe("fresh");
  });

  it("the map selection cannot change while a turn holds the lock", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    await conversations.acquireTurnLock(A, id, "turn", new Date(Date.now() + 60_000));
    expect(await conversations.setSelectedStation(A, id, { stationId: new Types.ObjectId().toString(), name: "Hub" })).toBeNull();
    await conversations.releaseTurnLock(A, id, "turn");
    expect((await conversations.setSelectedStation(A, id, { stationId: new Types.ObjectId().toString(), name: "Hub" }))!.state.selectedStation?.name).toBe("Hub");
  });

  it("closes the conversation to new turns at the message limit", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    await Conversation.updateOne({ _id: c._id }, { $set: { messageCount: MAX_MESSAGES_PER_CONVERSATION - 2 } });
    await conversations.acquireTurnLock(A, id, "r", new Date(Date.now() + 60_000));
    const done = await conversations.completeTurn(A, id, "r", {
      state: { lastResults: [] },
      addedMessages: 2,
      lastMessageAt: new Date(),
      expiresAt: later(),
      closeAtMessages: MAX_MESSAGES_PER_CONVERSATION,
    });
    expect(done!.status).toBe("closed");
    expect(await conversations.acquireTurnLock(A, id, "next", new Date(Date.now() + 60_000))).toBeNull();
  });
});

describe("duplicate sends", () => {
  it("ten copies of one send arriving at once make one message", async () => {
    const c = await conversations.create(A, new Date(), later());
    const results = await Promise.all(Array.from({ length: 10 }, () => messages.upsertUserMessage(A, idOf(c), userMsg("same-id"))));
    expect(new Set(results.map((r) => idOf(r.message))).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await Message.countDocuments({ conversationId: c._id })).toBe(1);
  });

  it("a user message can have only one answer", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    const { message } = await messages.upsertUserMessage(A, id, userMsg("m-1"));
    const answer = { replyToMessageId: message._id as Types.ObjectId, text: "Here you go.", cards: [], meta: {}, requestId: "r", expiresAt: later() };
    const results = await Promise.allSettled([messages.insertAssistant(A, id, answer), messages.insertAssistant(A, id, answer)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await messages.findReplyTo(A, id, message._id as Types.ObjectId))!.text).toBe("Here you go.");
  });

  it("the same clientMessageId in another conversation is a different message", async () => {
    const c1 = await conversations.create(A, new Date(), later());
    const c2 = await conversations.create(A, new Date(), later());
    const r1 = await messages.upsertUserMessage(A, idOf(c1), userMsg("same-id"));
    const r2 = await messages.upsertUserMessage(A, idOf(c2), userMsg("same-id"));
    expect(idOf(r1.message)).not.toBe(idOf(r2.message));
  });
});

describe("history for the model", () => {
  it("returns answered exchanges only, oldest first, and caps tool raw arguments", async () => {
    const c = await conversations.create(A, new Date(), later());
    const id = idOf(c);
    const q1 = (await messages.upsertUserMessage(A, id, userMsg("1", "first"))).message;
    await messages.insertAssistant(A, id, { replyToMessageId: q1._id as Types.ObjectId, text: "answer one", cards: [], meta: {}, requestId: "r", expiresAt: later() });
    await messages.setUserStatus(A, id, q1._id as Types.ObjectId, "answered");
    const q2 = (await messages.upsertUserMessage(A, id, userMsg("2", "failed one"))).message;
    await messages.setUserStatus(A, id, q2._id as Types.ObjectId, "failed");
    expect((await messages.recentExchanges(A, id, 10)).map((m) => [m.role, m.text])).toEqual([
      ["user", "first"],
      ["assistant", "answer one"],
    ]);
    await tools.insertMany(A, id, q1._id as Types.ObjectId, [{ ...record, argsRaw: { junk: "x".repeat(5000) } }], later());
    const [stored] = await tools.listForConversation(A, id);
    expect(typeof stored!.argsRaw).toBe("string");
    expect(String(stored!.argsRaw).length).toBeLessThanOrEqual(2001);
  });
});
