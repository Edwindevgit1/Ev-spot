/*
 * The model's own wording. Facts never come from it: every price, distance, power, time, availability, booking or payment
 * statement a driver sees is built from structured tool results (replies.ts, cards.ts). The model may add one short,
 * fact-free sentence (a greeting, "here's what I found"). This check rejects any sentence that carries, or could carry, a
 * fact: digits, units, currency, a station's name, or words about availability, prices, distance, speed, time, slots,
 * bookings or payments. A rejected sentence is dropped and the fixed-wording reply is used instead.
 *
 * This is deliberately one-sided: it never has to decide whether a claim is true, only whether the text makes one.
 */

export type GuardResult = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Internal details that must never reach a driver: tool names, argument names, code-like identifiers, and words about the
 * implementation. Ordinary explanations ("EV Spot uses the owner's status", "select your car on the map", "this car
 * model") do not match.
 */
const INTERNAL_WORDS =
  /\b(tools?|functions?|schemas?|arguments?|params?|parameters?|json|apis?|endpoints?|payloads?|database|mongo\w*|ollama|llm|system prompt|prompts?|tokens?|ids?|null|undefined|enum)\b/i;
// snake_case, camelCase (two or more lower-case letters first, so units such as kW and kWh are not identifiers), calls, ids.
const IDENTIFIER = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b|\b[a-z]{2,}[A-Z][A-Za-z0-9]*\b|\b[a-z_]{2,}\(|=>|\b[a-f0-9]{24}\b/;

/** The internal detail found in a piece of text meant for a driver, or null. */
export function internalDetail(text: string): string | null {
  const id = text.match(IDENTIFIER);
  if (id) return id[0];
  const w = text.match(INTERNAL_WORDS);
  return w ? w[0] : null;
}

export const MAX_MODEL_SENTENCE_CHARS = 240;

const CLAIM_WORDS = [
  // availability and status
  "available",
  "availability",
  "unavailable",
  "free",
  "busy",
  "occupied",
  "offline",
  "online",
  "open",
  "closed",
  "vacant",
  "queue",
  "waiting",
  "in use",
  // price
  "price",
  "prices",
  "cost",
  "costs",
  "cheap",
  "cheaper",
  "cheapest",
  "expensive",
  "tariff",
  "rate",
  "fee",
  "rupee",
  "rupees",
  "rs",
  "inr",
  "paise",
  // distance and travel
  "near",
  "nearer",
  "nearest",
  "nearby",
  "close",
  "closer",
  "closest",
  "far",
  "distance",
  "away",
  "drive",
  "km",
  "kilometre",
  "kilometer",
  "mile",
  "miles",
  // power and speed
  "fast",
  "faster",
  "fastest",
  "slow",
  "slower",
  "speed",
  "power",
  "kw",
  "kwh",
  "rapid",
  // time and slots
  "slot",
  "slots",
  "minute",
  "minutes",
  "min",
  "hour",
  "hours",
  "am",
  "pm",
  "morning",
  "afternoon",
  "evening",
  "tonight",
  "today",
  "tomorrow",
  "noon",
  // bookings and payments
  "book",
  "booked",
  "booking",
  "bookings",
  "reserve",
  "reserved",
  "reservation",
  "confirm",
  "confirmed",
  "confirmation",
  "pending",
  "approved",
  "pay",
  "paid",
  "payment",
  "wallet",
  "charged",
  "refund",
  "refunded",
  "cancel",
  "cancelled",
  "deducted",
  // payment and charging status of a session: only the app's own wording, built from EV Spot's record, may say these
  "owe",
  "settle",
  "settled",
  "squared",
  "ready",
  "done",
  "all set",
  "succeeded",
  "success",
  "owed",
  "due",
  "outstanding",
  "unpaid",
  "processing",
  "written off",
  "write-off",
  "delivered",
  "estimate",
  "estimated",
  "finished",
  "completed",
  "complete",
  "successful",
  "went through",
  "gone through",
  // compatibility: it is per station and connector, which only the app's tool-derived wording may state (never "your car works
  // with our stations" in general)
  "compatible",
  "incompatible",
  "compatibility",
  "supported",
  "supports",
  "works with",
  "work with",
  "fits",
  "fitting",
  // walk-in requests: only the app's fixed wording may say what state one is in (never accepted, allocated or started)
  "walk-in",
  "walk-ins",
  "walkin",
  "walk in",
  "accepted",
  "accept",
  "allocated",
  "allocation",
  "assigned",
  "started",
  "approve",
  "approves",
  "reject",
  "rejected",
  // rankings
  "best",
  "better",
  "worst",
  "top",
  "first",
  "second",
  "third",
  "recommend",
  "recommended",
];
const CLAIM = new RegExp(`(^|[^a-z])(${CLAIM_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|")})([^a-z]|$)`, "i");

export function guardModelSentence(raw: string, stationNames: string[]): GuardResult {
  const text = raw
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "");
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > MAX_MODEL_SENTENCE_CHARS) return { ok: false, reason: "too_long" };
  if (/[*#|`<>{}[\]]|^\s*[-•]\s/.test(text)) return { ok: false, reason: "formatting" };
  if (/https?:|www\./i.test(text)) return { ok: false, reason: "link" };
  if (internalDetail(text)) return { ok: false, reason: "internal_detail" };
  if (/\d/.test(text)) return { ok: false, reason: "number" };
  if (/[₹$€£%]/.test(text)) return { ok: false, reason: "currency_or_unit" };
  const claim = CLAIM.exec(text);
  if (claim) return { ok: false, reason: `claim:${claim[2]!.toLowerCase()}` };
  const lower = text.toLowerCase();
  // Names come from card rows, and some rows have none: ignore anything that is not a usable name.
  const named = stationNames.find((n) => typeof n === "string" && n.trim().length >= 3 && lower.includes(n.trim().toLowerCase()));
  if (named) return { ok: false, reason: "station_name" };
  return { ok: true, text };
}
