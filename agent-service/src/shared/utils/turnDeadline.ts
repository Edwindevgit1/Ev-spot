/*
 * The running turn's deadline, carried to whatever the turn calls: the EV Spot client cancels a request still open when it
 * passes. Set only around a chat turn's reads. An approval (a booking or walk-in write) is never inside one.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const current = new AsyncLocalStorage<AbortSignal>();

/** Runs `work` with a deadline `ms` from now. */
export const withTurnDeadline = <T>(ms: number, work: () => Promise<T>): Promise<T> => current.run(AbortSignal.timeout(Math.max(0, Math.ceil(ms))), work);

export const turnSignal = (): AbortSignal | undefined => current.getStore();

/** `work`, unless the turn's deadline passes first (or already has): then `late`, and `work` is not waited for. */
export async function beforeDeadline<T>(work: () => Promise<T>, late: () => T): Promise<T> {
  const signal = turnSignal();
  if (!signal) return work();
  if (signal.aborted) return late();
  let stop!: () => void;
  const passed = new Promise<T>((resolve) => {
    stop = () => resolve(late());
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([work(), passed]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
