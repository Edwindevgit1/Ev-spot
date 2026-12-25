import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { MessageDto } from "../chat/dto/message.dto";

/** One event for one person's open streams. */
export type LiveEvent =
  | { type: "message"; conversationId: string; message: MessageDto }
  /** This person read a conversation, perhaps in another tab. */
  | { type: "read"; conversationId: string };

type Listener = (event: LiveEvent) => void;

/** At most this many open streams per person (tabs and devices). The oldest is closed when another opens. */
export const MAX_STREAMS_PER_USER = 5;

/**
 * Tells a person's open live streams that something happened. Kept in this process's memory: right for one instance. With
 * several, a message stored by one would not reach a stream held by another; publish through the shared Redis then.
 */
@Injectable()
export class LiveHub implements OnModuleDestroy {
  private readonly listeners = new Map<string, Listener[]>();

  /** Returns the function that unsubscribes. `onEvict` is called if this stream is closed to make room for a newer one. */
  subscribe(userId: string, listener: Listener, onEvict: () => void): () => void {
    const list = this.listeners.get(userId) ?? [];
    list.push(listener);
    this.listeners.set(userId, list);
    this.evictors.set(listener, onEvict);
    if (list.length > MAX_STREAMS_PER_USER) this.evictors.get(list[0]!)?.();
    return () => this.remove(userId, listener);
  }

  publish(userId: string, event: LiveEvent): void {
    for (const listener of [...(this.listeners.get(userId) ?? [])]) listener(event);
  }

  /** The service stops: the open streams end, or it would wait for them. Each browser connects again by itself. */
  onModuleDestroy(): void {
    for (const evict of [...this.evictors.values()]) evict();
  }

  /** Open streams, for tests and health. */
  count(userId?: string): number {
    if (userId) return this.listeners.get(userId)?.length ?? 0;
    return [...this.listeners.values()].reduce((n, l) => n + l.length, 0);
  }

  private readonly evictors = new Map<Listener, () => void>();

  private remove(userId: string, listener: Listener): void {
    const left = (this.listeners.get(userId) ?? []).filter((l) => l !== listener);
    if (left.length) this.listeners.set(userId, left);
    else this.listeners.delete(userId);
    this.evictors.delete(listener);
  }
}
