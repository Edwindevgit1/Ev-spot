import type { IMessageResponseDTO } from "@/dtos/chat.dto";

/** One event for one person's open streams. */
export type LiveEvent =
  | { type: "message"; conversationId: string; message: IMessageResponseDTO }
  /** This person read a conversation, perhaps in another tab. */
  | { type: "read"; conversationId: string };

type Listener = (event: LiveEvent) => void;

/** At most this many open streams per person (tabs and devices). The oldest is closed when another opens. */
export const MAX_STREAMS_PER_USER = 5;

/**
 * Tells a person's open live streams that something happened. Kept in this process's memory: right for one instance. With
 * several, a message stored by one would not reach a stream held by another; publish through the shared Redis then.
 */
export class LiveHub {
  private readonly _listeners = new Map<string, Listener[]>();

  /** Returns the function that unsubscribes. `onEvict` is called if this stream is closed to make room for a newer one. */
  subscribe(userId: string, listener: Listener, onEvict: () => void): () => void {
    const list = this._listeners.get(userId) ?? [];
    list.push(listener);
    this._listeners.set(userId, list);
    this._evictors.set(listener, onEvict);
    if (list.length > MAX_STREAMS_PER_USER) this._evictors.get(list[0]!)?.();
    return () => this.remove(userId, listener);
  }

  publish(userId: string, event: LiveEvent): void {
    for (const listener of [...(this._listeners.get(userId) ?? [])]) listener(event);
  }

  /** Open streams, for tests and health. */
  count(userId?: string): number {
    if (userId) return this._listeners.get(userId)?.length ?? 0;
    return [...this._listeners.values()].reduce((n, l) => n + l.length, 0);
  }

  private readonly _evictors = new Map<Listener, () => void>();

  private remove(userId: string, listener: Listener): void {
    const left = (this._listeners.get(userId) ?? []).filter((l) => l !== listener);
    if (left.length) this._listeners.set(userId, left);
    else this._listeners.delete(userId);
    this._evictors.delete(listener);
  }
}
