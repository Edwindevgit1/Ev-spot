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

/* ---------- questions about the driver's own payment and charging status ---------- */

/** What the driver asks about when it is the status of a session. */
export interface SessionStatusQuestion {
  /** Only bookings or only walk-ins, when the message says so. */
  kind?: "booking" | "walk-in";
  /** About payment, amount, charging or energy in particular (not just "my booking status"). */
  specific: boolean;
}

/** Asking to DO something (pay, retry, correct, write off, start, stop): never a status question, whatever else the message says. */
const ASKS_TO_ACT =
  /^\s*(?:please\s+)?(?:pay|repay|retry|re-?try|start|stop|finish|end|begin|correct|fix|change|edit|update(?!s?\s+(?:on|about|me)\b)|write|refund|cancel|approve|accept|reject|settle|charge|deduct|debit|clear|waive|mark)\b|\b(?:can|could|will|would|may|shall)\s+(?:you|u)\s+(?:please\s+)?(?:pay|repay|retry|start|stop|finish|end|correct|fix|change|edit|write|refund|cancel|approve|accept|reject|settle|charge|deduct|debit|clear|waive|mark)\b|\b(?:pay|charge|deduct|debit|refund)\s+(?:it|this|that|for|my|the|me)\b(?!.*\b(?:status|gone|went|through)\b)|\bi\s+(?:want|need|would like|wanna)\s+(?:you\s+)?to\s+(?:pay|retry|start|stop|finish|correct|write|refund|cancel)\b/i;
const PAYMENT_STATUS = [
  /\b(?:payment|pay|paid)\b.*\b(?:go(?:ne)?|went|through|done|succe\w+|complete\w*|received|status|pending|processing|ok|worked|fail\w*|show\w*|say\w*)\b/i,
  /\b(?:did|have|has|am|was|is)\s+(?:i|my|it|the)\b.*\b(?:paid|pay|payment)\b/i,
  /\b(?:how much|what)\b.*\b(?:owe|owed|due|outstanding|pending|payable|unpaid)\b|\bhow much\b.*\b(?:left|remaining|still)\b.*\b(?:pay|paid)\b/i,
  /\b(?:amount|money|bill|dues?|balance)\s+(?:is\s+|was\s+)?(?:due|owed|pending|outstanding|remaining|left)\b|\bmy (?:bill|dues?)\b|\boutstanding\b/i,
  /\bwritten[- ]?off\b|\b(?:why|what)\b.*\bwrite[- ]?off\b/i,
  /\b(?:do|will|did)\s+i\s+(?:still\s+)?(?:need|have|got)\s+to\s+pay\b|\bany(?:thing)?\s+(?:left|more|pending)\s+to\s+pay\b|\bhave\s+i\s+been\s+billed\b|\b(?:am|is)\s+(?:i|my\s+\w+)\s+(?:all\s+)?(?:settled|squared|clear)\b|\bsettle[d]?\s+up\b/i,
];
const CHARGING_STATUS = [
  /\b(?:has|have|did|is|was|does|do)\b.*\b(?:charging|my charge|the charge|session)\b.*\b(?:start\w*|begin|begun|finish\w*|done|complete\w*|end\w*|stop\w*|running|on)\b/i,
  /\b(?:charge|charging|battery|soc|start|starting|target)\s+(?:level|percent\w*|percentage|soc)\b|\bstate of charge\b|\bsoc\b/i,
  /\bhow much\b.*\b(?:energy|power|kwh|electricity|charge)\b.*\b(?:deliver\w*|given|used|consumed|got|received|charged|dispensed)\b|\b(?:delivered|consumed)\b.*\b(?:energy|kwh)\b|\bestimated\b.*\b(?:energy|kwh)\b/i,
];
const GENERIC_STATUS = [
  // Only the driver's own session ("my booking"), and not its fee, price, rules or slots ("what is the booking fee").
  /\b(?:check|show|what(?:'s| is)|any (?:update|news)|status|update)\b.*\b(?:my|latest|last|current|recent)\s+(?:booking|walk[- ]?in|session|charging session|reservation)s?\b(?!\s+(?:fees?|prices?|costs?|charges?|polic\w+|slots?|times?|hours?|rules?))/i,
  /\b(?:booking|walk[- ]?in|session|reservation)s?\b.*\bstatus\b/i,
];

/**
 * Natural variations of the same questions (Phase 7c follow-up). Kept apart from the core patterns above because they are looser:
 * they only apply when the message is plainly about an existing session, never when it asks for a new booking or walk-in, asks how to
 * do something, or is a station search ("find ... where my car is ready"). Each still reads, never acts: ASKS_TO_ACT is checked first.
 */
const OWN = String.raw`(?:my|the|our|this|that)`;
const THING = String.raw`(?:car|vehicle|ev|battery|charge|charging|session|walk[- ]?in|booking|reservation)`;
const EXTENDED_PAYMENT = [
  // "Is my booking paid?", "Is it paid for?", "Has the walk-in been paid for?"
  /\b(?:is|was|has|have|are)\b.*\b(?:paid|settled|cleared|billed)\b/i,
  // "Do I owe anything?", "Is there a balance on my walk-in?", "Any dues?", "What's pending on my walk-in?"
  /\bdo i (?:still )?owe\b|\bany(?:thing)? (?:dues?|balance|outstanding)\b|\b(?:balance|amount) (?:on|for|of) (?:my|the)\b|\bwhat(?:'s| is) (?:still )?(?:pending|due|owed|outstanding)\b/i,
  // "What is the station waiting on from me?", "Is anything pending from my side?", "What do I still need to pay?"
  /\b(?:anything|something|what)\b.*\b(?:waiting|pending|outstanding|needed|expected)\b.*\b(?:from me|from my side|on me)\b|\bwaiting (?:on|for) (?:me|my payment)\b|\bwhat (?:do|should) i (?:still )?(?:need|have) to pay\b|\bstill (?:need|have) to pay\b/i,
  // "How much am I supposed to pay for the energy?"
  /\bhow much\b(?!.*\b(?:per|kwh|rate|tariff|price|cost)\b).*\b(?:supposed to|have to|need to|must|do i|am i to) pay\b/i,
  // "How much was I billed?", "How much was I charged for the walk-in?" (not a price per kWh)
  /\bhow much\b(?!.*\b(?:per|kwh|rate|tariff|price|cost)\b).*\b(?:billed|bill)\b|\bhow much\b(?!.*\b(?:per|kwh|rate|tariff|price|cost)\b).*\bcharged\b.*\b(?:for|on)\b.*\b(?:walk[- ]?in|booking|session|charging|energy)\b/i,
  // "Was I charged for the energy?"
  /\b(?:was|have) i (?:been )?charged for (?:the )?(?:energy|charging|session|walk[- ]?in|booking)\b/i,
];
const EXTENDED_CHARGING = [
  // "Is my car ready to go?", "Is my car getting power right now?", "Is my car still charging?", "Is my battery full?", "Is it done charging?"
  new RegExp(
    String.raw`\b(?:is|are|has|have|does|did)\b.*\b${OWN}\s+${THING}\b.*\b(?:(?:get|getting|gets|got|receiv\w*|draw\w*|tak\w*)\s+(?:any\s+)?(?:power|charge|juice|energy)|ready|finished|full|fully|charged|complete\w*|(?:still\s+)?charging|plugged\s+in|in progress|ongoing|underway|going|running)\b`,
    "i",
  ),
  /\b(?:is|are)\s+(?:it|charging)\s+(?:still\s+)?(?:charging|going|running|done|finished|complete\w*|in progress|ongoing|underway|on)\b/i,
  // "Did the owner start my charging?", "Has the station begun charging me?", "Has charging ended?"
  /\b(?:did|has|have|is|was)\b.*\b(?:start\w*|begin|begun|finish\w*|end\w*|stop\w*)\b.*\b(?:my\s+)?(?:charging|charge|session)\b/i,
  // "How long until my car is full?", "How much charging is left?" (answered with what is recorded: there is no live progress)
  /\bhow long\b.*\b(?:until|till|left|remaining|more)\b.*\b(?:car|vehicle|battery|charge|charging|session|full|done|finished|ready)\b|\bhow much (?:charging|time) (?:is )?(?:left|remaining)\b/i,
  // "What percentage is my battery at now?", "What is my battery at?", "What's my charge at?"
  /\b(?:percent\w*|%)\b.*\b(?:battery|car|charge)\b|\b(?:battery|charge)\b.*\b(?:percent\w*|%)\b|\bwhat(?:'s| is) my (?:battery|charge) (?:at|now)\b/i,
  // "How many kWh did I get?", "How many units so far?", "What was the energy estimate?", "How many kWh is the estimate?"
  /\bhow many\s+(?:kwh|units)\b|\b(?:energy|kwh)\s+(?:estimate|delivered|so far|used)\b|\bestimate\w*\b.*\b(?:energy|kwh)\b|\b(?:energy|kwh)\b.*\bestimate\w*\b|\bwhat\b.*\b(?:start|target)\b.*\b(?:level|percent\w*|soc|%)\b/i,
];
const EXTENDED_GENERIC = [
  // "How's my walk-in going?", "Where are things with my booking?", "What's going on with my session?", "Any news on my walk-in?"
  new RegExp(
    String.raw`\bhow(?:'s| is)\b.*\b${OWN}\s+(?:booking|walk[- ]?in|session|reservation|charging)\b|\bwhere (?:are|is)\b.*\b(?:things|it)\b.*\b${OWN}\s+(?:booking|walk[- ]?in|session|reservation)\b|\bwhat(?:'s| is) (?:going on|happening)\b.*\b${OWN}\s+(?:booking|walk[- ]?in|session|reservation|charging)\b`,
    "i",
  ),
];
/** A request for a new booking or walk-in, or a how-to: not a question about an existing session. */
const NEW_REQUEST =
  /\b(?:make|create|place|book|reserve|request|open|new|another|want to|wanna|like to|need to|let me|how (?:do|can|should|would|to) (?:i|you)?|where (?:do|can) i|can i|could i|should i|is it possible)\b.*\b(?:book\w*|reserve\w*|reservation|walk[- ]?in|slot)\b|\bhow (?:do|can|should|would) (?:i|you)\b/i;

/** Whether the message asks for the status of the driver's own payment or charging, and which kind. Deterministic. */
export function sessionStatusQuestion(text: string): SessionStatusQuestion | null {
  // "How much am I supposed to pay for the energy?" asks; it does not tell the agent to pay.
  if (ASKS_TO_ACT.test(text) && !/\bhow much\b.*\b(?:supposed to|have to|need to|must|do i|am i to) pay\b/i.test(text)) return null;
  const core = [...PAYMENT_STATUS, ...CHARGING_STATUS].some((re) => re.test(text));
  // The looser variations never apply to a new request, a how-to, or a station search (those keep their usual handling).
  const looser = !NEW_REQUEST.test(text) && !SEARCH_INTENT.test(text);
  const extended = !core && looser && [...EXTENDED_PAYMENT, ...EXTENDED_CHARGING].some((re) => re.test(text));
  const specific = core || extended;
  const generic = !specific && !NEW_REQUEST.test(text) && (looser ? [...GENERIC_STATUS, ...EXTENDED_GENERIC] : GENERIC_STATUS).some((re) => re.test(text));
  if (!specific && !generic) return null;
  const walkIn = /\bwalk[- ]?ins?\b/i.test(text);
  const booking = /\b(?:booking|bookings|booked|reservation)\b/i.test(text);
  return { specific, ...(walkIn && !booking ? { kind: "walk-in" as const } : booking && !walkIn ? { kind: "booking" as const } : {}) };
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

/** "book it", "yes, book this slot": a typed answer that asks for a booking. With no request open there is nothing it answers. */
export function isBookReply(text: string): boolean {
  return /\bbook\b/i.test(text) && isDecisionReply(text);
}

/* ---------- questions about cancelling a walk-in ---------- */

/**
 * "Can I cancel an existing walk-in?", "How do I cancel my walk-in?", "Can you cancel the walk-in?". The whole message
 * must be that question: one that also asks for something else keeps its usual handling.
 */
const WALK_IN_CANCEL_QUESTION =
  /^\s*(?:(?:can|could|may) (?:i|you)|how (?:do|can) i|is it possible to|am i able to)\s+(?:please\s+|still\s+)?cancel\s+(?:(?:my|the|an?|this|that)\s+)?(?:(?:existing|current|pending|active)\s+)?walk[- ]?in(?:\s+request)?\s*[?.!]*\s*$/i;

export function isWalkInCancelQuestion(text: string): boolean {
  return WALK_IN_CANCEL_QUESTION.test(text);
}

/* ---------- requests to pay, refund, cancel, control charging or use the wallet ---------- */

/** Something the driver asks to have done (or how to do) that the assistant cannot do. Each has its own fixed wording. */
export type ActionRequest = "pay" | "refund" | "cancel_booking" | "cancel_walk_in" | "start_charging" | "stop_charging" | "wallet";

/** How such a message begins: the verb itself, or a polite or "how do I" form of it. Anchored, so "how much do I pay" is not one. */
const ASKING = String.raw`^\s*(?:(?:hey|hi|ok|okay|so|now|and|also)[,!\s]+)*(?:(?:please|pls|plz|kindly|just)\s+)?(?:(?:(?:can|could|will|would|may|shall)\s+(?:you|u|i)|how\s+(?:do|can|should|would)\s+i|i\s+(?:want|need|wanna|would\s+like|'?d\s+like)(?:\s+(?:you\s+)?to)?|let\s+me|is\s+it\s+possible\s+to|help\s+me(?:\s+to)?)\s+)?(?:(?:please|pls|plz|kindly|just|still)\s+)?`;
const CHARGE_OBJECT = String.raw`(?:(?:my|the|this|a|an)\s+)?(?:(?:car|ev|vehicle)(?:'s)?\s+)?(?:charging|charge|charger|session)\b`;
const asking = (rest: string): RegExp => new RegExp(ASKING + rest, "i");

/** Tried in order: the first that matches names the request. */
const ACTION_REQUESTS: [ActionRequest, RegExp][] = [
  ["cancel_walk_in", asking(String.raw`cancel\b.*\bwalk[- ]?ins?\b`)],
  ["cancel_booking", asking(String.raw`cancel\b.*\b(?:booking|bookings|reservation|slot)\b`)],
  ["stop_charging", asking(String.raw`(?:stop|end|finish|terminate|cancel|disconnect)\s+${CHARGE_OBJECT}`)],
  ["start_charging", asking(String.raw`(?:start|begin|initiate|resume|activate)\s+(?:(?:charging|to\s+charge)\b|${CHARGE_OBJECT})`)],
  ["refund", asking(String.raw`(?:refund\b|(?:get|have|claim|request|give\s+me|send\s+me)\b.*\brefund\b|(?:a\s+)?refund\b)`)],
  [
    "wallet",
    asking(String.raw`(?:(?:add|load|put|deposit|withdraw|transfer)\b.*(?:\b(?:money|funds|wallet|balance|rupees?|rs)\b|₹)|(?:top[- ]?up|recharge)\b.*\b(?:wallet|balance)\b|(?:top[- ]?up)\b)`),
  ],
  [
    "wallet",
    /^\s*(?:(?:what(?:'s| is)|show(?: me)?|check|tell me|how much(?: (?:money|balance))?(?: is| do i have)?(?: in)?)\s+)(?:(?:is\s+)?(?:in\s+)?(?:my|the)\s+)?wallet(?:\s+balance)?\b|^\s*(?:my\s+)?wallet(?:\s+balance)?\s*\??\s*$/i,
  ],
  ["pay", asking(String.raw`(?:pay|repay|make\s+(?:a|the|my)\s+payment|settle\s+(?:my|the|this)\s+(?:bill|dues?|payment|amount|balance))\b`)],
];

/**
 * Whether the driver is asking for something only the app's own screens (or the station) can do. Deterministic, before any
 * model call: asked such a thing, the model has answered with an unrelated lookup. Never a status question (those are
 * read first), never a booking request (slots are shown for those), and not a message that also asks for a station search.
 */
export function actionRequest(text: string): ActionRequest | null {
  if (SEARCH_INTENT.test(text)) return null;
  return ACTION_REQUESTS.find(([, re]) => re.test(text))?.[0] ?? null;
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
  /** "the other one": the one of two that was not being talked about. */
  | { kind: "other" }
  /** "that one", "is it free": a single unnamed station. */
  | { kind: "pronoun" };

const ORDINALS: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5 };
const COUNTS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, "2": 2, "3": 3, "4": 4, "5": 5 };
/** A message that asks for a new search: references in it may mean the new list, so they are left to the normal checks. */
const SEARCH_INTENT = /\b(find|search|look for|nearest|nearby|near me|closest|cheapest|fastest|around here|within \d)/i;

/* ---------- chargers named in the message ---------- */

/** For station references only: anything that looks like a charger's number is not a station's. */
const CHARGER_MENTION = /\b(?:c\s?|(?:charger|plug)\s*(?:(?:number|no\.?)\s*|#\s*)?)(\d{1,2})\b(?!\s*(?:kw|km))/gi;
const CHARGER_ORDINAL = /\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:charger|plug)\b/gi;
/*
 * What names a charger to filter by. Several cars are called C3 or C5, so a bare "C3" is a charger only where the words
 * around it say so: "on C2", "only C2", "C2 only", "what about C2". "my Citroen C3" is the car. "C2" alone or "for C2"
 * could be either: the driver is asked (ambiguousCharger).
 */
const CHARGER_WORD = /\b(?:charger|plug)\s*(?:(?:number|no\.?)\s*|#\s*)?(\d{1,2})\b(?!\s*(?:kw|km))/gi;
const C_AFTER = /\b(?:on|at|only|just|about|charger|plug|use)\s+c(\d{1,2})\b/gi;
const C_BEFORE = /\bc(\d{1,2})\s+(?:only|slots?|charger|instead)\b/gi;
const C_PAIR = /\bc(\d{1,2})\s*(?:,|\/|&|\bor\b|\band\b)\s*c(\d{1,2})\b/gi;
const CAR_BEFORE = /(?:citro[eë]n|\bcar\s+is|[eë]-)\s*$/i;
const CAR_AFTER = /^\s*(?:aircross|picasso|hatchback|suv)\b/i;

/** The one charger the message names, or undefined when it names none or several. C1 is 1. */
export function namedCharger(text: string): number | undefined {
  const named = new Set<number>();
  for (const m of text.matchAll(CHARGER_WORD)) named.add(Number(m[1]));
  for (const m of text.matchAll(CHARGER_ORDINAL)) named.add(ORDINALS[m[1]!.toLowerCase()]!);
  for (const re of [C_AFTER, C_BEFORE]) {
    for (const m of text.matchAll(re)) {
      const at = m.index + m[0].toLowerCase().indexOf(`c${m[1]}`);
      if (CAR_BEFORE.test(text.slice(0, at)) || CAR_AFTER.test(text.slice(at + m[1]!.length + 1))) continue;
      named.add(Number(m[1]));
    }
  }
  // "C1 or C2": two chargers, so neither is the filter.
  if (named.size) for (const m of text.matchAll(C_PAIR)) named.add(Number(m[1])).add(Number(m[2]));
  const [only] = named;
  return named.size === 1 && only! >= 1 && only! <= 21 ? only : undefined;
}

/** Whether the only thing that makes a "C2" a charger is the word "about" before it ("what about C2?"). */
export function namedOnlyByAbout(text: string): boolean {
  return namedCharger(text) !== undefined && namedCharger(text.replace(/\babout\s+(?=c\d)/gi, "")) === undefined;
}

/** Words that make a following "C3" the driver's car, and words after it that do. */
const OWN_CAR = /(?:\b(?:my|a|an|drive|drives|driving|own|have|got)|citro[eë]n|\bcar\s+is|[eë]-)\s*$/i;

/** The number of a "C2" that could be a charger or a car, when nothing in the message says which. */
export function ambiguousCharger(text: string): number | undefined {
  if (namedCharger(text) !== undefined || /citro[eë]n/i.test(text) || [...text.matchAll(C_PAIR)].length) return undefined;
  const unsure = new Set<number>();
  for (const m of text.matchAll(/\bc(\d{1,2})\b/gi)) {
    if (!OWN_CAR.test(text.slice(0, m.index)) && !CAR_AFTER.test(text.slice(m.index + m[0].length))) unsure.add(Number(m[1]));
  }
  const [only] = unsure;
  return unsure.size === 1 && only! >= 1 && only! <= 21 ? only : undefined;
}

/** "all chargers", "any charger": the driver drops the charger chosen earlier. */
export const ALL_CHARGERS = /\b(?:all|any|every)\s+(?:of\s+the\s+)?(?:chargers?|plugs?)\b/i;

/* ---------- questions about how paying works ---------- */

const PAY_METHOD =
  /\b(?:upi|g[- ]?pay|google\s+pay|phone\s?pe|paytm|bhim|net[- ]?banking|(?:credit|debit)\s+cards?|(?:by|with|using|via)\s+(?:a\s+|my\s+)?(?:card|cash)|(?:accept|take|support)s?\s+(?:cards?|cash)|(?:cards?|cash)\s+(?:accepted|supported|allowed)|payment\s+(?:method|mode|option|type)s?|ways?\s+(?:to|of)\s+pay(?:ing)?)\b/i;
const METHOD_FOLLOW_UP =
  /^\s*(?:and|or|what\s+about|how\s+about)\s+(?:(?:by|with|using|via)\s+)?(?:a\s+|my\s+)?(?:upi|cards?|cash|credit\s+cards?|debit\s+cards?|net[- ]?banking|g[- ]?pay|google\s+pay|phone\s?pe|paytm)\s*[?.!]*\s*$/i;
/** Asked as a question, about paying in general or by the driver themselves: not the assistant being told to pay. */
const ASKS_HOW =
  /^\s*(?:(?:hey|hi|ok|okay|so|and|also)[,!\s]+)*(?:can\s+(?:i|we)|could\s+i|may\s+i|do(?:es)?\s+(?!(?:it|this|that)\s+now)|is\b|are\b|what\b|which\b|how\b|will\b|where\b|any\b)|\b(?:accepted|supported|allowed)\s*\?/i;
const OWN_PAYMENT_STATE = /\b(?:gone|went|through|status|failed|pending|owe|owed|due|did\s+i|have\s+i)\b/i;
const TELLS_TO_PAY = /^\s*(?:please\s+)?pay\b|\b(?:can|could|will|would)\s+(?:you|u)\s+(?:please\s+)?pay\b/i;

/** "Can I pay with UPI?", "Do you take cards?": asks how paying works. Answered with what the app accepts; nothing is paid. */
export function isPaymentMethodQuestion(text: string): boolean {
  if (METHOD_FOLLOW_UP.test(text)) return true;
  return PAY_METHOD.test(text) && ASKS_HOW.test(text) && !TELLS_TO_PAY.test(text) && !OWN_PAYMENT_STATE.test(text) && !SEARCH_INTENT.test(text);
}

export function detectListReferences(text: string): DetectedRefs {
  if (SEARCH_INTENT.test(text)) return { kind: "none" };
  // A charger's number is not a station's.
  let t = ` ${text.toLowerCase()} `.replace(CHARGER_ORDINAL, " ").replace(CHARGER_MENTION, " ");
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
  if (/\bthe other (one|station)\b/.test(t)) return { kind: "other" };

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
  if (detected.kind === "other") {
    const others = state.lastResults.filter((r) => r.stationId !== state.lastSlots?.stationId);
    if (n === 2 && state.lastSlots && others.length === 1) return { positions: [others[0]!.position], selected: false };
    return {
      positions: [],
      selected: false,
      problem: { code: "AMBIGUOUS", message: `Which station do you mean? Tell me its number from the list (1–${n}), or select one on the map.`, values: { shown: n } },
    };
  }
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
