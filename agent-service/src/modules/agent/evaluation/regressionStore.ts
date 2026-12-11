/*
 * The regression store (regressions.json). A case that ever failed stays in it for good, with every failure and every
 * distinct reason recorded. An entry never disappears: not when the reason changes, not when the case later passes
 * (that is recorded as lastPassedAt). Each entry carries its explicit expectations, so later runs judge it the same way.
 */
import type { EvalCase } from "./cases.js";

export interface FailureRecord {
  at: string;
  model: string;
  evaluatorVersion: number;
  round: number;
  why: string[];
  text: string;
}

export interface RegressionEntry extends EvalCase {
  regression: { firstSeen: string; note: string };
  failures: FailureRecord[];
  /** Every distinct failure reason seen, by kind ("tool", "args", "outcome", "grounding", ...) and detail. */
  reasonsSeen: string[];
  timesFailed: number;
  lastPassedAt?: string;
}

/** The most failure records kept per case (the counts and reasonsSeen keep the whole history). */
export const MAX_FAILURE_RECORDS = 20;

/** Older entries (evaluator v1) kept one `lastObserved`; they are carried over, not dropped. */
type LegacyEntry = EvalCase & {
  regression?: { firstSeen: string; note: string };
  lastObserved?: { at: string; model: string; why: string[]; text: string; evaluatorVersion?: number };
  timesFailed?: number;
};

export function migrate(raw: unknown[]): RegressionEntry[] {
  return (raw as (LegacyEntry & Partial<RegressionEntry>)[]).map((e) => {
    if (Array.isArray(e.failures)) return e as RegressionEntry;
    const f = e.lastObserved
      ? [{ at: e.lastObserved.at, model: e.lastObserved.model, evaluatorVersion: e.lastObserved.evaluatorVersion ?? 1, round: 0, why: e.lastObserved.why, text: e.lastObserved.text }]
      : [];
    const { lastObserved: _drop, ...rest } = e;
    return {
      ...rest,
      regression: e.regression ?? { firstSeen: f[0]?.at ?? "unknown", note: "" },
      failures: f,
      reasonsSeen: [...new Set(f.flatMap((x) => x.why))],
      timesFailed: e.timesFailed ?? f.length,
    } as RegressionEntry;
  });
}

export function updateRegressions(
  previous: RegressionEntry[],
  cases: EvalCase[],
  results: { id: string; round: number; why: string[]; text: string }[],
  meta: { at: string; model: string; evaluatorVersion: number },
): RegressionEntry[] {
  const byId = new Map(previous.map((e) => [e.id, { ...e, failures: [...e.failures], reasonsSeen: [...e.reasonsSeen] }]));
  for (const r of results) {
    if (r.why.length === 0) continue;
    const c = cases.find((x) => x.id === r.id);
    if (!c) continue;
    const prev = byId.get(r.id);
    const failures = [...(prev?.failures ?? []), { ...meta, round: r.round, why: r.why, text: r.text }].slice(-MAX_FAILURE_RECORDS);
    byId.set(r.id, {
      // The current definition (prompt, state, explicit expectations) wins, so the case is judged by today's rules.
      ...(prev ?? {}),
      ...c,
      regression: prev?.regression ?? { firstSeen: meta.at, note: r.why.join("; ") },
      failures,
      reasonsSeen: [...new Set([...(prev?.reasonsSeen ?? []), ...r.why])],
      timesFailed: (prev?.timesFailed ?? 0) + 1,
      ...(prev?.lastPassedAt ? { lastPassedAt: prev.lastPassedAt } : {}),
    });
  }
  // A known regression that passed every round this time is kept, with when it passed.
  for (const [id, e] of byId) {
    const mine = results.filter((r) => r.id === id);
    if (mine.length && mine.every((r) => r.why.length === 0)) byId.set(id, { ...e, lastPassedAt: meta.at });
  }
  return [...byId.values()];
}
