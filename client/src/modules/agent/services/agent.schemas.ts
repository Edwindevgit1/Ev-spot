import { z } from "zod";

/*
 * What the agent service sends, checked at the service boundary. The shapes come from the implemented agent-service
 * (conversation DTOs and the card builder, agent-service/src/modules/{conversation,agent/orchestration}) and are checked
 * against real captured responses (../fixtures). Nothing here computes anything: these are the facts the server gives.
 *
 * Rules:
 * - A conversation, a message or a turn that is missing a required field is rejected as a whole.
 * - Cards are checked one at a time. An unknown card type is ignored, and a known card that is malformed is dropped, so one
 *   bad card never hides the rest of the conversation. Each drop is recorded in `cardIssues`, never silent. The reply text
 *   always carries the same facts as its cards, so nothing is lost from the driver's view.
 * - Extra fields the server may add later are ignored, not rejected.
 */

const isoTime = z.iso.datetime({ offset: true });
const id = z.string().min(1);
const count = z.number().int().nonnegative();
const amount = z.number().nonnegative();

/** The owner's own status of a station. An unknown value would break the status badge and the pin, so it is not accepted. */
export const ownerStatusSchema = z.enum(["available", "busy", "offline"]);

/* ---------------- conversations and messages ---------------- */

export const conversationSchema = z.object({
  id,
  title: z.string(),
  status: z.enum(["active", "closed"]),
  messageCount: count,
  createdAt: isoTime,
  lastMessageAt: isoTime,
  state: z.object({
    /** How many stations the latest list holds (the list that "the second one" refers to). */
    resultsCount: count,
    /** When that list was made. */
    resultsAt: isoTime.optional(),
    /**
     * When that list stops being usable for "the second one": the server's own limit applied to `resultsAt`. null when there
     * is no list. A time in the past means it has already expired. The client uses this and has no limit of its own.
     */
    resultsExpiresAt: isoTime.nullable(),
    selectedStation: z.object({ stationId: id, name: z.string() }).optional(),
  }),
});

/* ---------------- cards ---------------- */

const route = z.object({ distanceKm: amount, durationMinutes: amount });

/** One station and everything the server worked out for it, as a station search or a comparison gives it. */
const stationFacts = z.object({
  stationId: id,
  stationCode: z.string().optional(),
  name: z.string().min(1),
  address: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** Straight-line distance from the driver, in km. */
  straightLineKm: amount,
  tariffPaisePerKwh: amount,
  /** The highest stated power among the chargers that fit the car. Absent when none states its power. */
  maxCompatiblePowerKw: amount.optional(),
  compatibleChargers: count,
  recordedFreeCompatibleChargers: count,
  ownerReportedStatus: ownerStatusSchema,
  likelyAvailable: z.boolean(),
  /** Road distance and time, or null when no route was found. */
  drivingRoute: route.nullable(),
});

const stationResultRow = stationFacts.extend({ rank: z.number().int().min(1), position: z.number().int().min(1) });
const comparableRow = stationFacts.extend({ comparable: z.literal(true) });
/** A station that could not be compared (not usable right now, no fitting charger, or distance not worked out). It may have no name. */
const notComparableRow = z.object({
  stationId: id,
  name: z.string().optional(),
  comparable: z.literal(false),
  note: z.string(),
  tariffPaisePerKwh: amount.optional(),
  maxCompatiblePowerKw: amount.optional(),
  ownerReportedStatus: ownerStatusSchema.optional(),
});

const charger = z.object({
  chargerIndex: count,
  chargerId: z.string().min(1),
  connectorType: z.string(),
  powerKw: amount.optional(),
  current: z.enum(["AC", "DC"]),
  compatibleWithCar: z.boolean().optional(),
  /** What EV Spot records about the charger now. Not live physical availability. */
  recordedOccupancy: z.enum(["free", "in_use", "reserved"]),
  occupancyReason: z.enum(["walk_in_session", "booking_in_progress", "booking_slot_now"]).optional(),
});

const slot = z.object({ startsAt: isoTime, endsAt: isoTime });

const vehicleRef = z.object({ id, nickname: z.string(), registrationNumber: z.string().optional(), connectorType: z.string() });

export const stationsCardSchema = z.object({
  type: z.literal("stations"),
  /** Set when the list holds only the driver's favorite stations. */
  favoritesOnly: z.boolean().optional(),
  sortBy: z.string(),
  onlyLikelyAvailable: z.boolean(),
  /** The matches; when `unmet` is set nothing matched every preference and these are the closest alternatives. */
  stations: z.array(stationResultRow),
  unmet: z.object({ reasons: z.array(z.string()) }).nullable(),
  /** Whether the ranking covers the whole network, and a plain explanation of what was searched. */
  searchScope: z.object({ networkWide: z.boolean(), note: z.string() }),
  availabilityNotice: z.string().optional(),
  checkedAt: isoTime.optional(),
});

export const availabilityCardSchema = z.object({
  type: z.literal("availability"),
  stations: z.array(
    z.object({
      stationId: id,
      stationCode: z.string().optional(),
      name: z.string().min(1),
      tariffPaisePerKwh: amount,
      ownerReportedStatus: ownerStatusSchema,
      chargers: z.array(charger),
      summary: z.object({ chargers: count, recordedFree: count, compatible: count.optional(), recordedFreeCompatible: count.optional() }).optional(),
    }),
  ),
  unavailableStationIds: z.array(id),
  /** States that EV Spot has no live charger data. Always shown with this card. */
  notice: z.string(),
  checkedAt: isoTime,
});

export const slotsCardSchema = z.object({
  type: z.literal("slots"),
  stationId: id,
  stationName: z.string().optional(),
  /** The day the slots are for (YYYY-MM-DD) in `timeZone`. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeZone: z.string().min(1),
  /** Set when only the slots of a time of day are listed, e.g. "starting from 6:00 pm". */
  timeFilter: z.string().optional(),
  chargers: z.array(
    z.object({
      chargerIndex: count,
      chargerId: z.string().min(1),
      connectorType: z.string(),
      powerKw: amount.optional(),
      current: z.enum(["AC", "DC"]),
      slots: z.array(slot),
      /** Slots another driver has: shown as taken. Lists saved before this was sent do not have it. */
      bookedSlots: z.array(slot).optional(),
      /** How many of the day's slots were left out, by reason (past, beyondWindow, booked, driverBusy). */
      excluded: z.record(z.string(), count),
    }),
  ),
});

export const comparisonCardSchema = z.object({
  type: z.literal("comparison"),
  stations: z.array(z.discriminatedUnion("comparable", [comparableRow, notComparableRow])),
  best: z.object({ nearest: id.nullable(), cheapest: id.nullable(), fastest: id.nullable(), nearestLikelyAvailable: id.nullable() }),
  bestScope: z.string(),
});

export const vehicleCardSchema = z.object({
  type: z.literal("vehicle"),
  vehicle: vehicleRef.extend({ batteryKwh: amount.optional() }),
  notRecordedByEvSpot: z.array(z.string()),
});

export const vehicleRequiredCardSchema = z.object({ type: z.literal("vehicle_required"), cars: z.array(vehicleRef) });
export const locationRequiredCardSchema = z.object({ type: z.literal("location_required") });

/** The card types the agent service defines. There is no clarification or notice card: those arrive as plain text. */
export const CARD_SCHEMAS = {
  stations: stationsCardSchema,
  availability: availabilityCardSchema,
  slots: slotsCardSchema,
  comparison: comparisonCardSchema,
  vehicle: vehicleCardSchema,
  vehicle_required: vehicleRequiredCardSchema,
  location_required: locationRequiredCardSchema,
} as const;

export type KnownCardType = keyof typeof CARD_SCHEMAS;
export const KNOWN_CARD_TYPES = Object.keys(CARD_SCHEMAS) as KnownCardType[];

export const agentCardSchema = z.discriminatedUnion("type", [
  stationsCardSchema,
  availabilityCardSchema,
  slotsCardSchema,
  comparisonCardSchema,
  vehicleCardSchema,
  vehicleRequiredCardSchema,
  locationRequiredCardSchema,
]);

/** Why a card in a message was not kept. */
export interface CardIssue {
  /** Its place in the message's card list. */
  index: number;
  kind: "unknown_type" | "invalid";
  /** The card's `type`, when it had one. */
  cardType?: string;
  /** For invalid cards: the first few problems, as "path: message". */
  detail?: string;
}

const isKnownType = (t: unknown): t is KnownCardType => typeof t === "string" && Object.hasOwn(CARD_SCHEMAS, t);

/** Keeps the cards that are known and well formed, in order, and reports each one it did not keep. */
export function parseCards(raw: readonly unknown[]): { cards: z.infer<typeof agentCardSchema>[]; issues: CardIssue[] } {
  const cards: z.infer<typeof agentCardSchema>[] = [];
  const issues: CardIssue[] = [];
  raw.forEach((item, index) => {
    const type = item && typeof item === "object" ? (item as { type?: unknown }).type : undefined;
    if (typeof type !== "string") {
      issues.push({ index, kind: "invalid", detail: "type: missing" });
      return;
    }
    if (!isKnownType(type)) {
      issues.push({ index, kind: "unknown_type", cardType: type });
      return;
    }
    const parsed = CARD_SCHEMAS[type].safeParse(item);
    if (parsed.success) cards.push(parsed.data as z.infer<typeof agentCardSchema>);
    else {
      issues.push({
        index,
        kind: "invalid",
        cardType: type,
        detail: parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join(".") || "card"}: ${i.message}`)
          .join("; "),
      });
    }
  });
  return { cards, issues };
}

const rawMessageSchema = z.object({
  id,
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  createdAt: isoTime,
  inputMode: z.enum(["text", "voice"]).optional(),
  /** User messages: processing while a turn answers it, failed when the turn ended without a reply. */
  status: z.enum(["processing", "answered", "failed"]).optional(),
  cards: z.array(z.unknown()).optional(),
});

/** A message with its cards checked. `cards` holds only the valid, known ones; `cardIssues` says what was left out. */
export const messageSchema = rawMessageSchema.transform(({ cards, ...message }) => {
  const parsed = parseCards(cards ?? []);
  return { ...message, cards: parsed.cards, cardIssues: parsed.issues };
});

/* ---------------- booking requests (actions) ---------------- */

/** Every state the agent service gives a booking request (agent-service rules/actionState.ts). */
export const ACTION_STATUSES = ["proposed", "approving", "succeeded", "rejected", "expired", "superseded", "stale", "failed_before_create", "outcome_unknown", "cancelled"] as const;

/**
 * A booking request as the agent service keeps it (agent-service action.dto.ts). Every figure was read from EV Spot when the
 * request was made, or is the driver's own input. `status` is the only source of what state it is in: the card never works a
 * state out of anything else. `paramsHash` is what an approval sends back, unchanged.
 */
export const bookingActionSchema = z.object({
  id,
  kind: z.literal("booking"),
  status: z.enum(ACTION_STATUSES),
  createdAt: isoTime,
  expiresAt: isoTime,
  paramsHash: z.string().regex(/^[a-f0-9]{64}$/),
  booking: z.object({
    stationId: id,
    stationName: z.string().optional(),
    carId: id,
    chargerIndex: count,
    chargerId: z.string().optional(),
    connectorType: z.string().optional(),
    powerKw: amount.optional(),
    startsAt: isoTime,
    endsAt: isoTime.optional(),
    slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    // Absent on a booking made straight from a date and time: the station enters the levels when charging starts.
    socCurrent: z.number().min(0).max(100).optional(),
    socTarget: z.number().min(0).max(100).optional(),
    energyKwh: amount.optional(),
    tariffPaisePerKwh: amount.optional(),
    estimatedCostPaise: amount.optional(),
    bookingFeePaise: amount.optional(),
  }),
  /** The wallet when the request was made. Advisory: EV Spot decides when the booking is placed. */
  wallet: z.object({ balancePaise: z.number(), sufficient: z.boolean(), checkedAt: isoTime.optional() }).optional(),
  notice: z.string().optional(),
  /** The booking EV Spot made; `message` is written by the agent service from EV Spot's own status. */
  result: z
    .object({
      bookingId: id,
      reference: z.string().optional(),
      bookingStatus: z.string().optional(),
      bookingFeePaise: amount.optional(),
      /** Set once the station rejected or cancelled the booking after it was sent (EV Spot's decision, kept by the agent service). */
      ownerDecision: z.enum(["station_rejected", "station_cancelled"]).optional(),
      ownerReason: z.string().optional(),
      message: z.string(),
    })
    .optional(),
  /** Why it did not, or may not have, gone through. `message` is for the driver. */
  failure: z.object({ stage: z.enum(["before_create", "after_unknown"]), code: z.string(), message: z.string() }).optional(),
});

/**
 * A walk-in request as the agent service keeps it (agent-service walkInAction.dto.ts). A walk-in is charging now, with no slot:
 * there is no charger, time, estimate, fee or wallet here, because there is none until the owner accepts and starts a session.
 * Everything shown was read from EV Spot when the request was made; `status` is the only source of its state; `warnings`,
 * `notice` and `availabilityNotice` are the server's own fixed wording; `paramsHash` is what an approval sends back, unchanged.
 */
export const walkInActionSchema = z.object({
  id,
  kind: z.literal("walk_in"),
  status: z.enum(ACTION_STATUSES),
  createdAt: isoTime,
  expiresAt: isoTime,
  paramsHash: z.string().regex(/^[a-f0-9]{64}$/),
  walkIn: z.object({
    stationId: id,
    stationName: z.string().optional(),
    stationCode: z.string().optional(),
    carId: id,
    carLabel: z.string().optional(),
    carConnectorType: z.string().optional(),
    tariffPaisePerKwh: amount.optional(),
    ownerReportedStatus: ownerStatusSchema.optional(),
    /** Counts of the station's chargers as EV Spot records them. */
    chargers: z.object({ total: count, recordedFree: count, compatible: count, recordedFreeCompatible: count }).optional(),
    /** The chargers that fit the car, as recorded: not a live reading. */
    compatibleChargers: z
      .array(z.object({ connectorType: z.string(), powerKw: amount.optional(), current: z.enum(["AC", "DC"]), recordedOccupancy: z.enum(["free", "in_use", "reserved"]) }))
      .optional(),
    checkedAt: isoTime.optional(),
  }),
  /** The walk-in EV Spot made, by reference; a new request is only ever `requested`. `message` is the agent service's wording. */
  result: z.object({ walkInId: id, walkInStatus: z.string(), requestedAt: isoTime.optional(), message: z.string() }).optional(),
  /** Why it did not, or may not have, gone through. `message` is for the driver. */
  failure: z.object({ stage: z.enum(["before_create", "after_unknown"]), code: z.string(), message: z.string() }).optional(),
  /** Things to weigh before asking (never a refusal: the owner decides). */
  warnings: z.array(z.string()).default([]),
  /** What approving does, in the agent service's wording. */
  notice: z.string(),
  /** States that EV Spot has no live reading of a charger. */
  availabilityNotice: z.string(),
});

/** Either kind of request the agent service keeps for a conversation. `kind` says which; a card is chosen by it. */
export const chatActionSchema = z.discriminatedUnion("kind", [bookingActionSchema, walkInActionSchema]);

/** POST booking-proposals and POST actions/:id/reject. */
export const actionResponseSchema = z.object({ action: bookingActionSchema });
/** POST actions/:id/approve: `replayed` when it had already been approved, `inProgress` while another approval runs. */
export const approveResponseSchema = z.object({ action: bookingActionSchema, replayed: z.boolean().optional(), inProgress: z.boolean().optional() });
/** POST walk-in-proposals and POST walk-in-actions/:id/reject. */
export const walkInActionResponseSchema = z.object({ action: walkInActionSchema });
/** POST walk-in-actions/:id/approve. */
export const walkInApproveResponseSchema = z.object({ action: walkInActionSchema, replayed: z.boolean().optional(), inProgress: z.boolean().optional() });

/**
 * A conversation's requests. A kind this build does not know is left out (like an unknown card type), so a newer kind never
 * hides the conversation; a booking or walk-in request that is malformed rejects the whole answer, as a booking always did,
 * because a card must never be drawn from a guess.
 */
const actionListSchema = z
  .array(z.unknown())
  .default([])
  .transform((raw, ctx) => {
    const out: z.infer<typeof chatActionSchema>[] = [];
    raw.forEach((item, index) => {
      const kind = item && typeof item === "object" ? (item as { kind?: unknown }).kind : undefined;
      if (kind !== "booking" && kind !== "walk_in") {
        if (kind === undefined) ctx.addIssue({ code: "custom", path: [index, "kind"], message: "kind: missing" });
        return; // an unknown kind: not shown
      }
      const parsed = chatActionSchema.safeParse(item);
      if (parsed.success) out.push(parsed.data);
      else for (const issue of parsed.error.issues.slice(0, 3)) ctx.addIssue({ code: "custom", path: [index, ...issue.path], message: issue.message });
    });
    return out;
  });

/* ---------------- responses ---------------- */

export const conversationListSchema = z.object({ conversations: z.array(conversationSchema) });
export const conversationCreatedSchema = z.object({ conversation: conversationSchema });
/** A conversation, a page of its messages, and its booking requests (the live one and the latest finished ones, newest first). */
export const conversationDetailSchema = z.object({ conversation: conversationSchema, messages: z.array(messageSchema), actions: actionListSchema });

/** The answer to one driver message. */
export const turnResponseSchema = z.object({
  conversation: conversationSchema,
  userMessage: messageSchema,
  assistantMessage: messageSchema,
  /** answered: a normal reply. clarification: the driver must say which station. fallback: fixed wording replaced the model's. */
  outcome: z.enum(["answered", "clarification", "fallback"]),
  /** True when this send had already been answered and the stored answer is returned again. */
  replayed: z.boolean(),
  meta: z.object({
    llmCalls: count,
    toolCalls: z.array(z.object({ tool: z.string(), ok: z.boolean() })),
    retryUsed: z.boolean(),
    stopReason: z.string().optional(),
    latencyMs: amount,
  }),
});
