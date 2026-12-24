import { randomUUID } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Connection, type Publisher } from "rabbitmq-client";

/** RabbitMQ answers within milliseconds. A notice waits no longer than this for it. */
const ANSWER_WITHIN_MS = 2_000;
/** After it failed to take a notice, it is left alone for this long, so that not every notice waits for it. */
const PAUSE_MS = 5_000;

export interface PublishedNotice {
  /** Stored once per key, however often and whichever way it arrives. */
  key: string;
  userId: string;
  title: string;
  body: string;
  createdAt?: Date;
}

export interface INoticePublisher {
  /** True when RabbitMQ has the notice on disk, in a queue. False, at once, when it cannot take it now. Never throws. */
  publish(notice: PublishedNotice): Promise<boolean>;
}

interface Log {
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
}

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
export class NoticePublisher implements INoticePublisher {
  private readonly _connection: Connection;
  private readonly _publisher: Publisher;
  /** The notices on their way, and whether RabbitMQ gave one back because no queue wants it. */
  private readonly _onTheWay = new Map<string, { returned: boolean }>();
  private _full = false;
  private _pausedUntil = 0;
  private _takes?: boolean;

  constructor(
    url: string,
    /** This service's name, such as "booking". */
    private readonly _source: string,
    private readonly _log: Log,
    /** Where every notice goes in. Who wants them binds a queue to it (see rabbitmq/README.md). */
    private readonly _exchange = "evspot.events",
  ) {
    this._connection = new Connection({ url, connectionName: `evspot-${_source}`, connectionTimeout: 5_000, acquireTimeout: ANSWER_WITHIN_MS, retryHigh: 10_000 });
    this._connection.on("error", (e) => this.fails(e));
    // Out of memory or disk: it reads nothing more until there is room.
    this._connection.on("connection.blocked", () => {
      this._full = true;
      this.fails({ code: "BLOCKED" });
    });
    this._connection.on("connection.unblocked", () => (this._full = false));
    // A lost connection says nothing about being blocked: the new one starts afresh.
    this._connection.on("connection", () => (this._full = false));
    this._publisher = this._connection.createPublisher({ confirm: true, maxAttempts: 1, exchanges: [{ exchange: this._exchange, type: "topic", durable: true }] });
    this._publisher.on("basic.return", (message) => {
      const sent = this._onTheWay.get(String(message.correlationId));
      if (sent) sent.returned = true;
    });
  }

  async publish(notice: PublishedNotice): Promise<boolean> {
    if (!this._connection.ready || this._full || Date.now() < this._pausedUntil) return false;
    const id = randomUUID();
    const sent = { returned: false };
    this._onTheWay.set(id, sent);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this._publisher.send(
          { exchange: this._exchange, routingKey: `notice.${this._source}`, mandatory: true, durable: true, messageId: notice.key, correlationId: id, appId: `evspot-${this._source}`, type: "notice" },
          { key: notice.key, userId: notice.userId, title: notice.title, body: notice.body, createdAt: (notice.createdAt ?? new Date()).toISOString() },
        ),
        new Promise((_, reject) => (timer = setTimeout(() => reject(Object.assign(new Error("no answer"), { code: "NO_ANSWER" })), ANSWER_WITHIN_MS))),
      ]);
      // One that no queue wants comes back just before it is confirmed, but the library says so a moment later.
      await nextTurn();
      if (sent.returned) throw Object.assign(new Error("no queue"), { code: "NO_QUEUE" });
      if (this._takes !== true) this._log.info("Notices go through RabbitMQ");
      this._takes = true;
      return true;
    } catch (e) {
      this._pausedUntil = Date.now() + PAUSE_MS;
      this.fails(e);
      return false;
    } finally {
      clearTimeout(timer);
      this._onTheWay.delete(id);
    }
  }

  /** For tests: a service that stops just goes, and what was not confirmed is sent again. */
  async close(): Promise<void> {
    // The connection waits until nothing uses it.
    await this._publisher.close().catch(() => undefined);
    await this._connection.close();
  }

  /** One line for each change, not for each notice or attempt. */
  private fails(error: unknown): void {
    if (this._takes !== false) this._log.warn("RabbitMQ does not take notices: they go straight to the notification service until it does", { reason: reason(error) });
    this._takes = false;
  }
}
