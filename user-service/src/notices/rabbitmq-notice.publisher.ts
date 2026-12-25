import { randomUUID } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Logger, type OnApplicationShutdown } from "@nestjs/common";
import { Connection, type Publisher } from "rabbitmq-client";
import { NoticePublisher, type PublishedNotice } from "./notice.publisher";

/** RabbitMQ answers within milliseconds. A notice waits no longer than this for it. */
const ANSWER_WITHIN_MS = 2_000;
/** After it failed to take a notice, it is left alone for this long, so that not every notice waits for it. */
const PAUSE_MS = 5_000;

/** What went wrong, without the address, which holds a password. */
const reason = (error: unknown): string => {
  const { code, name } = error as { code?: string; name?: string };
  return code ?? name ?? "unknown";
};

/**
 * Hands notices to RabbitMQ, which keeps them until the notification service has stored them. It connects by itself, now and
 * whenever the connection is lost: nothing waits for RabbitMQ, and nothing fails without it. The same file in every service
 * that sends notices.
 */
export class RabbitMqNoticePublisher extends NoticePublisher implements OnApplicationShutdown {
  private readonly connection: Connection;
  private readonly publisher: Publisher;
  /** The notices on their way, and whether RabbitMQ gave one back because no queue wants it. */
  private readonly onTheWay = new Map<string, { returned: boolean }>();
  private full = false;
  private pausedUntil = 0;
  private takes?: boolean;

  constructor(
    url: string,
    /** This service's name, such as "booking". */
    private readonly source: string,
    /** Where every notice goes in. Who wants them binds a queue to it (see rabbitmq/README.md). */
    private readonly exchange = "evspot.events",
    private readonly log: Pick<Logger, "log" | "warn"> = new Logger(RabbitMqNoticePublisher.name),
  ) {
    super();
    this.connection = new Connection({ url, connectionName: `evspot-${source}`, connectionTimeout: 5_000, acquireTimeout: ANSWER_WITHIN_MS, retryHigh: 10_000 });
    this.connection.on("error", (e) => this.fails(e));
    // Out of memory or disk: it reads nothing more until there is room.
    this.connection.on("connection.blocked", () => {
      this.full = true;
      this.fails({ code: "BLOCKED" });
    });
    this.connection.on("connection.unblocked", () => (this.full = false));
    // A lost connection says nothing about being blocked: the new one starts afresh.
    this.connection.on("connection", () => (this.full = false));
    this.publisher = this.connection.createPublisher({ confirm: true, maxAttempts: 1, exchanges: [{ exchange: this.exchange, type: "topic", durable: true }] });
    this.publisher.on("basic.return", (message) => {
      const sent = this.onTheWay.get(String(message.correlationId));
      if (sent) sent.returned = true;
    });
  }

  async publish(notice: PublishedNotice): Promise<boolean> {
    if (!this.connection.ready || this.full || Date.now() < this.pausedUntil) return false;
    const id = randomUUID();
    const sent = { returned: false };
    this.onTheWay.set(id, sent);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.publisher.send(
          { exchange: this.exchange, routingKey: `notice.${this.source}`, mandatory: true, durable: true, messageId: notice.key, correlationId: id, appId: `evspot-${this.source}`, type: "notice" },
          { key: notice.key, userId: notice.userId, title: notice.title, body: notice.body, createdAt: (notice.createdAt ?? new Date()).toISOString() },
        ),
        new Promise((_, reject) => (timer = setTimeout(() => reject(Object.assign(new Error("no answer"), { code: "NO_ANSWER" })), ANSWER_WITHIN_MS))),
      ]);
      // One that no queue wants comes back just before it is confirmed, but the library says so a moment later.
      await nextTurn();
      if (sent.returned) throw Object.assign(new Error("no queue"), { code: "NO_QUEUE" });
      if (this.takes !== true) this.log.log("Notices go through RabbitMQ");
      this.takes = true;
      return true;
    } catch (e) {
      this.pausedUntil = Date.now() + PAUSE_MS;
      this.fails(e);
      return false;
    } finally {
      clearTimeout(timer);
      this.onTheWay.delete(id);
    }
  }

  /** After the last request, whose notices it may still have to take. */
  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }

  async close(): Promise<void> {
    // The connection waits until nothing uses it.
    await this.publisher.close().catch(() => undefined);
    await this.connection.close();
  }

  /** One line for each change, not for each notice or attempt. */
  private fails(error: unknown): void {
    if (this.takes !== false) this.log.warn("RabbitMQ does not take notices: they go straight to the notification service until it does", { reason: reason(error) });
    this.takes = false;
  }
}
