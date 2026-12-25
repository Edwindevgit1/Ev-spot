/* A wallet plan payment killed after each write, then finished by the owner asking again; and killed while finishing. See crashWorld.ts. */
import { describe, expect, it } from "vitest";
import { PRICE, START, accounts, age, call, cases, expectKilled, finished, killAt, lastAnswer, oneOfEach, pay, retryRestart, startServer, state, stop, sweepRestart } from "./utils/crash-world";

describe("process killed during a wallet plan payment, then restarted with the sweep off: the owner asks again", { timeout: 60_000 }, () => {
  it.each(cases)("%s, after '%s'", async (kind, at) => {
    const o = await killAt(kind, at);
    const status = await retryRestart(o);
    expect(status, lastAnswer).toBe(finished(at) ? 409 : 201);
    expect(await state(o)).toEqual(oneOfEach(o));
  });
});

describe("killed while finishing", { timeout: 60_000 }, () => {
  it.each(["initial", "renewal"] as const)("the sweep itself is killed after every write in turn (%s)", async (kind) => {
    const o = await killAt(kind, "debit");
    for (const at of ["history", "applied", "revenue", "paid"]) {
      await age();
      const server = await startServer({ crashAt: at, sweepMs: 150 });
      await expectKilled(server, at);
    }
    await sweepRestart(o);
    expect(await state(o)).toEqual(oneOfEach(o));
  });

  const returned = { balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, applied: 0, plan: "ended" };
  it.each(["refused", "refundCredited", "refundLine", "failed"])("cancelled after the debit, then killed during the return, after '%s'", async (at) => {
    const o = await killAt("initial", "history");
    const server = await startServer({ crashAt: at });
    await call(server, o, "/owner/subscription/cancel").catch(() => "died");
    await expectKilled(server, at);
    if (at !== "failed") await sweepRestart(o);
    expect(await state(o)).toMatchObject(returned);
  });

  it.each(["sweep", "retry"] as const)("killed between blocking the debit and closing the record, then recovered by %s", async (by) => {
    const o = await killAt("initial", "record");
    await age();
    await expectKilled(await startServer({ crashAt: "fenced", sweepMs: 150 }), "fenced");
    expect((await state(o)).payments).toEqual(["created"]);
    if (by === "sweep") await sweepRestart(o);
    // The blocked record can never be charged: the request closes it, and the one after it pays.
    else expect(await retryRestart(o)).toBe(409);
    expect(await state(o)).toMatchObject({ balance: START, debits: 0, payments: ["failed"] });
    expect(await retryRestart(o)).toBe(201);
    expect(await state(o)).toEqual({ ...oneOfEach(o), payments: ["failed", "paid"] });
  });

  it("killed after the old plan was ended, then cancelled: the old plan comes back with the money", async () => {
    const o = await killAt("initial", "previousEnded");
    const server = await startServer();
    expect(await call(server, o, "/owner/subscription/cancel")).toBe(200);
    await stop(server);
    expect(await state(o)).toMatchObject({ balance: START, debits: 1, refunds: 1, payments: ["failed"], revenue: 0, plan: "ended", previous: "active" });
  });
});

describe("SWEEP_INTERVAL_MS=0", { timeout: 60_000 }, () => {
  it("nothing is recovered by itself, however long it waits; the owner asking again is what finishes it", async () => {
    const o = await killAt("renewal", "applied");
    await age();
    const server = await startServer({ sweepMs: 0 });
    await new Promise((r) => setTimeout(r, 1_500));
    expect(await state(o)).toMatchObject({ balance: START - PRICE, payments: ["created"], revenue: 0, applied: 1 });
    expect(await pay(server, o)).toBe(201);
    await stop(server);
    expect(await state(o)).toEqual(oneOfEach(o));
  });

  it("a blocked owner cannot ask again, so the money stays taken until the sweep is on", async () => {
    const o = await killAt("initial", "debit");
    accounts.get(o.id)!.blocked = true;
    expect([401, 403]).toContain(await retryRestart(o));
    expect(await state(o)).toMatchObject({ balance: START - PRICE, payments: ["created"], applied: 0, plan: "pending" });
    await sweepRestart(o);
    expect(await state(o)).toEqual(oneOfEach(o));
  });
});
