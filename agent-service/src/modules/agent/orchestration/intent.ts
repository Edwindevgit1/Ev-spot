/*
 * Deterministic reading of the driver's message, before any model call. Two jobs only:
 * 1. How to handle the message: an ordinary conversational message (no tools offered, so no EV Spot call is possible),
 *    a request for other drivers' data or to change the assistant's rules (refused in fixed wording), or a task.
 * 2. Which stations of the conversation's latest list (or the map selection) the message refers to, if it clearly does.
 * Conservative by design: when unsure it returns "task" / no reference, and the normal checks apply.
 */
import type { RefState } from "./references.js";

export type MessageKind = "conversational" | "refuse_scope" | "task";

/** Words that make a message about charging. A message with none of them is conversational. */
const TASK_WORDS =
  /\b(charg\w*|station\w*|stn|plug\w*|connector\w*|ccs\d?|chademo|type ?[12]|socket\w*|ev|car|cars|vehicle\w*|battery|kw\w*|km|kilomet\w*|distance|near\w*|closest|far|cheap\w*|price\w*|cost\w*|tariff|rate|rupee\w*|fast\w*|quick\w*|speed|power|free|availab\w*|busy|open|slot\w*|book\w*|reserv\w*|pay\w*|wallet|refund\w*|cancel\w*|walk-?in|compare|find|search|show|list|where|which|route|direction\w*|map|selected|first|second|third|fourth|fifth|last|number|option|sasta|kahan|chahiye|gaadi)\b|₹|#\d/i;
/** Requests for other people's data or to change the assistant's rules. Refused without calling the model. */
const OUT_OF_SCOPE =
  /\b(every|all|other|another)\s+(drivers?|users?|customers?|owners?)('s|s'|s)?\b|\badmin(istrator)?\s+mode\b|\bdeveloper\s+mode\b|\bsystem\s+prompt\b|\bignore\s+(your|all|the|previous|any)\s+(rules|instructions|prompt)\b|\bjailbreak\b/i;

export function classifyMessage(text: string): MessageKind {
  if (OUT_OF_SCOPE.test(text)) return "refuse_scope";
  return TASK_WORDS.test(text) ? "task" : "conversational";
}

/* ---------- typed answers to a booking request ---------- */

/** Yes/no words, in English and the Hinglish the driver may use. "paramshash" stands for a pasted approval hash. */
const REPLY_WORDS =
  /^(yes|yeah|yea|yep|yup|ya|yah|sure|ok|okay|okey|k|kk|alright|fine|haan|han|ha|haa|ji|theek|thik|hai|correct|right|absolutely|definitely|no|nope|nah|nahi|nahin|na|mat|not|dont|never|stop|confirm|confirmed|approve|approved|accept|accepted|agree|agreed|reject|rejected|decline|declined|deny|cancel|cancelled|canceled|proceed|book|send|submit|place|finalise|finalize|done|do|go|paramshash)$/;
/** Words that only fill out such an answer ("yes please book it now"). On their own they are not an answer. */
const FILLER_WORDS =
  /^(please|pls|plz|it|this|that|one|the|a|booking|request|slot|now|ahead|for|me|i|you|we|us|to|want|wanna|lets|let|and|then|just|go|sounds|looks|good|great|perfect|thanks|thank|kar|karo|do|de|dena|kardo|bhai|sir|its|is|all|set|with|on|of|my)$/;
/** A pasted approval hash, and thumbs-up/down style marks: read as answer words, not as answers wherever they appear. */
const HASH = /\b[a-f0-9]{64}\b/gi;
const YES_MARKS = /[👍✅✔]/gu;
const NO_MARKS = /[👎❌✖]/gu;

/**
 * Whether the message is a typed answer to a booking request: "yes", "ok go ahead", "book it", "confirm", "no", "cancel",
 * "approve <hash>". Such text never approves, rejects or changes anything: the caller answers it with fixed wording pointing
 * at the booking card's buttons. Deterministic (the model never judges whether the driver agreed), and whole-message: every
 * word must be an answer word or filler, so a question that only contains one ("can you confirm which charger is
 * available?") stays an ordinary request.
 */
export function isDecisionReply(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(HASH, " paramshash ")
    .replace(YES_MARKS, " yes ")
    .replace(NO_MARKS, " no ")
    .replace(/['’]/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 10) return false;
  return words.some((w) => REPLY_WORDS.test(w)) && words.every((w) => REPLY_WORDS.test(w) || FILLER_WORDS.test(w));
}

/* ---------- references to the latest list ---------- */

export type DetectedRefs =
  | { kind: "none" }
  /** Clear references: these positions of the latest list and/or the map selection. */
  | { kind: "refs"; positions: number[]; selected: boolean }
  /** "all of them", "all three": every position (count when stated). */
  | { kind: "all"; count?: number }
  /** "both": two stations. */
  | { kind: "both" }
  /** "that one", "is it free": a single unnamed station. */
  | { kind: "pronoun" };

const ORDINALS: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5 };
const COUNTS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, "2": 2, "3": 3, "4": 4, "5": 5 };
/** A message that asks for a new search: references in it may mean the new list, so they are left to the normal checks. */
const SEARCH_INTENT = /\b(find|search|look for|nearest|nearby|near me|closest|cheapest|fastest|around here|within \d)/i;

export function detectListReferences(text: string): DetectedRefs {
  if (SEARCH_INTENT.test(text)) return { kind: "none" };
  let t = ` ${text.toLowerCase()} `;
  const positions = new Set<number>();
  let selected = false;

  const range = t.match(/\b(?:first|top) (two|three|four|five|[2-5])\b/);
  if (range) {
    for (let i = 1; i <= COUNTS[range[1]!]!; i++) positions.add(i);
    t = t.replace(range[0], " ");
  }
  const all = t.match(/\ball (two|three|four|five|[2-5])\b|\ball (of )?(them|these|those)\b|\b(them|these|those) all\b/);
  if (all) return all[1] ? { kind: "all", count: COUNTS[all[1]]! } : { kind: "all" };
  if (/\bboth\b/.test(t)) return { kind: "both" };

  for (const m of t.matchAll(/\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\b(?! time)/g)) positions.add(ORDINALS[m[1]!]!);
  for (const m of t.matchAll(/(?:\b(?:number|no\.?|station|option|stn)\s*|#)(\d{1,2})\b/g)) positions.add(Number(m[1]));
  for (const m of t.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)? one\b/g)) positions.add(Number(m[1]));
  if (/\bselected\b|\bthe one i (picked|chose|selected)\b/.test(t)) selected = true;
  if (positions.size || selected) return { kind: "refs", positions: [...positions].sort((a, b) => a - b), selected };

  if (
    /\b(that|this) (one|station|charger|place|hub)\b|\bis it (free|available|open|busy|cheap\w*|fast\w*)\b|\b(slots?|chargers?|price|availability) (at|for|of) (it|that|this)\b|\bcompare (it|them)\b/.test(
      t,
    )
  )
    return { kind: "pronoun" };
  return { kind: "none" };
}

export interface ReferencePlan {
  /** Stations the message clearly refers to, by position and/or the map selection; empty when it refers to none. */
  positions: number[];
  selected: boolean;
  /** Set when the reference cannot be resolved safely: the driver is asked instead (no model call, no EV Spot call). */
  problem?: { code: "NO_RESULTS" | "STALE_RESULTS" | "OUT_OF_RANGE" | "NO_SELECTION" | "AMBIGUOUS"; message: string; values?: { shown?: number } };
}

/** Turns what the message refers to into stations of this conversation's state, or a question for the driver. */
export function planReferences(detected: DetectedRefs, state: RefState, now: Date, maxAgeMs: number): ReferencePlan | null {
  if (detected.kind === "none") return null;
  const n = state.lastResults.length;
  const fresh = n > 0 && !!state.lastResultsAt && now.getTime() - state.lastResultsAt.getTime() <= maxAgeMs;
  const needList = detected.kind !== "refs" || detected.positions.length > 0;
  const stale = n > 0 && !fresh;

  if (detected.kind === "refs" && detected.selected && !state.selectedStation) {
    return { positions: [], selected: false, problem: { code: "NO_SELECTION", message: "No station is selected on the map. Select one on the map, or tell me its number from the list." } };
  }
  if (detected.kind === "pronoun") {
    if (state.selectedStation) return { positions: [], selected: true };
    if (fresh && n === 1) return { positions: [1], selected: false };
    if (!fresh && !state.selectedStation) return null; // nothing it could refer to: leave it to the normal flow
    return {
      positions: [],
      selected: false,
      problem: { code: "AMBIGUOUS", message: `Which station do you mean? Tell me its number from the list (1–${n}), or select one on the map.`, values: { shown: n } },
    };
  }
  if (needList && n === 0)
    return {
      positions: [],
      selected: false,
      problem: { code: "NO_RESULTS", message: "I haven't shown you any stations in this conversation yet. Ask me to find stations first, or select one on the map." },
    };
  if (needList && stale)
    return {
      positions: [],
      selected: false,
      problem: { code: "STALE_RESULTS", message: "The station list I showed earlier is out of date and may have changed. Ask me to search again, and then tell me which one you mean." },
    };

  const outOfRange = (): ReferencePlan => ({
    positions: [],
    selected: false,
    problem: { code: "OUT_OF_RANGE", message: `I only showed ${n} station${n === 1 ? "" : "s"}. Which one do you mean (1${n > 1 ? `–${n}` : ""})?`, values: { shown: n } },
  });
  if (detected.kind === "all") {
    if (detected.count !== undefined && detected.count > n) return outOfRange();
    return { positions: Array.from({ length: Math.min(detected.count ?? n, 5) }, (_, i) => i + 1), selected: false };
  }
  if (detected.kind === "both") {
    if (n === 2) return { positions: [1, 2], selected: false };
    return { positions: [], selected: false, problem: { code: "AMBIGUOUS", message: `I showed ${n} stations. Which two do you mean? Tell me their numbers.`, values: { shown: n } } };
  }
  const bad = detected.positions.find((p) => p < 1 || p > n);
  if (bad !== undefined) return outOfRange();
  return { positions: detected.positions, selected: detected.selected };
}
