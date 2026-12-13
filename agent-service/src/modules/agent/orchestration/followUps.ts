/*
 * Short follow-ups to what was just shown ("what about tomorrow?", "any after 6 pm?", "and the third one?"). They carry no
 * charging word, so on their own they read as small talk; in a conversation that has something to follow up, they are not.
 * Pure functions over the message and this conversation's state.
 */
import { ALL_CHARGERS, ambiguousCharger, namedCharger } from "./intent.js";
import { isUnclear, type Meridiem, timeWindow, type TimeWindow, withoutTime } from "./timeWindow.js";
import { type Clarification, type RefState, RESULTS_MAX_AGE_MS, resolveStationRefs } from "./references.js";

/** Thanks, greetings and goodbyes stay small talk, whatever else they contain ("thanks for that"). */
const SMALL_TALK =
  /^\s*(?:ok(?:ay)?[,\s]+)?(?:thanks?|thank\s+you|thx|ty|hi|hello|hey|bye|goodbye|good\s+(?:morning|afternoon|evening|night|job)|great|nice|cool|awesome|perfect|got\s+it|how\s+are\s+you)\b/i;
const FOLLOW_UP =
  /\b(?:what\s+about|how\s+about|which\s+one|other|others|another|more|them|those|these|that\s+one|instead|only|also|next|earlier|later|today|tomorrow|tonight|morning|afternoon|evening|after|before|any|first|second|third|fourth|fifth)\b|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{4}-\d{2}-\d{2}\b/i;

export const isFollowUp = (text: string): boolean => !SMALL_TALK.test(text) && FOLLOW_UP.test(text);

export const hasContext = (s: RefState): boolean => s.lastResults.length > 0 || !!s.selectedStation || !!s.lastSlots;

const DAY = String.raw`\b(?:(?:for|on)\s+)?(today|tomorrow|tonight|\d{4}-\d{2}-\d{2})\b`;
const STATION = String.raw`\b(?:(?:at|for)\s+)?(?:(?:the\s+)?(first|second|third|fourth|fifth|other)\s+(?:one|station)|(?:the\s+)?(?:number|station|no\.?)\s*(\d))\b`;
const CHARGER =
  /\b(?:(?:on|at|for|only|just)\s+)?(?:(?:the\s+)?(?:first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:charger|plug)|(?:charger|plug)\s*(?:(?:number|no\.?)\s*|#\s*)?\d{1,2}|c\d{1,2})\b/gi;
/** What else such a message may contain. Anything more makes it a question of its own, for the model. */
const FILLER = /^(?:and|ok|okay|so|then|now|what|how|about|any|anything|show|me|slot|slots|free|one|ones|instead|at|on|for|in|only|just|same)$/;
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
/** A request worded as complete in itself ("show me slots tomorrow"): it starts clean, whatever was filtered before. */
const NEW_REQUEST =
  /^\s*(?:(?:ok|okay|so|now|please|and\s+now)[,\s]+)*(?:show|list|find|get|give|check|what\s+(?:are\s+the\s+)?(?:free\s+)?slots|which\s+slots|are\s+there|is\s+there|free\s+slots|slots)\b/i;
/** A message that carries on from the one before: what was chosen then (charger, time of day) still holds. */
export const CONTINUES = /^\s*(?:(?:ok|okay|so|then)[,\s]+)?(?:(?:what|how)\s+about|and)\b|\b(?:same\s+charger|instead)\b/i;

/** Whether a short message about slots carries the earlier charger and time of day, rather than starting a new request. */
export const keepsFilters = (text: string): boolean => CONTINUES.test(text) || !NEW_REQUEST.test(text);

export interface SlotFollowUp {
  /** "today", "tomorrow" or YYYY-MM-DD, when the message names a day. */
  date?: string;
  /** The station, when the message names one: a number in the latest list, or "other". */
  station?: number | "other";
}

/** A message that only changes the day, time, charger or station of the slots last asked about; null for anything else. */
export function slotFollowUp(text: string): SlotFollowUp | null {
  const day = new RegExp(DAY, "i").exec(text)?.[1]?.toLowerCase();
  const s = new RegExp(STATION, "i").exec(text);
  const station = s?.[1] ? (s[1].toLowerCase() === "other" ? "other" : ORDINAL[s[1].toLowerCase()]) : s?.[2] ? Number(s[2]) : undefined;
  const asksSomething = !!day || station !== undefined || timeWindow(text) !== undefined || namedCharger(text) !== undefined || ambiguousCharger(text) !== undefined || ALL_CHARGERS.test(text);
  if (!asksSomething) return null;
  const rest = withoutTime(text)
    .replace(new RegExp(DAY, "gi"), " ")
    .replace(new RegExp(STATION, "gi"), " ")
    .replace(new RegExp(ALL_CHARGERS.source, "gi"), " ")
    .replace(CHARGER, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!rest.every((w) => FILLER.test(w))) return null;
  return { ...(day ? { date: day === "tonight" ? "today" : day } : {}), ...(station !== undefined ? { station } : {}) };
}

export type FollowUpPlan = { stationId: string; name: string; date: string } | { clarification: Clarification } | null;

const ask = (n: number): FollowUpPlan => ({
  clarification: { code: "AMBIGUOUS", message: `Which station do you mean? Tell me its number from the list (1–${n}), or select one on the map.`, values: { shown: n } },
});

/**
 * Which slots a follow-up asks for. With slots shown recently, the station and day not named are theirs. Without, a follow-up
 * that names only a day or a time has no station to go to unless there is just one, so the driver is asked. Null: leave it to
 * the normal handling.
 */
export function planSlotFollowUp(f: SlotFollowUp, state: RefState, now: Date): FollowUpPlan {
  const last = state.lastSlots && now.getTime() - state.lastSlots.at.getTime() <= RESULTS_MAX_AGE_MS ? state.lastSlots : undefined;
  const n = state.lastResults.length;
  const date = f.date ?? last?.date;
  if (f.station === "other") {
    const others = state.lastResults.filter((r) => r.stationId !== last?.stationId);
    if (last && n === 2 && others.length === 1) return { stationId: others[0]!.stationId, name: others[0]!.name, date: date! };
    return n ? ask(n) : null;
  }
  if (f.station !== undefined) {
    // With no slots shown, naming a station could mean availability as well as slots: the model reads it.
    if (!last) return null;
    const r = resolveStationRefs([f.station], state, now);
    return r.ok ? { ...r.stations[0]!, date: date! } : { clarification: r.clarification };
  }
  if (last) return { stationId: last.stationId, name: last.name, date: date! };
  if (n === 1 && date) return { ...state.lastResults[0]!, date };
  return n > 1 ? ask(n) : null;
}

/* ---------- the answer to "am or pm?" or "a charger or your car?" ---------- */

export type SlotAnswer = { station: number } | { charger: number | "car" | "all" } | { meridiem: Meridiem } | { time: TimeWindow | "all" };

const BARE_STATION = /^\s*(?:(?:at|the|number|station|no\.?)\s+)*(first|second|third|fourth|fifth|[1-9])(?:\s+(?:one|station))?(?:\s+please)?\W*$/i;
const BARE_MERIDIEM = /^\s*(?:(?:i\s+mean(?:t)?|at)\s+)?(?:\d{1,2}(?::\d{2})?\s*)?(a\.?m\.?|p\.?m\.?)(?:\s+please)?\W*$/i;
const BARE_PERIOD = /^\s*(?:(?:i\s+mean(?:t)?\s+)?(?:in\s+the\s+)?)(morning|afternoon|evening|night)(?:\s+please)?\W*$/i;
/** A charger-or-car answer with nothing else in it: what a late answer must look like ("what car am I using?" is not one). */
const BARE_CHARGER =
  /^\s*(?:(?:i\s+mean(?:t)?|it'?s|the|a|just|only)\s+)*(?:(?:charger|plug)(?:\s*c?\d{1,2})?|c\d{1,2}\s+(?:charger|plug)|(?:my\s+)?(?:car|vehicle)|all\s+(?:the\s+)?(?:chargers|plugs))(?:\s+please)?\W*$/i;
/** A question about the driver's car ("what car am I using?") asks for something; it does not answer "a charger or your car?". */
const ASKS_ABOUT_CAR =
  /\b(?:what|which)(?:'s|\s+is)?\s+(?:(?:kind|type|model)\s+of\s+)?(?:car|vehicle)\b|^\s*(?:(?:and|so|ok|okay)[,\s]+)*(?:what(?!\s+about)|which|is|are|does|do|did|have|has|tell\s+me|show\s+me\s+my)\b.*\b(?:car|vehicle)\b/i;
const ANSWER_FILLER = /^(?:i|mean|meant|please|the|slots?|and|ok|okay|yes|make|it|then|show|me)$/;

/**
 * What a reply to the question says, or null when it is not an answer to it (the message is then read as any other).
 * `late`: other messages came after the question, so only a bare answer counts.
 */
export function slotAnswer(text: string, question: { ask: "charger" | "meridiem" | "vague" | "station"; charger?: number }, late = false): SlotAnswer | null {
  if (question.ask === "station") {
    const said = BARE_STATION.exec(text)?.[1]?.toLowerCase();
    return said ? { station: ORDINAL[said] ?? Number(said) } : null;
  }
  if (question.ask === "charger") {
    if (text.trim().split(/\s+/).length > 8 || (late && !BARE_CHARGER.test(text)) || ASKS_ABOUT_CAR.test(text)) return null;
    if (ALL_CHARGERS.test(text)) return { charger: "all" };
    if (/\b(?:car|vehicle|citro[eë]n)\b/i.test(text)) return { charger: "car" };
    const n = namedCharger(text) ?? (/\b(?:charger|plug)\b/i.test(text) ? question.charger : undefined);
    return n === undefined ? null : { charger: n };
  }
  if (question.ask === "meridiem") {
    const half = BARE_MERIDIEM.exec(text)?.[1];
    if (half) return { meridiem: half[0]!.toLowerCase() === "a" ? "am" : "pm" };
    const period = BARE_PERIOD.exec(text)?.[1]?.toLowerCase();
    if (period) return { meridiem: period === "morning" ? "am" : "pm" };
  }
  const said = timeWindow(text) ?? (BARE_PERIOD.test(text) ? timeWindow(`in the ${BARE_PERIOD.exec(text)![1]}`) : undefined);
  if (said === undefined || isUnclear(said)) return null;
  const rest = withoutTime(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return rest.every((w) => ANSWER_FILLER.test(w)) ? { time: said } : null;
}
