import { describe, expect, it } from "vitest";
import type { EvalCase } from "./cases.js";
import { migrate, type RegressionEntry, updateRegressions } from "./regressionStore.js";

const c = (id: string): EvalCase => ({ id, prompt: `prompt ${id}`, state: "none", expect: { tools: ["find_compatible_stations"], outcomes: ["answered"] } });
const meta = (at: string) => ({ at, model: "llama3.2:latest", evaluatorVersion: 2 });

describe("regression store", () => {
  it("adds a new failure with its reason", () => {
    const out = updateRegressions([], [c("a")], [{ id: "a", round: 1, why: ["tool: chose get_selected_vehicle"], text: "x" }], meta("t1"));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "a", timesFailed: 1, reasonsSeen: ["tool: chose get_selected_vehicle"], regression: { firstSeen: "t1" } });
  });

  it("keeps an entry whose failure reason changed, and records both reasons", () => {
    const first = updateRegressions([], [c("a")], [{ id: "a", round: 1, why: ["tool: chose X"], text: "x" }], meta("t1"));
    const second = updateRegressions(first, [c("a")], [{ id: "a", round: 1, why: ["outcome: fallback"], text: "y" }], meta("t2"));
    expect(second).toHaveLength(1);
    expect(second[0]!.reasonsSeen).toEqual(["tool: chose X", "outcome: fallback"]);
    expect(second[0]!.failures.map((f) => f.why[0])).toEqual(["tool: chose X", "outcome: fallback"]);
    expect(second[0]!.regression.firstSeen).toBe("t1");
  });

  it("keeps an entry that passes later, and records when", () => {
    const first = updateRegressions([], [c("a")], [{ id: "a", round: 1, why: ["tool: chose X"], text: "x" }], meta("t1"));
    const passed = updateRegressions(first, [c("a")], [{ id: "a", round: 1, why: [], text: "ok" }], meta("t2"));
    expect(passed).toHaveLength(1);
    expect(passed[0]).toMatchObject({ lastPassedAt: "t2", timesFailed: 1 });
  });

  it("counts each failing round separately, and does not mark a case passed if any round failed", () => {
    const out = updateRegressions(
      [],
      [c("a")],
      [
        { id: "a", round: 1, why: ["tool: chose X"], text: "x" },
        { id: "a", round: 2, why: [], text: "ok" },
      ],
      meta("t1"),
    );
    expect(out[0]!.timesFailed).toBe(1);
    expect(out[0]!.lastPassedAt).toBeUndefined();
  });

  it("entries not run this time stay as they are", () => {
    const first = updateRegressions([], [c("a"), c("b")], [{ id: "b", round: 1, why: ["args: {}"], text: "x" }], meta("t1"));
    const second = updateRegressions(first, [c("a")], [{ id: "a", round: 1, why: [], text: "ok" }], meta("t2"));
    expect(second.map((e) => e.id)).toEqual(["b"]);
  });

  it("carries over entries written by the first evaluator version", () => {
    const legacy = [{ ...c("a"), regression: { firstSeen: "t0", note: "n" }, lastObserved: { at: "t0", model: "m", why: ["tool: chose X"], text: "x" }, timesFailed: 2 }];
    const [e] = migrate(legacy) as RegressionEntry[];
    expect(e).toMatchObject({ timesFailed: 2, reasonsSeen: ["tool: chose X"], failures: [{ at: "t0", evaluatorVersion: 1 }] });
    expect(e).not.toHaveProperty("lastObserved");
  });
});
