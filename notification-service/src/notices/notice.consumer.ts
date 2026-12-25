import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { type AsyncMessage, Connection, type Consumer, ConsumerStatus, type Publisher } from "rabbitmq-client";
import { CreateNotificationDto } from "../notifications/dto/create-notification.dto";
import { AppValidationPipe } from "../utils/app-validation.pipe";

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

const validation = new AppValidationPipe();
/** Checked and trimmed as one that arrives over HTTP is. Null when it is no notice. */
const readNotice = (body: unknown): Promise<CreateNotificationDto | null> =>
  body === undefined
    ? Promise.resolve(null)
    : validation.transform(body, { type: "body", metatype: CreateNotificationDto }).then(
        (notice) => notice as CreateNotificationDto,
        () => null,
      );

/**
 * Takes the notices that the other services gave to RabbitMQ and stores them. One is taken off the queue only after it is
 * stored, so it may arrive twice; it is stored once per key. One that cannot be stored waits in the retry queue and comes
 * back. One that is no notice, or was tried too often, is set aside in the dead-letter queue for a person to look at.
 */
export class NoticeConsumer implements OnApplicationBootstrap, OnModuleDestroy {
  private connection?: Connection;
  private consumer?: Consumer;
  private dead?: Publisher;
  private listening?: boolean;

  constructor(
    /** Unset: the notices arrive over HTTP only. */
    private readonly url: string | undefined,
    private readonly notifications: { store(data: CreateNotificationDto): Promise<boolean> },
    private readonly log: Pick<Logger, "log" | "warn" | "error"> = new Logger(NoticeConsumer.name),
    private readonly queue: NoticeQueue = NOTICE_QUEUE,
  ) {}

  /** Once the database answers and its indexes are built. */
  onApplicationBootstrap(): void {
    if (this.url) this.start();
  }

  /** Before the database is closed. What is being stored is finished; the rest waits in RabbitMQ. */
  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  /** Connects by itself, now and whenever the connection is lost, and makes the queues. Nothing waits for it. */
  start(): void {
    if (this.connection) return;
    const { exchange, name, retryAfterMs } = this.queue;
    const retry = `${name}.retry`;
    // On disk before it is confirmed, and moved to the next queue without a moment in which it is in neither.
    const safe = { "x-queue-type": "quorum", "x-overflow": "reject-publish", "x-dead-letter-strategy": "at-least-once", "x-dead-letter-exchange": "" } as const;

    const connection = (this.connection = new Connection({ url: this.url, connectionName: "evspot-notification", connectionTimeout: 5_000, retryHigh: 10_000 }));
    connection.on("error", (e) => this.fails(e));
    this.dead = connection.createPublisher({ confirm: true, maxAttempts: 1, queues: [{ queue: this.deadQueue, durable: true, arguments: { "x-queue-type": "quorum" } }] });
    this.consumer = connection.createConsumer(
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
    this.consumer.on("error", (e) => this.fails(e));
    this.consumer.on("ready", () => {
      if (this.listening !== true) this.log.log("Notices arrive through RabbitMQ");
      this.listening = true;
    });
    void this.prepare(connection, retry, { ...safe, "x-message-ttl": retryAfterMs, "x-dead-letter-routing-key": name });
  }

  /** What was not stored is given to the next one that asks. */
  async stop(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    await this.consumer?.close();
    await this.dead?.close();
    await connection?.close();
  }

  private get deadQueue(): string {
    return `${this.queue.name}.dead`;
  }

  /** The queues that a notice may be moved to are there before the first notice is taken. */
  private async prepare(connection: Connection, retry: string, args: Record<string, unknown>): Promise<void> {
    while (this.connection === connection) {
      try {
        await connection.queueDeclare({ queue: this.deadQueue, durable: true, arguments: { "x-queue-type": "quorum" } });
        await connection.queueDeclare({ queue: retry, durable: true, arguments: args });
        this.consumer?.start();
        return;
      } catch (e) {
        this.fails(e);
        await new Promise((resolve) => setTimeout(resolve, 1_000).unref());
      }
    }
  }

  private async take(message: AsyncMessage): Promise<ConsumerStatus> {
    const notice = await readNotice(message.body);
    if (!notice) return await this.setAside(message, 1, "not a notice");
    try {
      await this.notifications.store(notice);
      return ConsumerStatus.ACK;
    } catch (e) {
      const attempt = this.attemptsBefore(message) + 1;
      if (attempt >= this.queue.attempts) return await this.setAside(message, attempt, reason(e));
      if (attempt === 1) this.log.warn("A notice could not be stored; it is tried again", { key: notice.key, reason: reason(e) });
      return ConsumerStatus.DROP;
    }
  }

  /** RabbitMQ notes on a message how often it left which queue. */
  private attemptsBefore(message: AsyncMessage): number {
    const left = (message.headers?.["x-death"] ?? []) as Array<{ queue?: string; count?: number }>;
    return left.filter((d) => d.queue === this.queue.name).reduce((n, d) => n + Number(d.count ?? 0), 0);
  }

  private async setAside(message: AsyncMessage, attempts: number, why: string): Promise<ConsumerStatus> {
    try {
      // Without RabbitMQ's own notes, so that one put back by hand starts afresh.
      await this.dead!.send(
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
    this.log.error("A notice was set aside in the dead-letter queue: see rabbitmq/README.md", { key: message.messageId, from: message.appId, attempts, reason: why });
    return ConsumerStatus.ACK;
  }

  /** One line for each change, not for each attempt. */
  private fails(error: unknown): void {
    if (this.listening !== false) this.log.warn("RabbitMQ does not answer: notices arrive over HTTP until it does", { reason: reason(error) });
    this.listening = false;
  }
}
