import type { Collection } from "../../src/database/collection";
import type { IRecord } from "../../src/utils/types/record.type";
import { expect, vi } from "vitest";

/**
 * Makes a write-off and a correction really overlap: neither writes until both have read, and then the one named writes first.
 * Left to chance, one can finish before the other has read, and both then rightly succeed.
 */
export async function overlapping<T extends IRecord>(model: Collection<T>, first: "write-off" | "correction", writeOff: () => Promise<unknown>, correct: () => Promise<unknown>) {
  const read = model.findOne.bind(model);
  let waiting = 2;
  let bothRead!: () => void;
  let firstDone!: () => void;
  const both = new Promise<void>((r) => (bothRead = r));
  const done = new Promise<void>((r) => (firstDone = r));
  const spy = vi.spyOn(model, "findOne").mockImplementation(((...args: Parameters<typeof read>) => {
    if (waiting <= 0) return read(...args);
    // A correction reads through the owner's stations; a write-off does not.
    const who = (args[0] as { stationId?: unknown }).stationId ? "correction" : "write-off";
    return Promise.resolve(read(...args)).then(async (doc: unknown) => {
      if (--waiting === 0) bothRead();
      await both;
      if (who !== first) await done;
      return doc;
    });
  }) as never);
  const [a, b] = [writeOff(), correct()];
  void (first === "write-off" ? a : b).then(firstDone, firstDone);
  const results = await Promise.allSettled([a, b]);
  spy.mockRestore();
  expect(waiting, "both read before either wrote").toBe(0);
  return results;
}
