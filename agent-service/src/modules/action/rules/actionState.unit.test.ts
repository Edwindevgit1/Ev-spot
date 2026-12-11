import { describe, expect, it } from "vitest";
import { ACTION_STATUSES, type ActionStatus, assertTransition, BLOCKING_STATUSES, canTransition, IllegalTransitionError, isLive, isTerminal, LIVE_STATUSES, sourcesOf } from "./actionState.js";

/** The machine from the Phase 5 plan (section 7), written out independently of the implementation. */
const EXPECTED: Record<ActionStatus, ActionStatus[]> = {
  proposed: ["approving", "rejected", "expired", "superseded", "cancelled"],
  approving: ["succeeded", "stale", "failed_before_create", "outcome_unknown", "proposed"],
  outcome_unknown: ["succeeded", "failed_before_create"],
  succeeded: [],
  rejected: [],
  expired: [],
  superseded: [],
  stale: [],
  failed_before_create: [],
  cancelled: [],
};

describe("action state machine", () => {
  it("has exactly the ten planned states", () => {
    expect([...ACTION_STATUSES].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  const pairs = ACTION_STATUSES.flatMap((from) => ACTION_STATUSES.map((to) => [from, to] as const));
  it.each(pairs)("%s -> %s is legal only if planned", (from, to) => {
    const legal = EXPECTED[from].includes(to);
    expect(canTransition(from, to)).toBe(legal);
    if (legal) expect(() => assertTransition(from, to)).not.toThrow();
    else expect(() => assertTransition(from, to)).toThrow(IllegalTransitionError);
  });

  it("no state moves to itself, and nothing ever leaves a terminal state", () => {
    for (const s of ACTION_STATUSES) expect(canTransition(s, s)).toBe(false);
    const terminal = ACTION_STATUSES.filter(isTerminal);
    expect(terminal.sort()).toEqual(["cancelled", "expired", "failed_before_create", "rejected", "stale", "succeeded", "superseded"]);
    for (const t of terminal) for (const to of ACTION_STATUSES) expect(canTransition(t, to)).toBe(false);
  });

  it("nothing reaches approving except a proposal, and nothing reaches succeeded except an approval or a reconciliation", () => {
    expect(sourcesOf("approving")).toEqual(["proposed"]);
    expect(sourcesOf("succeeded").sort()).toEqual(["approving", "outcome_unknown"]);
    expect(sourcesOf("proposed")).toEqual(["approving"]); // only the 401 give-back
    expect(sourcesOf("outcome_unknown")).toEqual(["approving"]);
  });

  it("live and blocking states", () => {
    expect([...LIVE_STATUSES].sort()).toEqual(["approving", "outcome_unknown", "proposed"]);
    expect([...BLOCKING_STATUSES].sort()).toEqual(["approving", "outcome_unknown"]);
    for (const s of ACTION_STATUSES) expect(isLive(s)).toBe(!isTerminal(s));
  });

  it("the error names the attempted move", () => {
    expect(() => assertTransition("succeeded", "approving")).toThrow("Illegal action transition succeeded -> approving");
  });
});
