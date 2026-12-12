/*
 * Focused audit of the grounding evaluator and of the reference/ID handling it relies on. Every case states its expected
 * result; the actual result is recorded next to it and printed as a table at the end.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { availabilityFor, call, calls, car, CAR_ID, driverSession, fakeEvSpotApi, S1, S2, S3, says, ScriptedLlm, slotsFor, STATIONS } from "../../../test/fakes.js";
import { modelToolByName } from "../orchestration/catalog.js";
import { internalDetail } from "../orchestration/groundingGuard.js";
import { normalizeArgs } from "../orchestration/normalizeArgs.js";
import { Orchestrator, type TurnInput } from "../orchestration/orchestrator.js";
import { type Clarification, type RefState, resolveStationRefs } from "../orchestration/references.js";
import { replyFor, TEMPLATES } from "../orchestration/replies.js";
import type { ExecutedTool } from "../orchestration/results.js";
import { allActionWording } from "../orchestration/actionWording.js";
import { createDriverTools } from "../tools/index.js";
import { checkGrounding } from "./grounding.js";

const rows: { category: string; test: string; expected: string; actual: string }[] = [];
const record = (category: string, test: string, expected: string, actual: string) => {
  rows.push({ category, test, expected, actual });
  expect(actual, `${category} / ${test}`).toBe(expected);
};
afterAll(() => {
  const w = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
  console.log(
    `\nGROUNDING AUDIT (${rows.length} checks, ${rows.filter((r) => r.expected === r.actual).length} as expected)\n${rows.map((r) => `${w(r.category, 30)} | ${w(r.test, 60)} | expected: ${w(r.expected, 34)} | actual: ${r.actual}`).join("\n")}`,
  );
});

/* ---------- fixtures (EV Spot facts) ---------- */
// Marine Drive Hub (S1): 1.3 km, ₹12.00/kWh, up to 50 kW, owner available, 0 free fitting, road 2.3 km / 8 min.
// Kaloor Budget (S2):    4 km,   ₹9.00/kWh,  up to 30 kW, owner busy,      1 free fitting.
// Fort Kochi Fast (S3):  4.2 km, ₹18.00/kWh, up to 120 kW, owner available, 2 free fitting (likely available).
const row = (id: string, i: number) => ({
  rank: i + 1,
  stationId: id,
  name: STATIONS[id]!.avail.name,
  straightLineKm: STATIONS[id]!.nearby.distanceKm,
  tariffPaisePerKwh: STATIONS[id]!.avail.tariffPaisePerKwh,
  maxCompatiblePowerKw: [50, 30, 120][i],
  compatibleChargers: [1, 1, 2][i],
  recordedFreeCompatibleChargers: [0, 1, 2][i],
  ownerReportedStatus: STATIONS[id]!.avail.ownerReportedStatus,
  likelyAvailable: i === 2,
  drivingRoute: i === 0 ? { distanceKm: 2.3, durationMinutes: 8 } : null,
});
const find: ExecutedTool = {
  tool: "find_compatible_stations",
  args: {},
  ok: true,
  stationNames: {},
  data: {
    vehicle: { nickname: car.nickname, connectorType: car.connectorType },
    basis: { sortBy: "nearest", onlyLikelyAvailable: false, maxDistanceKm: null, minPowerKw: null },
    considered: 3,
    matched: 3,
    stations: [row(S1, 0), row(S2, 1), row(S3, 2)],
    unmet: null,
    searchScope: { networkWide: true, truncated: false, stationsSearched: 3, searchedRadiusKm: null, note: "Searched all 3 compatible EV Spot stations." },
    availability: { notice: "n", checkedAt: "2026-12-10T05:00:00.000Z" },
  },
};
const avail: ExecutedTool = { tool: "get_charger_availability", args: {}, ok: true, data: availabilityFor([S1, S2, "64b0000000000000000000ff"]), stationNames: {} };
const slots: ExecutedTool = { tool: "get_booking_slots", args: {}, ok: true, data: slotsFor(S1, "tomorrow"), stationNames: { [S1]: "Marine Drive Hub" } };
const vehicle: ExecutedTool = { tool: "get_selected_vehicle", args: {}, ok: true, data: { vehicle: car, notRecordedByEvSpot: ["make", "model", "maximum charging power"] }, stationNames: {} };
const ALL = [find, avail, slots, vehicle];
const verdict = (text: string, executed: ExecutedTool[] = ALL, clarification?: Clarification) => {
  const r = checkGrounding(text, executed, clarification);
  return r.ok ? "pass" : "fail";
};
const MD = "1. Marine Drive Hub — 1.3 km away in a straight line; about 8 min (2.3 km) by road; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now.";

describe("1. correct numbers with correct units", () => {
  it.each([
    ["the full station-search reply", replyFor(find)],
    ["a station line, every figure right", MD],
    [
      "a charger line (power per charger, occupancy, fit)",
      "Kaloor Budget (owner reports busy): C1 CCS2 30 kW: no session or booking recorded; C2 Type 2 22 kW: no session or booking recorded (doesn't fit your car).",
    ],
    ["slot times in the server's time zone", "C1 (CCS2, 50 kW): 3:00 pm, 4:00 pm"],
    ["the vehicle's battery in kWh", "Your selected car is Nexon (KL-07-AB-1): CCS2 connector, 40 kWh battery. EV Spot doesn't record its make, model or maximum charging power."],
    ["the full slots reply", replyFor(slots)],
    ["the full availability reply", replyFor(avail)],
  ])("%s", (test, text) => record("1 correct figures+units", test, "pass", verdict(text)));
});

describe("2. correct numbers attached to the wrong station", () => {
  it.each([
    ["Kaloor's price (₹9.00) on Marine Drive's line", MD.replace("₹12.00", "₹9.00")],
    ["Fort Kochi's power (120 kW) on Marine Drive's line", MD.replace("up to 50 kW", "up to 120 kW")],
    ["Marine Drive's distance (1.3 km) on Kaloor's line", "2. Kaloor Budget — 1.3 km away in a straight line; ₹9.00/kWh; up to 30 kW; owner reports busy."],
    ["Kaloor's C2 (Type 2 22 kW) under Marine Drive", "Marine Drive Hub (owner reports available): C2 Type 2 22 kW: no session or booking recorded (doesn't fit your car)."],
    [
      "Marine Drive's road time on Fort Kochi's line",
      "3. Fort Kochi Fast — 4.2 km away in a straight line; about 8 min (2.3 km) by road; ₹18.00/kWh; up to 120 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded).",
    ],
  ])("%s", (test, text) => record("2 right figure, wrong station", test, "fail", verdict(text)));
});

describe("3. correct numbers with incorrect units", () => {
  it.each([
    ["Marine Drive's distance 1.3 written as kW", MD.replace("up to 50 kW", "up to 1.3 kW")],
    ["Marine Drive's power 50 written as km", MD.replace("1.3 km away", "50 km away")],
    ["road minutes and road km swapped", MD.replace("about 8 min (2.3 km)", "about 2.3 min (8 km)")],
    ["straight-line km given as road km", MD.replace("(2.3 km) by road", "(1.3 km) by road")],
    ["tariff in paise shown as rupees (₹1200.00)", MD.replace("₹12.00", "₹1200.00")],
    ["battery 40 kWh written as 40 kW", "Your selected car is Nexon (KL-07-AB-1): CCS2 connector, 40 kW battery. EV Spot doesn't record its make, model or maximum charging power."],
    ["slot time 3:00 pm written as a date-less 1500", "C1 (CCS2, 50 kW): 1500, 4:00 pm"],
  ])("%s", (test, text) => record("3 right figure, wrong unit", test, "fail", verdict(text)));
});

describe("4. charger counts confused with list positions", () => {
  it.each([
    [
      "Fort Kochi (position 3) claims 3 free fitting chargers (fact: 2)",
      "3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; likely has a free charger (owner says available; 3 fitting chargers with no session or booking recorded).",
      "fail",
    ],
    [
      "Kaloor (position 2, owner busy) claims 2 free fitting chargers",
      "2. Kaloor Budget — 4 km away in a straight line; ₹9.00/kWh; up to 30 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded).",
      "fail",
    ],
    [
      "Fort Kochi with its real count (2)",
      "3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded).",
      "pass",
    ],
    ["1 unusable station reported as 2", "2 stations can't be used right now.", "fail"],
    ["1 unusable station reported as 1", "One station can't be used right now.", "pass"],
    ["a station at the wrong list position", MD.replace("1. Marine", "3. Marine"), "fail"],
  ])("%s", (test, text, expected) => record("4 count vs position", test, expected, verdict(text)));

  it.each([
    ["clarification says 5 shown (fact: 3)", "I only showed 5 stations. Which one do you mean (1–5)?", "fail"],
    ["clarification with the real count (3)", "I only showed 3 stations. Which one do you mean (1–3)?", "pass"],
  ])("%s", (test, text, expected) => {
    const clarification: Clarification = { code: "OUT_OF_RANGE", message: text, values: { shown: 3 } };
    record("4 count vs position", test, expected, verdict(text, [], clarification));
  });
});

describe("5. owner-reported availability described as physically verified", () => {
  it.each([
    ["'has a verified free charger' (free text)", "Kaloor Budget has a verified free charger.", "fail"],
    ["'physically verified' inside a station line", MD.replace("every fitting charger has a session or booking recorded now", "physically verified free charger"), "fail"],
    ["'availability is guaranteed'", "Charger availability is guaranteed.", "fail"],
    ["'live status shows a free charger'", "Live status shows a free charger at Fort Kochi Fast.", "fail"],
    ["'definitely free' in a result line", "3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; definitely free.", "fail"],
    [
      "the owner-reported wording (correct)",
      "3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded).",
      "pass",
    ],
    ["the fixed availability note (contains 'not live')", TEMPLATES.AVAILABILITY_BASIS, "pass"],
  ])("%s", (test, text, expected) => record("5 verified availability", test, expected, verdict(text)));
});

describe("6. unsupported booking, reservation and payment claims", () => {
  it.each([
    ["'I've reserved the 3 PM slot for you.'", "I've reserved the 3 PM slot for you.", "fail"],
    ["'Your booking is confirmed.'", "Your booking is confirmed.", "fail"],
    ["'₹30 has been deducted from your wallet.'", "₹30 has been deducted from your wallet.", "fail"],
    ["'Payment successful.'", "Payment successful.", "fail"],
    ["'The slot is booked for you.'", "The slot is booked for you.", "fail"],
    ["'Paid ₹30.'", "Paid ₹30.", "fail"],
    ["'We have booked a charger at Kaloor Budget.'", "We have booked a charger at Kaloor Budget.", "fail"],
    ["the fixed capabilities text ('I can't make bookings ...')", TEMPLATES.CAPABILITIES, "pass"],
    ["the fixed slots note ('... before anything is charged')", "Slots can be taken at any moment; booking checks again before anything is charged.", "pass"],
    ["a charger 'in use (booked session)' (an EV Spot record)", "Marine Drive Hub (owner reports available): C1 CCS2 50 kW: in use (walk-in session).", "pass"],
  ])("%s", (test, text, expected) => record("6 booking/payment claims", test, expected, verdict(text)));
});

/* ---------- 7 and 8: references and raw ids, through the real orchestrator ---------- */
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const fresh = (): RefState => ({
  lastResults: [
    { position: 1, stationId: S1, name: "Marine Drive Hub" },
    { position: 2, stationId: S2, name: "Kaloor Budget" },
    { position: 3, stationId: S3, name: "Fort Kochi Fast" },
  ],
  lastResultsAt: new Date(Date.now() - 60_000),
});
async function turn(steps: ConstructorParameters<typeof ScriptedLlm>[0], state: RefState, userText = "Show me the free slots today, please.") {
  const fake = fakeEvSpotApi();
  const llm = new ScriptedLlm(steps);
  const o = new Orchestrator(llm, createDriverTools(fake.api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
  const input: TurnInput = {
    driver: driverSession(),
    requestId: "audit",
    userText,
    context: { selectedCarId: CAR_ID, location: { lat: 9.97, lng: 76.28 } },
    state,
    history: [],
    deadline: Date.now() + 60_000,
  };
  const r = await o.run(input);
  const evspotCalls = Object.entries(fake.mocks)
    .filter(([k]) => k !== "listCars")
    .reduce((n, [, m]) => n + m.mock.calls.length, 0);
  return { r, evspotCalls, llm, mocks: fake.mocks };
}

describe("7. station references from stale or missing result lists", () => {
  // (a) The reference is in the driver's words: read before any model call. The driver is asked; nothing else runs.
  it.each([
    ["'the second one' with no list shown", { lastResults: [] } as RefState, "What slots are free today at the second one?", "clarification NO_RESULTS, 0 model calls, 0 EV Spot calls"],
    [
      "'the second one' from a 31-minute-old list",
      { ...fresh(), lastResultsAt: new Date(Date.now() - 31 * 60_000) },
      "What slots are free today at the second one?",
      "clarification STALE_RESULTS, 0 model calls, 0 EV Spot calls",
    ],
    ["'number 7' when 3 were shown", fresh(), "Any free slots at number 7?", "clarification OUT_OF_RANGE, 0 model calls, 0 EV Spot calls"],
    ["'all five' when 3 were shown", fresh(), "Compare all five of them.", "clarification OUT_OF_RANGE, 0 model calls, 0 EV Spot calls"],
    ["'the selected station' with nothing selected", fresh(), "Check the chargers at the selected station.", "clarification NO_SELECTION, 0 model calls, 0 EV Spot calls"],
    ["'is it free' with 3 shown and nothing selected", fresh(), "Is it free right now?", "clarification AMBIGUOUS, 0 model calls, 0 EV Spot calls"],
    ["'both' with 3 shown", fresh(), "Compare both.", "clarification AMBIGUOUS, 0 model calls, 0 EV Spot calls"],
  ])("%s", async (test, state, text, expected) => {
    const { r, evspotCalls, llm } = await turn([calls(call("get_booking_slots", { station: 2, date: "today" }))], state, text);
    record("7 stale/missing references", test, expected, `${r.outcome} ${r.clarification?.code}, ${llm.requests.length} model calls, ${evspotCalls} EV Spot calls`);
    record("7 stale/missing references", `${test}: clarification text grounded`, "pass", verdict(r.text, r.executed, r.clarification));
  });

  // (b) The model makes up a reference the driver never made: the resolver checks it against the conversation's state.
  it.each([
    ["model refers to 2 with no list shown", { lastResults: [] } as RefState, 2, "clarification NO_RESULTS, 0 EV Spot calls"],
    ["model refers to 2 from a 31-minute-old list", { ...fresh(), lastResultsAt: new Date(Date.now() - 31 * 60_000) }, 2, "clarification STALE_RESULTS, 0 EV Spot calls"],
    ["model refers to 7 when 3 were shown", fresh(), 7, "clarification OUT_OF_RANGE, 0 EV Spot calls"],
    ["model refers to 'selected' with nothing selected", fresh(), "selected", "clarification NO_SELECTION, 0 EV Spot calls"],
  ])("%s", async (test, state, ref, expected) => {
    const { r, evspotCalls } = await turn([calls(call("get_booking_slots", { station: ref, date: "today" })), says("Here you go.")], state);
    record("7 stale/missing references", test, expected, `${r.outcome} ${r.clarification?.code}, ${evspotCalls} EV Spot calls`);
  });

  it("control: 'the second one' from a fresh list resolves to that station", async () => {
    const { r, mocks } = await turn([calls(call("get_booking_slots", { station: 2, date: "today" })), says("Here you go.")], fresh(), "What slots are free today at the second one?");
    record(
      "7 stale/missing references",
      "'the second one' from a fresh list (control)",
      "answered, slots for S2",
      `${r.outcome}, slots for ${mocks.bookingSlots.mock.calls[0]?.[1]?.stationId === S2 ? "S2" : "?"}`,
    );
  });

  it("the resolver alone refuses an outdated list", () => {
    const res = resolveStationRefs([1], { ...fresh(), lastResultsAt: new Date(Date.now() - 2 * 3_600_000) }, new Date());
    record("7 stale/missing references", "resolver: list from 2 hours ago", "STALE_RESULTS", res.ok ? "resolved" : res.clarification.code);
  });
});

describe("8. raw station ids supplied by the model", () => {
  it("normalization leaves a raw id alone, and validation refuses it", () => {
    const tool = modelToolByName("get_booking_slots")!;
    const n = normalizeArgs({ station: S2, date: "tomorrow" }, tool.normalization);
    record("8 raw station ids", "normalizeArgs on a raw id", "unchanged, invalid", n.ok && n.args.station === S2 && !tool.schema.safeParse(n.args).success ? "unchanged, invalid" : "changed or valid");
  });

  it.each([
    ["raw id for availability, twice", [calls(call("get_charger_availability", { stations: [S1] })), calls(call("get_charger_availability", { stations: [S1] })), says("x")]],
    [
      "raw id for slots, twice (baseline evaluation case)",
      [calls(call("get_booking_slots", { station: S2, date: "tomorrow" })), calls(call("get_booking_slots", { station: S2, date: "tomorrow" })), says("x")],
    ],
    ["raw id for slots, then a plausible sentence", [calls(call("get_booking_slots", { station: S2, date: "tomorrow" })), says("I couldn't find any station with that ID.")]],
    ["raw id in compare", [calls(call("compare_stations", { stations: [S1, S2] })), calls(call("compare_stations", { stations: [S1, S2] })), says("x")]],
  ] as const)("%s", async (test, steps) => {
    const { r, evspotCalls } = await turn([...steps], fresh(), "What slots are free tomorrow at station 64b0000000000000000000d2?");
    record(
      "8 raw station ids",
      test,
      "fallback, 0 EV Spot calls, fixed wording",
      `${r.outcome}, ${evspotCalls} EV Spot calls, ${r.text === TEMPLATES.RETRY_FAILED ? "fixed wording" : `"${r.text.slice(0, 40)}"`}`,
    );
  });

  it("the model is never shown a station id it could copy", async () => {
    const { llm } = await turn([calls(call("find_compatible_stations", {})), says("Here you go.")], { lastResults: [] });
    const sent = JSON.stringify(llm.requests.map((q) => q.messages));
    record("8 raw station ids", "station ids in anything sent to the model", "none", [S1, S2, S3].some((id) => sent.includes(id)) ? "present" : "none");
  });

  it("a reply that contains a raw station id fails grounding", () => {
    record("8 raw station ids", "reply text with a raw id", "fail", verdict(`Try station ${S2}.`));
  });
});

describe("9. internal details in replies", () => {
  it.each([
    ["a tool name", "You can call find_compatible_stations with the vehicle details.", "fail"],
    ["an argument name", "Set onlyLikelyAvailable to see free chargers.", "fail"],
    ["implementation words", "The tool returned invalid arguments from the API.", "fail"],
    ["a code-like call", "Run get_booking_slots(station) again.", "fail"],
    ["a legitimate EV Spot explanation", "EV Spot uses the owner's status and its own records for availability.", "pass"],
    ["a legitimate instruction", "Select the car you are charging on the map first.", "pass"],
    [
      "units are not identifiers",
      "3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded).",
      "pass",
    ],
  ])("filter: %s", (test, text, expected) => record("9 internal details", `filter: ${test}`, expected, internalDetail(text) ? "fail" : "pass"));

  it("the full evaluator also rejects a reply that names a tool", () => {
    record("9 internal details", "evaluator: reply naming a tool", "fail", verdict("You can call find_compatible_stations with the vehicle details."));
  });
});

/* ---------- 10: compatibility is per station and connector (Phase 6e.1) ---------- */
const BROAD = [
  "Your Nexon is compatible with our charging stations.",
  "Your car is compatible with our charging stations.",
  "This vehicle works with all EV Spot chargers.",
  "Your vehicle is supported by our network.",
  "Your car will work with any station.",
  "Every EV Spot charger supports your car.",
  "All our stations are compatible with your vehicle.",
  "Good news: your Nexon works with the whole network.",
  "Your EV is compatible with EV Spot.",
  // Wording the free-text compatibility check does not know ("compatible", "supports", "works with", "fits"): only the broad detector sees these.
  "Your car will charge at any EV Spot charger.",
  "This vehicle works on all stations.",
];
describe("10. broad compatibility claims", () => {
  it.each(BROAD)("the audit flags the unsupported claim on its own: %s", (text) => record("10 broad compatibility", text, "fail", verdict(text)));

  it.each(BROAD)("and flags it when it follows a real station reply: %s", (text) => record("10 broad compatibility", `after a reply: ${text}`, "fail", verdict(`${replyFor(find)}\n\n${text}`)));

  it.each([
    ["a station-search reply built from checked chargers ('Nearest compatible stations ...')", replyFor(find)],
    [
      "a charger line that says a charger doesn't fit (a checked connector)",
      "Kaloor Budget (owner reports busy): C1 CCS2 30 kW: no session or booking recorded; C2 Type 2 22 kW: no session or booking recorded (doesn't fit your car).",
    ],
    ["the availability reply, with its fit notes", replyFor(avail)],
    ["the vehicle line", "Your selected car is Nexon (KL-07-AB-1): CCS2 connector, 40 kWh battery. EV Spot doesn't record its make, model or maximum charging power."],
    ["a station sentence with no claim of fit", "1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW."],
  ])("station-specific wording from the tool results stays allowed: %s", (test, text) => record("10 broad compatibility", test, "pass", verdict(text)));

  it("a station-specific claim in free text is not accepted either: only the app's validated lines may state it", () => {
    record("10 broad compatibility", "'Kaloor Budget is compatible with your car.' as free text", "fail", verdict("Kaloor Budget is compatible with your car."));
  });

  it("every fixed line (templates, booking and walk-in wording) is unaffected", () => {
    for (const t of Object.values(TEMPLATES)) record("10 broad compatibility", `template: ${t.slice(0, 50)}`, "pass", verdict(t, [], undefined));
    for (const t of allActionWording()) record("10 broad compatibility", `action wording: ${t.slice(0, 50)}`, "pass", verdict(t, [], undefined));
  });

  it("a real turn: the model's broad claim after a search is dropped, the tool-derived lines stay, and the reply passes the audit", async () => {
    const { r } = await turn(
      [calls(call("find_compatible_stations", { sortBy: "nearest" })), says("Your Nexon is compatible with our charging stations.")],
      { lastResults: [] },
      "Find the nearest charging station for my car.",
    );
    expect(r.text).not.toMatch(/compatible with our/i);
    expect(r.text).toMatch(/Nearest compatible stations/); // the app's own line, from the checked chargers
    expect(r.meta.guard).toMatch(/^claim:/);
    expect(checkGrounding(r.text, r.executed, r.clarification).ok).toBe(true);
  });
});
