/* A wallet plan payment killed after each write, then finished by the sweep. See crashWorld.ts. */
import { describe, expect, it } from "vitest";
import { START, cases, killAt, oneOfEach, retryRestart, state, sweepRestart } from "./utils/crash-world";

describe("process killed during a wallet plan payment, then restarted with the sweep", { timeout: 60_000 }, () => {
  it.each(cases)("%s, after '%s'", async (kind, at) => {
    const o = await killAt(kind, at);
    await sweepRestart(o);
    if (at !== "record") return expect(await state(o)).toEqual(oneOfEach(o));
    // Nothing had been taken, so the sweep gives the attempt up; the owner pays again.
    expect(await state(o)).toMatchObject({ balance: START, debits: 0, payments: ["failed"], revenue: 0, applied: 0 });
    expect(await retryRestart(o)).toBe(201);
    expect(await state(o)).toEqual({ ...oneOfEach(o), payments: ["failed", "paid"] });
  });
});
