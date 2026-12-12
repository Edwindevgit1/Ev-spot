/*
 * Short follow-ups to what was just shown ("what about tomorrow?", "any after 6 pm?", "and the third one?"). They carry no
 * charging word, so on their own they read as small talk; in a conversation that has something to follow up, they are not.
 * Pure functions over the message and this conversation's state.
 */
import { type Clarification, type RefState, RESULTS_MAX_AGE_MS, resolveStationRefs } from "./references.js";

/** Thanks, greetings and goodbyes stay small talk, whatever else they contain ("thanks for that"). */
const SMALL_TALK =
  /^\s*(?:ok(?:ay)?[,\s]+)?(?:thanks?|thank\s+you|thx|ty|hi|hello|hey|bye|goodbye|good\s+(?:morning|afternoon|evening|night|job)|great|nice|cool|awesome|perfect|got\s+it|how\s+are\s+you)\b/i;
const FOLLOW_UP =
  /\b(?:what\s+about|how\s+about|which\s+one|other|others|another|more|them|those|these|that\s+one|instead|only|also|next|earlier|later|today|tomorrow|tonight|morning|afternoon|evening|after|before|any|first|second|third|fourth|fifth)\b|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{4}-\d{2}-\d{2}\b/i;

export const isFollowUp = (text: string): boolean => !SMALL_TALK.test(text) && FOLLOW_UP.test(text);

export const hasContext = (s: RefState): boolean => s.lastResults.length > 0 || !!s.selectedStation || !!s.lastSlots;

const DAY = String.raw`(?:(?:for|on)\s+)?(today|tomorrow|tonight|\d{4}-\d{2}-\d{2})`;
const TIME = String.raw`((?:after|before|around|at)\s+\d{1,2}(?::\d{2})?(?:\s*(?:am|pm))?|(?:in\s+the\s+)?(?:morning|afternoon|evening))`;
const STATION = String.raw`(?:(?:at|for)\s+)?(?:(?:the\s+)?(first|second|third|fourth|fifth|other)\s+(?:one|station)|(?:the\s+)?(?:number|station|no\.?)\s*(\d))`;
const PART = String.raw`(?:${DAY}|${TIME}|${STATION}|slots?|free|ones?)`;
const SLOT_FOLLOW_UP = new RegExp(String.raw`^\s*(?:(?:and|ok|okay|so|then|now)[,\s]+)?(?:(?:what|how)\s+about\s+|any(?:thing)?\s+|show\s+(?:me\s+)?)?(?:${PART}[\s,]*)+[?.!]*\s*$`, "i");
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };

export interface SlotFollowUp {
  /** "today", "tomorrow" or YYYY-MM-DD, when the message names a day. */
  date?: string;
  /** The message names a time of day. Slots are not filtered by it: every free slot of the day is shown. */
  time: boolean;
  /** The station, when the message names one: a number in the latest list, or "other". */
  station?: number | "other";
}

/** A message that only changes the day, the time or the station of the slots last asked about; null for anything else. */
export function slotFollowUp(text: string): SlotFollowUp | null {
  if (!SLOT_FOLLOW_UP.test(text)) return null;
  const day = new RegExp(DAY, "i").exec(text)?.[1]?.toLowerCase();
  const time = new RegExp(TIME, "i").test(text);
  const s = new RegExp(STATION, "i").exec(text);
  const station = s?.[1] ? (s[1].toLowerCase() === "other" ? "other" : ORDINAL[s[1].toLowerCase()]) : s?.[2] ? Number(s[2]) : undefined;
  if (!day && !time && station === undefined) return null;
  return { time, ...(day ? { date: day === "tonight" ? "today" : day } : {}), ...(station !== undefined ? { station } : {}) };
}

export type FollowUpPlan = { stationId: string; name: string; date: string; time: boolean } | { clarification: Clarification } | null;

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
    if (last && n === 2 && others.length === 1) return { stationId: others[0]!.stationId, name: others[0]!.name, date: date!, time: f.time };
    return n ? ask(n) : null;
  }
  if (f.station !== undefined) {
    // With no slots shown, naming a station could mean availability as well as slots: the model reads it.
    if (!last) return null;
    const r = resolveStationRefs([f.station], state, now);
    return r.ok ? { ...r.stations[0]!, date: date!, time: f.time } : { clarification: r.clarification };
  }
  if (last) return { stationId: last.stationId, name: last.name, date: date!, time: f.time };
  if (n === 1 && date) return { ...state.lastResults[0]!, date, time: f.time };
  return n > 1 ? ask(n) : null;
}
