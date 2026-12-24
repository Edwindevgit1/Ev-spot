import { type AsyncMessage, Connection, type Consumer, ConsumerStatus, type Publisher } from "rabbitmq-client";
import type { ICreateNotificationRequestDTO } from "@/dtos/notification.dto";
import type { ILogger } from "@/utils/logger";
import { createNotificationSchema } from "@/validations/notification.validations";

/** The services put their notices in under notice.<their name>. See rabbitmq/README.md. */
const NOTICES = "notice.*";
/** At most this many are stored at a time. */
const AT_ONCE = 10;

export interface NoticeQueue {
  /** Where the notices come in. */
  exchange: string;
  /** The queue's name. ".retry" and ".dead" are put behind it for the other two. */
  name: string;
  /** How long a notice that could not be stored waits before it is tried again. It cannot be changed on queues that exist. */
  retryAfterMs: number;
  /** How often a notice is tried before it is set aside. */
  attempts: number;
}

/** Twice a minute for six hours. A notice is shown for a day, so there is time left to look at one that was set aside. */
export const NOTICE_QUEUE: NoticeQueue = { exchange: "evspot.events", name: "notification.notices", retryAfterMs: 30_000, attempts: 720 };

/** What went wrong, without the address, which holds a password. */
const reason = (error: unknown): string => {
  const { code, name } = error as { code?: string | number; name?: string };
  return String(code ?? name ?? "unknown");
};

/**
 * Takes the notices that the other services gave to RabbitMQ and stores them. One is taken off the queue only after it is
 * stored, so it may arrive twice; it is stored once per key. One that cannot be stored waits in the retry queue and comes
 * back. One that is no notice, or was tried too often, is set aside in the dead-letter queue for a person to look at.
 */
export class NoticeConsumer {
  private _connection?: Connection;
  private _consumer?: Consumer;
  private _dead?: Publisher;
  private _listening?: boolean;

  constructor(
    private readonly _url: string,
    private readonly _notifications: { store(data: ICreateNotificationRequestDTO): Promise<boolean> },
    private readonly _log: ILogger,
    private readonly _queue: NoticeQueue = NOTICE_QUEUE,
  ) {}

  /** Connects by itself, now and whenever the connection is lost, and makes the queues. Nothing waits for it. */
  start(): void {
    if (this._connection) return;
    const { exchange, name, retryAfterMs } = this._queue;
    const retry = `${name}.retry`;
    // On disk before it is confirmed, and moved to the next queue without a moment in which it is in neither.
    const safe = { "x-queue-type": "quorum", "x-overflow": "reject-publish", "x-dead-letter-strategy": "at-least-once", "x-dead-letter-exchange": "" } as const;

    const connection = (this._connection = new Connection({ url: this._url, connectionName: "evspot-notification", connectionTimeout: 5_000, retryHigh: 10_000 }));
    connection.on("error", (e) => this.fails(e));
    this._dead = connection.createPublisher({ confirm: true, maxAttempts: 1, queues: [{ queue: this.deadQueue, durable: true, arguments: { "x-queue-type": "quorum" } }] });
    this._consumer = connection.createConsumer(
      {
        queue: name,
        queueOptions: { durable: true, arguments: { ...safe, "x-dead-letter-routing-key": retry } },
        exchanges: [{ exchange, type: "topic", durable: true }],
        queueBindings: [{ exchange, routingKey: NOTICES }],
        qos: { prefetchCount: AT_ONCE * 2 },
        concurrency: AT_ONCE,
        requeue: false,
        lazy: true,
      },
      (message) => this.take(message),
    );
    this._consumer.on("error", (e) => this.fails(e));
    this._consumer.on("ready", () => {
      if (this._listening !== true) this._log.info("Notices arrive through RabbitMQ");
      this._listening = true;
    });
    void this.prepare(connection, retry, { ...safe, "x-message-ttl": retryAfterMs, "x-dead-letter-routing-key": name });
  }

  /** For tests: a service that stops just goes, and what it had not stored is given to the next one. */
  async stop(): Promise<void> {
    const connection = this._connection;
    this._connection = undefined;
    await this._consumer?.close();
    await this._dead?.close();
    await connection?.close();
  }

  private get deadQueue(): string {
    return `${this._queue.name}.dead`;
  }

  /** The queues that a notice may be moved to are there before the first notice is taken. */
  private async prepare(connection: Connection, retry: string, args: Record<string, unknown>): Promise<void> {
    while (this._connection === connection) {
      try {
        await connection.queueDeclare({ queue: this.deadQueue, durable: true, arguments: { "x-queue-type": "quorum" } });
        await connection.queueDeclare({ queue: retry, durable: true, arguments: args });
        this._consumer?.start();
        return;
      } catch (e) {
        this.fails(e);
        await new Promise((resolve) => setTimeout(resolve, 1_000).unref());
      }
    }
  }

  private async take(message: AsyncMessage): Promise<ConsumerStatus> {
    const notice = createNotificationSchema.shape.body.safeParse(message.body);
    if (!notice.success) return await this.setAside(message, 1, "not a notice");
    try {
      await this._notifications.store(notice.data);
      return ConsumerStatus.ACK;
    } catch (e) {
      const attempt = this.attemptsBefore(message) + 1;
      if (attempt >= this._queue.attempts) return await this.setAside(message, attempt, reason(e));
      if (attempt === 1) this._log.warn("A notice could not be stored; it is tried again", { key: notice.data.key, reason: reason(e) });
      return ConsumerStatus.DROP;
    }
  }

  /** RabbitMQ notes on a message how often it left which queue. */
  private attemptsBefore(message: AsyncMessage): number {
    const left = (message.headers?.["x-death"] ?? []) as Array<{ queue?: string; count?: number }>;
    return left.filter((d) => d.queue === this._queue.name).reduce((n, d) => n + Number(d.count ?? 0), 0);
  }

  private async setAside(message: AsyncMessage, attempts: number, why: string): Promise<ConsumerStatus> {
    try {
      // Without RabbitMQ's own notes, so that one put back by hand starts afresh.
      await this._dead!.send(
        {
          routingKey: this.deadQueue,
          durable: true,
          messageId: message.messageId,
          appId: message.appId,
          type: message.type,
          contentType: message.contentType,
          headers: { "evspot-reason": why, "evspot-attempts": attempts },
        },
        message.rawBody ?? message.body,
      );
    } catch (e) {
      // Not lost: it takes another turn through the retry queue.
      this.fails(e);
      return ConsumerStatus.DROP;
    }
    this._log.error("A notice was set aside in the dead-letter queue: see rabbitmq/README.md", { key: message.messageId, from: message.appId, attempts, reason: why });
    return ConsumerStatus.ACK;
  }

  /** One line for each change, not for each attempt. */
  private fails(error: unknown): void {
    if (this._listening !== false) this._log.warn("RabbitMQ does not answer: notices arrive over HTTP until it does", { reason: reason(error) });
    this._listening = false;
  }
}
