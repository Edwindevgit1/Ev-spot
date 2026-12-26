// The notice that a message owes its recipient, while RabbitMQ cannot be reached and the notification service refuses.
import { getModelToken } from "@nestjs/mongoose";
import { Test } from "@nestjs/testing";
import type { Model } from "mongoose";
import { beforeEach, describe, expect, it } from "vitest";
import { ChatNoticesService, NOTICE_EXPIRES_AFTER_MS, NOTICE_MAX_ATTEMPTS } from "../src/chat/chat-notices.service";
import { MessageSchemaClass } from "../src/chat/infrastructure/persistence/document/entities/message.schema";
import { setupIntegration } from "./utils/integration";

// Nothing listens there: what RabbitMQ would have taken goes over HTTP.
process.env.RABBITMQ_URL = "amqp://127.0.0.1:1";

const { nest, session, notices, notifications } = await setupIntegration("evspot_chat_notices_test");
const messages = nest.get<Model<MessageSchemaClass>>(getModelToken(MessageSchemaClass.name));
const service = nest.get(ChatNoticesService);

let next = 0;
async function talking() {
  const { driver, owner, found } = session();
  const opened = await driver.agent.post("/chat/conversations").send({ kind: "booking", sessionId: found.id }).expect(200);
  const conversation = opened.body.data.conversation.id as string;
  const send = async (from = driver, clientMessageId = `notice-test-${String(++next).padStart(4, "0")}`) =>
    (await from.agent.post(`/chat/conversations/${conversation}/messages`).send({ text: "On my way", clientMessageId }).expect(201)).body.data.message.id as string;
  return { driver, owner, conversation, send };
}
const stored = async (id: string) => (await messages.findById(id).lean())!;
const sentFor = (id: string) => notices.filter((n) => n.key === `chat:${id}`);
/** As if the wait were over. */
const makeDue = (id: string) => messages.updateOne({ _id: id }, { $set: { "notice.nextAttemptAt": new Date(0) } });

beforeEach(async () => {
  notifications.down = false;
  notices.length = 0;
  await messages.deleteMany({});
});

describe("when neither RabbitMQ nor the notification service takes a notice", () => {
  it("still answers the send as successful, and keeps the message with its notice", async () => {
    notifications.down = true;
    const { send } = await talking();
    const id = await send();

    const message = await stored(id);
    expect(message.notice?.attempts).toBe(1);
    expect(message.notice!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(message.notifiedAt).toBeUndefined();
  });

  it("waits longer after each failure, up to 15 minutes", async () => {
    notifications.down = true;
    const { send } = await talking();
    const id = await send();
    const waits: number[] = [];
    for (let attempt = 2; attempt <= 11; attempt++) {
      await makeDue(id);
      const before = Date.now();
      await service.deliverPending();
      waits.push(Math.round(((await stored(id)).notice!.nextAttemptAt.getTime() - before) / 1000));
    }
    expect(waits).toEqual([10, 20, 40, 80, 160, 320, 640, 900, 900, 900]);
  });

  it("leaves a notice alone until its wait is over", async () => {
    notifications.down = true;
    const { send } = await talking();
    await send();
    expect(await service.deliverPending()).toBe(0);
  });

  it("hands it over once the service is back, and only then marks it delivered", async () => {
    notifications.down = true;
    const { send } = await talking();
    const id = await send();

    notifications.down = false;
    await makeDue(id);
    expect(await service.deliverPending()).toBe(1);

    expect(sentFor(id)).toHaveLength(1);
    const message = await stored(id);
    expect(message.notice).toBeUndefined();
    expect(message.notifiedAt).toBeInstanceOf(Date);
    expect(sentFor(id)[0]).toMatchObject({ createdAt: message.createdAt.toISOString() });
    expect(await service.deliverPending()).toBe(0);
  });

  it("sends one notice for the whole unread run", async () => {
    notifications.down = true;
    const { send } = await talking();
    const first = await send();
    const second = await send();
    expect((await stored(second)).notice).toBeUndefined();

    notifications.down = false;
    await makeDue(first);
    await service.deliverPending();
    expect(notices.map((n) => n.key)).toEqual([`chat:${first}`]);
  });

  it("sends none for a message read meanwhile", async () => {
    notifications.down = true;
    const { owner, conversation, send } = await talking();
    const id = await send();
    await owner.agent.patch(`/chat/conversations/${conversation}/read`).expect(200);

    notifications.down = false;
    await makeDue(id);
    await service.deliverPending();
    expect(notices).toEqual([]);
    expect((await stored(id)).notice).toBeUndefined();
  });

  it("does not send twice when two passes and a resend run at once", async () => {
    notifications.down = true;
    const { driver, send } = await talking();
    const id = await send(driver, "same-message-0001");

    notifications.down = false;
    await makeDue(id);
    await Promise.all([service.deliverPending(), service.deliverPending(), send(driver, "same-message-0001")]);
    await send(driver, "same-message-0001");
    expect(sentFor(id)).toHaveLength(1);
  });

  it("gives up after the last attempt, keeping the message", async () => {
    notifications.down = true;
    const { send } = await talking();
    const id = await send();
    await messages.updateOne({ _id: id }, { $set: { "notice.attempts": NOTICE_MAX_ATTEMPTS - 1 } });
    await makeDue(id);
    await service.deliverPending();

    const message = await stored(id);
    expect(message.notice).toBeUndefined();
    expect(message.notifiedAt).toBeUndefined();
    expect(message.text).toBe("On my way");
  });

  it("drops a notice that has expired, without sending it", async () => {
    notifications.down = true;
    const { send } = await talking();
    const id = await send();

    notifications.down = false;
    // Through the driver itself: Mongoose does not let createdAt be changed.
    const old = new Date(Date.now() - NOTICE_EXPIRES_AFTER_MS);
    await messages.collection.updateOne({ _id: (await stored(id))._id }, { $set: { createdAt: old, "notice.nextAttemptAt": new Date(0) } });
    await service.deliverPending();
    expect(notices).toEqual([]);
    expect((await stored(id)).notice).toBeUndefined();
  });

  it("is sent by the service after a restart", async () => {
    notifications.down = true;
    const { send } = await talking();
    const id = await send();
    await makeDue(id);

    notifications.down = false;
    process.env.NOTIFICATION_RELAY_INTERVAL_MS = "100";
    const { AppModule } = await import("../src/app.module");
    const restarted = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    try {
      await restarted.init();
      await expect.poll(async () => (await stored(id)).notifiedAt, { timeout: 10_000 }).toBeInstanceOf(Date);
      expect(sentFor(id)).toHaveLength(1);
    } finally {
      await restarted.close();
      process.env.NOTIFICATION_RELAY_INTERVAL_MS = "0";
    }
  });
});
