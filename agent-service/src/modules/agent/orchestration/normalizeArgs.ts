/*
 * Fixes for model formatting mistakes, applied before strict validation. Only mistakes whose meaning is unambiguous are
 * fixed, each is recorded, and the result is still validated by the tool's strict Zod schema. Anything else is left as
 * it is, so validation fails and the model gets a structured error (and at most one retry).
 *
 * Fixed (observed from llama3.2 against these tools):
 * - a number written as text: "10" -> 10;   a boolean written as text: "true" -> true
 * - an optional filter sent as 0, null or "" where 0 cannot be a valid value: removed (the model's way of saying "no limit")
 * - a list written as text ("[1, 2]", "['1']") or a single value where a list is expected: parsed / wrapped
 * - a station reference written as text ("2" -> 2) or in another case ("Selected" -> "selected")
 * Never fixed: anything that would need a guess, e.g. "second" -> 2, a station name, a placeholder like
 * "[insert station id]", a charger number 0 (could mean "any" or "the first"), or an unknown field.
 */

export interface NormalizationSpec {
  /** Fields that hold numbers. */
  numbers?: string[];
  /** Fields that hold booleans. */
  booleans?: string[];
  /** Fields that hold lists. */
  arrays?: string[];
  /** Optional fields where 0 cannot be valid, so 0 can only mean "not set". */
  zeroMeansUnset?: string[];
  /** Optional fields: null or "" means "not set". */
  optional?: string[];
  /** Fields (or list fields) holding station references: a position number or "selected". */
  refs?: string[];
  /** Fields holding a day: "Today" -> "today". */
  days?: string[];
}

export type NormalizeResult = { ok: true; args: Record<string, unknown>; applied: string[] } | { ok: false; message: string };

const NUMERIC = /^\s*-?\d+(\.\d+)?\s*$/;
const show = (v: unknown) => JSON.stringify(v);

/** "[1, 2]" or "['1','2']" -> ["1","2"]-like values. Only strings that are clearly a bracketed list. */
const parseListString = (s: string): unknown[] | null => {
  const t = s.trim();
  if (!t.startsWith("[") || !t.endsWith("]")) return null;
  try {
    const v = JSON.parse(t);
    if (Array.isArray(v)) return v;
  } catch {
    /* try single quotes */
  }
  try {
    const v = JSON.parse(t.replace(/'/g, '"'));
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};

/** "2", " 2 ", "selected", "Selected": text that is clearly one station reference. */
const isRefText = (v: string): boolean => /^\s*\d+\s*$/.test(v) || v.trim().toLowerCase() === "selected";

const normalizeRef = (v: unknown): { value: unknown; changed: boolean } => {
  if (typeof v === "string") {
    if (/^\s*\d+\s*$/.test(v)) return { value: Number(v), changed: true };
    if (v.trim().toLowerCase() === "selected" && v !== "selected") return { value: "selected", changed: true };
  }
  return { value: v, changed: false };
};

export function normalizeArgs(raw: unknown, spec: NormalizationSpec): NormalizeResult {
  let input = raw ?? {};
  const applied: string[] = [];
  if (typeof input === "string") {
    const t = input.trim();
    if (t === "") input = {};
    else {
      try {
        input = JSON.parse(t);
        applied.push("arguments: parsed from JSON text");
      } catch {
        return { ok: false, message: "The arguments are not valid JSON." };
      }
    }
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, message: "The arguments must be a JSON object." };
  const args: Record<string, unknown> = { ...(input as Record<string, unknown>) };

  for (const key of spec.optional ?? []) {
    if (key in args && (args[key] === null || args[key] === "")) {
      applied.push(`${key}: ${show(args[key])} removed (not set)`);
      delete args[key];
    }
  }
  for (const key of spec.numbers ?? []) {
    const v = args[key];
    if (typeof v === "string" && NUMERIC.test(v)) {
      args[key] = Number(v);
      applied.push(`${key}: ${show(v)} read as ${args[key]}`);
    }
  }
  for (const key of spec.booleans ?? []) {
    const v = args[key];
    if (v === "true" || v === "false") {
      args[key] = v === "true";
      applied.push(`${key}: ${show(v)} read as ${args[key]}`);
    }
  }
  for (const key of spec.zeroMeansUnset ?? []) {
    if (args[key] === 0) {
      applied.push(`${key}: 0 removed (means no limit)`);
      delete args[key];
    }
  }
  for (const key of spec.days ?? []) {
    const v = args[key];
    if (typeof v === "string" && /^(today|tomorrow)$/i.test(v.trim()) && v !== v.trim().toLowerCase()) {
      args[key] = v.trim().toLowerCase();
      applied.push(`${key}: ${show(v)} read as ${show(args[key])}`);
    }
  }
  for (const key of spec.arrays ?? []) {
    const v = args[key];
    if (typeof v === "string") {
      const list = parseListString(v);
      if (list) {
        args[key] = list;
        applied.push(`${key}: list parsed from text`);
      } else if (spec.refs?.includes(key) && isRefText(v)) {
        args[key] = [v];
        applied.push(`${key}: single value wrapped in a list`);
      }
    } else if (v !== undefined && !Array.isArray(v) && (typeof v === "number" || typeof v === "string")) {
      args[key] = [v];
      applied.push(`${key}: single value wrapped in a list`);
    }
  }
  for (const key of spec.refs ?? []) {
    const v = args[key];
    if (Array.isArray(v)) {
      const out = v.map(normalizeRef);
      if (out.some((o) => o.changed)) {
        args[key] = out.map((o) => o.value);
        applied.push(`${key}: references read as ${show(args[key])}`);
      }
    } else {
      const o = normalizeRef(v);
      if (o.changed) {
        args[key] = o.value;
        applied.push(`${key}: reference read as ${show(o.value)}`);
      }
    }
  }
  return { ok: true, args, applied };
}
