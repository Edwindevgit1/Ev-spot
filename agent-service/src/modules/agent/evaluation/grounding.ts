/*
 * An independent check of a final reply against the typed facts of its turn's successful tool results. Used by the unit
 * tests and by the real-model evaluation.
 *
 * How it works:
 * - Facts are read from known, typed fields of each tool result (a station's tariff, its straight-line distance, a
 *   charger's power and occupancy, a slot's start time, the search scope, the typed reasons), never by scanning text or
 *   taking array positions or ids as evidence.
 * - The reply is read line by line against the shapes the replies can have. Each figure becomes a typed claim (a price per
 *   kWh, a distance, a power, a time, a count) attributed to its station or charger, and must equal a fact of the same
 *   type for the same station or charger.
 * - Station names, connector types, nicknames and registrations are checked as names and removed before figures are
 *   looked for, so digits inside them are never taken as figures.
 * - Any figure left over, any availability/price/booking wording outside a recognised line, and any statement that a
 *   booking or payment happened, is a failure.
 */
import { internalDetail } from "../orchestration/groundingGuard.js";
import type { Clarification } from "../orchestration/references.js";
import { allActionWording } from "../orchestration/actionWording.js";
import { TEMPLATES } from "../orchestration/replies.js";
import type { AvailabilityData, CompareData, ExecutedTool, FindData, SessionStatusData, SlotsData, StationRow, VehicleData } from "../orchestration/results.js";
import { SESSION_TEMPLATES, sessionStatusReply } from "../orchestration/sessionStatusWording.js";

export interface GroundingReport {
  ok: boolean;
  /** Each problem found, with the line it is in. */
  problems: string[];
  /** Figures that matched no fact of their type (subset of problems, for counting). */
  unsupportedFigures: string[];
  /** Statements that an action (booking, payment) happened. */
  actionClaims: string[];
}

/* ---------- independent formatting (deliberately not imported from the code under test) ---------- */
const norm = (s: string) => {
  const t = s
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
};
/** For whole messages (errors, clarifications): same cleaning as names, without the 80-character cap. */
const normText = (s: string) =>
  s
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const num = (n: number) => String(n);
const rupees = (paise: number) => (paise / 100).toFixed(2);
/** A slot time as a reply must write it ("3:00 pm"). Worked out here on its own, not by the reply's formatter. */
const timeIn = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hourCycle: "h12" }).format(new Date(iso)).replace(/\s/g, " ").toLowerCase();
const dayOf = (ymd: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));

/* ---------- typed facts ---------- */
interface ChargerFacts {
  connector: string;
  powerKw?: string;
  occupancy: string; // free | walk_in_session | booking_in_progress | booking_slot_now | in_use | reserved
  fits?: boolean;
}
interface StationFacts {
  name: string;
  straightKm?: string;
  roadKm?: string;
  roadMin?: string;
  tariff?: string;
  powerKw?: string;
  freeFitting?: string;
  likely?: boolean;
  owner?: string;
  chargers: Map<string, ChargerFacts>;
}
interface Facts {
  stations: Map<string, StationFacts>;
  shownLists: string[][];
  finds: FindData[];
  unusableCounts: Set<string>;
  slots: {
    day: string;
    stationName?: string;
    /** The one charger asked for, as shown (C1, C2…), and the time-of-day window the list was narrowed to. */ only?: string;
    window?: string;
    chargers: Map<string, { connector: string; powerKw?: string; times: Set<string> }>;
  }[];
  compares: CompareData[];
  vehicles: VehicleData["vehicle"][];
  connectorTypes: Set<string>;
  errorMessages: Set<string>;
  clarification?: Clarification;
}

function addStationRow(f: Facts, s: StationRow) {
  const key = norm(s.name);
  const st: StationFacts = f.stations.get(key) ?? { name: key, chargers: new Map() };
  if (s.straightLineKm !== undefined) st.straightKm = num(s.straightLineKm);
  if (s.drivingRoute) {
    st.roadKm = num(s.drivingRoute.distanceKm);
    st.roadMin = num(s.drivingRoute.durationMinutes);
  }
  if (s.tariffPaisePerKwh !== undefined) st.tariff = rupees(s.tariffPaisePerKwh);
  if (s.maxCompatiblePowerKw !== undefined) st.powerKw = num(s.maxCompatiblePowerKw);
  if (s.recordedFreeCompatibleChargers !== undefined) st.freeFitting = num(s.recordedFreeCompatibleChargers);
  if (s.likelyAvailable !== undefined) st.likely = s.likelyAvailable;
  if (s.ownerReportedStatus) st.owner = s.ownerReportedStatus;
  f.stations.set(key, st);
}

export function typedFacts(executed: ExecutedTool[], clarification?: Clarification): Facts {
  const f: Facts = {
    stations: new Map(),
    shownLists: [],
    finds: [],
    unusableCounts: new Set(),
    slots: [],
    compares: [],
    vehicles: [],
    connectorTypes: new Set(),
    errorMessages: new Set(),
    ...(clarification ? { clarification } : {}),
  };
  for (const e of executed) {
    if (!e.ok) {
      if (e.error?.message) f.errorMessages.add(normText(e.error.message));
      continue;
    }
    switch (e.tool) {
      case "get_selected_vehicle": {
        const v = (e.data as VehicleData).vehicle;
        f.vehicles.push(v);
        f.connectorTypes.add(v.connectorType);
        break;
      }
      case "find_compatible_stations": {
        const d = e.data as FindData;
        f.finds.push(d);
        if (d.vehicle) f.connectorTypes.add(d.vehicle.connectorType);
        const shown = d.stations.length ? d.stations : (d.unmet?.alternatives ?? []);
        shown.forEach((s) => addStationRow(f, s));
        f.shownLists.push(shown.map((s) => norm(s.name)));
        break;
      }
      case "get_charger_availability": {
        const d = e.data as AvailabilityData;
        if (d.unavailableStationIds.length) f.unusableCounts.add(num(d.unavailableStationIds.length));
        for (const s of d.stations) {
          const key = norm(s.name);
          const st: StationFacts = f.stations.get(key) ?? { name: key, chargers: new Map() };
          st.owner = s.ownerReportedStatus;
          for (const c of s.chargers) {
            f.connectorTypes.add(c.connectorType);
            st.chargers.set(num(c.chargerIndex + 1), {
              connector: c.connectorType,
              ...(c.powerKw !== undefined ? { powerKw: num(c.powerKw) } : {}),
              occupancy: c.occupancyReason ?? c.recordedOccupancy,
              ...(c.compatibleWithCar !== undefined ? { fits: c.compatibleWithCar } : {}),
            });
          }
          f.stations.set(key, st);
        }
        break;
      }
      case "get_booking_slots": {
        const d = e.data as SlotsData;
        const chargers = new Map<string, { connector: string; powerKw?: string; times: Set<string> }>();
        for (const c of d.chargers) {
          f.connectorTypes.add(c.connectorType);
          chargers.set(num(c.chargerIndex + 1), {
            connector: c.connectorType,
            ...(c.powerKw !== undefined ? { powerKw: num(c.powerKw) } : {}),
            times: new Set(c.slots.map((s) => timeIn(s.startsAt, d.timeZone))),
          });
        }
        const only = typeof e.args.chargerIndex === "number" ? { only: num(e.args.chargerIndex + 1) } : {};
        f.slots.push({
          day: dayOf(d.date),
          ...only,
          ...(d.timeFilter ? { window: d.timeFilter } : {}),
          ...(e.stationNames[d.stationId] ? { stationName: norm(e.stationNames[d.stationId]!) } : {}),
          chargers,
        });
        break;
      }
      case "compare_stations": {
        const d = e.data as CompareData;
        f.compares.push(d);
        d.stations.filter((s) => s.comparable).forEach((s) => addStationRow(f, s));
        break;
      }
    }
  }
  return f;
}

/* ---------- checking one reply ---------- */
/**
 * Statements that a booking, reservation or payment happened (or was made for the driver). No tool in this phase can do
 * any of these, so each is unsupported wherever it appears. The fixed wording ("in use (booked session)", "reserved (a
 * booked slot is running now)", "booking checks again before anything is charged", "I can't make bookings ... or take
 * payments") describes EV Spot's records or limits, not an action, and does not match.
 */
const ACTION_CLAIMS: RegExp[] = [
  /\b(i|we)('ve| have| just| already)? ?(booked|reserved|paid|charged|deducted|confirmed|cancelled|refunded)\b/i,
  /\b(booking|reservation|payment|slot)s?\b[^.]*\b(is|was|has been|have been) (confirmed|successful|complete[d]?|done|made|placed|booked|reserved|processed)\b/i,
  /\b(booked|reserved) (it |that |this |the [^.]*?)?for you\b/i,
  /\b(deducted|charged|debited|taken)\b[^.]*\b(from|to) your wallet\b/i,
  /\bpaid\b/i,
  /\byour (booking|reservation) (for|at)\b/i,
  /\b(payment|booking|reservation)s? (successful|confirmed|complete[d]?|done|placed)\b/i,
  // A walk-in is only ever requested by the agent: never accepted, allocated a charger, or started charging.
  /\b(owner|station) (has |have |just )?accepted\b/i,
  /\b(walk-?in|request)\b[^.]*\b(is|was|has been|been|got) (accepted|approved by the owner|confirmed|allocated|assigned|started)\b/i,
  /\bcharging (has |have |is |was |just )?(started|begun|begins|underway|in progress)\b/i,
  /\b(charger|connector|slot) (has been |was |is )?(allocated|assigned|reserved for you)\b/i,
  /\b(walk-?in|request) (is )?(accepted|confirmed|allocated)\b/i,
];
/**
 * Broad compatibility claims: that the car works with EV Spot's stations in general ("Your Nexon is compatible with our
 * charging stations", "This vehicle works with all EV Spot chargers", "Your vehicle is supported by our network"). Compatibility
 * is per station and connector: it is only ever stated in the app's own lines, built from a station's checked chargers
 * ("Has no charger that fits your car", "Nearest compatible stations ...") and validated against the tool results. Free text
 * that claims it for the network, or for all or any station, is unsupported wherever it appears.
 */
const COMPAT_VERB = "(?:compatible|compatibility|supported|supports?|works?|fits?|usable|can charge|will charge)";
const COMPAT_SCOPE = "(?:our|all|every|any|each|the whole|the entire|entire|whole)";
const COMPAT_PLACE = "(?:charging )?(?:stations?|chargers?|charging points?|points?|network|ev spot(?:'s)?(?: (?:stations?|chargers?|network))?)";
const BROAD_COMPATIBILITY_CLAIMS: RegExp[] = [
  new RegExp(`\\b${COMPAT_VERB}\\b[^.\\n]*\\b${COMPAT_SCOPE}\\b[^.\\n]*\\b${COMPAT_PLACE}\\b`, "i"),
  new RegExp(`\\b${COMPAT_SCOPE}\\b[^.\\n]*\\b${COMPAT_PLACE}\\b[^.\\n]*\\b${COMPAT_VERB}\\b`, "i"),
  /\b(?:compatible|supported|works?|usable)\s+(?:with|by|on|at)\s+(?:the\s+|our\s+)?(?:ev spot|network)\b/i,
  /\b(?:ev spot|our network|the network)\b[^.\n]*\b(?:supports?|works? with|is compatible with)\b[^.\n]*\b(?:car|vehicle|ev)\b/i,
];
/** Statements that availability is physically verified or certain. EV Spot only has the owner's status and its own records. */
const VERIFICATION_CLAIMS =
  /\b(physically )?verified\b|\bguarantee[ds]?\b|\bdefinitely (free|available|open)\b|\bcertainly (free|available)\b|\bconfirmed (free|available)\b|\breal[- ]time\b|\blive (availability|status|data shows)\b|\bfor sure\b/i;
const COMPAT_WORDS = /\b(compatible|incompatible|compatibility|supported|supports?|works? with|fits?)\b/i;
const CLAIM_WORDS = /\b(available|availability|free|busy|occupied|offline|in use|reserved|price|cost|cheap\w*|tariff|₹|rupees?|km|kw|kwh|minutes?|min|slot|slots|book\w*|pay\w*|wallet|confirmed)\b/i;
const FIXED_LINES = new Set<string>([
  ...Object.values(TEMPLATES),
  ...Object.values(SESSION_TEMPLATES),
  ...allActionWording(),
  "Closest alternatives:",
  "Slots can be taken at any moment; booking checks again before anything is charged.",
]);
const OCCUPANCY_TEXT: Record<string, string> = {
  free: "no session or booking recorded",
  walk_in_session: "in use (walk-in session)",
  booking_in_progress: "in use (booked session)",
  booking_slot_now: "reserved (a booked slot is running now)",
};

export function checkGrounding(text: string, executed: ExecutedTool[], clarification?: Clarification): GroundingReport {
  const f = typedFacts(executed, clarification);
  const problems: string[] = [];
  const unsupported: string[] = [];
  const actions: string[] = [];
  const bad = (line: string, why: string, figure?: string) => {
    problems.push(`${why} — in: "${line.slice(0, 160)}"`);
    if (figure !== undefined) unsupported.push(figure);
  };
  /** A figure claim of a given type: must equal the expected fact. */
  const expectFig = (line: string, type: string, got: string, want: string | undefined) => {
    if (want === undefined || got !== want) bad(line, `${type} ${got} has no matching fact${want !== undefined ? ` (fact: ${want})` : ""}`, got);
  };
  /** Digits left after every recognised part of the line was removed. */
  const leftover = (line: string, rest: string) => {
    for (const d of rest.match(/\d+(\.\d+)?/g) ?? []) bad(line, `untyped figure ${d}`, d);
  };
  const station = (name: string) => f.stations.get(norm(name));
  const stripConnectors = (s: string) => [...f.connectorTypes].sort((a, b) => b.length - a.length).reduce((acc, c) => acc.split(c).join(" "), s);

  const checkStationLine = (line: string, name: string, body: string, position?: string) => {
    const st = station(name);
    if (!st) return bad(line, `unknown station "${name}"`);
    if (position !== undefined && !f.shownLists.some((list) => list[Number(position) - 1] === st.name)) bad(line, `position ${position} is not where "${name}" was shown`, position);
    let rest = body;
    const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
      const m = rest.match(re);
      if (m) {
        fn(m);
        rest = rest.replace(m[0], " ");
      }
    };
    take(/(\d+(?:\.\d+)?) km away in a straight line/, (m) => expectFig(line, "straight-line km", m[1]!, st.straightKm));
    take(/about (\d+) min \((\d+(?:\.\d+)?) km\) by road/, (m) => {
      expectFig(line, "road minutes", m[1]!, st.roadMin);
      expectFig(line, "road km", m[2]!, st.roadKm);
    });
    take(/₹(\d+\.\d{2})\/kWh/, (m) => expectFig(line, "₹/kWh", m[1]!, st.tariff));
    take(/up to (\d+(?:\.\d+)?) kW/, (m) => expectFig(line, "max compatible kW", m[1]!, st.powerKw));
    take(/charger power not stated/, () => st.powerKw !== undefined && bad(line, `says power not stated, fact: ${st.powerKw} kW`));
    take(/likely has a free charger \(owner says available; (\d+) fitting chargers? with no session or booking recorded\)/, (m) => {
      if (st.likely !== true) bad(line, "claims likely available, fact: not likely available");
      expectFig(line, "free fitting chargers", m[1]!, st.freeFitting);
    });
    take(/owner reports (available|busy|offline)/, (m) => m[1] !== st.owner && bad(line, `owner status ${m[1]}, fact: ${st.owner}`));
    take(
      /every fitting charger has a session or booking recorded now/,
      () => (st.likely !== false || st.owner !== "available" || st.freeFitting !== "0") && bad(line, "claims every fitting charger is taken, facts disagree"),
    );
    take(/availability not known/, () => st.owner !== undefined && st.freeFitting !== undefined && bad(line, "says availability not known, but the facts are known"));
    leftover(line, rest);
    if (CLAIM_WORDS.test(rest.replace(/[;.\s]+/g, " ").replace(/ by road|in a straight line/g, ""))) bad(line, `unrecognised claim: "${rest.trim()}"`);
  };

  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  // The payment and charging lines of a session status answer: each must be a line the app builds from the session data this
  // turn returned, and a line that says paid, written off, started or finished must be backed by that data.
  const sessions = executed.flatMap((e) => (e.ok && e.tool === "get_session_status" ? (e.data as SessionStatusData).sessions : []));
  const sessionLines = new Set(executed.flatMap((e) => (e.ok && e.tool === "get_session_status" ? sessionStatusReply(e.data as SessionStatusData).split("\n") : [])));
  for (const line of lines) {
    if (sessionLines.has(line)) {
      const internal = internalDetail(line);
      if (internal) bad(line, `internal detail "${internal}"`);
      if (/^Energy payment: paid/.test(line) && !sessions.some((x) => x.payment?.status === "paid")) bad(line, "says paid, but no session's payment status is paid");
      if (/written off/.test(line) && !sessions.some((x) => x.payment?.status === "written_off" || x.status === "written_off")) bad(line, "says written off, but nothing is written off");
      if (/^Charging is recorded as started/.test(line) && !sessions.some((x) => x.charging?.state === "charging")) bad(line, "says charging started, but no session is charging");
      if (/^Charging is recorded as finished/.test(line) && !sessions.some((x) => x.charging?.state === "finished")) bad(line, "says charging finished, but no session is finished");
      if (/station, entered by the owner/.test(line) && !sessions.some((x) => x.charging?.estimate?.source === "station_reported_estimate"))
        bad(line, "calls an estimate station-reported, but none is");
      if (/from your booking request/.test(line) && !sessions.some((x) => x.charging?.estimate?.source === "booking_request_estimate")) bad(line, "calls an estimate a booking request's, but none is");
      continue;
    }
    for (const re of ACTION_CLAIMS) {
      const action = line.match(re);
      if (action) {
        actions.push(action[0]);
        bad(line, `action claim "${action[0]}"`);
        break;
      }
    }
    if (!FIXED_LINES.has(line)) {
      const broad = BROAD_COMPATIBILITY_CLAIMS.map((re) => line.match(re)).find(Boolean);
      if (broad) bad(line, `broad compatibility claim "${broad[0]}": compatibility is per station`);
    }
    const verified = line.match(VERIFICATION_CLAIMS);
    if (verified) bad(line, `claims verified availability "${verified[0]}"`);
    const internal = internalDetail(line);
    if (internal) bad(line, `internal detail "${internal}"`);
    if (FIXED_LINES.has(line)) continue;
    if (f.errorMessages.has(line)) {
      leftover(line, line);
      continue;
    }
    if (f.clarification && line === normText(f.clarification.message)) {
      let rest = line;
      const shown = f.clarification.values?.shown;
      const required = f.clarification.values?.required;
      const m1 = rest.match(/I only showed (\d+) stations?\. Which one do you mean \(1(?:–(\d+))?\)\?/);
      if (m1) {
        expectFig(line, "stations shown", m1[1]!, shown === undefined ? undefined : num(shown));
        if (m1[2]) expectFig(line, "stations shown", m1[2], shown === undefined ? undefined : num(shown));
        rest = rest.replace(m1[0], " ").replace(/\(1/, "");
      }
      const m3 = rest.match(/Tell me its number from the list \(1–(\d+)\)/);
      if (m3) {
        expectFig(line, "stations shown", m3[1]!, shown === undefined ? undefined : num(shown));
        rest = rest.replace(m3[0], " ");
      }
      const m4 = rest.match(/^I showed (\d+) stations\. Which two do you mean\?/);
      if (m4) {
        expectFig(line, "stations shown", m4[1]!, shown === undefined ? undefined : num(shown));
        rest = rest.replace(m4[0], " ");
      }
      const m2 = rest.match(/Which (\d+) different stations/);
      if (m2) {
        expectFig(line, "stations needed", m2[1]!, required === undefined ? undefined : num(required));
        rest = rest.replace(m2[0], " ");
      }
      leftover(line, rest);
      continue;
    }

    let m: RegExpMatchArray | null;
    // Station search heading.
    if ((m = line.match(/^(Nearest|Cheapest|Fastest) compatible stations(?: for your (.+?))?(?: \((.+)\))?:$/))) {
      const sort = m[1]!.toLowerCase();
      const fd = f.finds.find((d) => (d.basis?.sortBy ?? "nearest") === sort);
      if (!fd) {
        bad(line, `heading says ${sort}, no search was sorted that way`);
        continue;
      }
      let rest = m[3] ?? "";
      if (m[2] && fd.vehicle && norm(m[2]) !== norm(fd.vehicle.nickname)) bad(line, `car "${m[2]}" is not the searched car`);
      const take = (re: RegExp, fn: (x: RegExpMatchArray) => void) => {
        const x = rest.match(re);
        if (x) {
          fn(x);
          rest = rest.replace(x[0], " ");
        }
      };
      take(/likely to have a free charger now/, () => !fd.basis?.onlyLikelyAvailable && bad(line, "heading claims a likely-available filter that was not used"));
      take(/within (\d+(?:\.\d+)?) km/, (x) => expectFig(line, "distance filter km", x[1]!, fd.basis?.maxDistanceKm ? num(fd.basis.maxDistanceKm) : undefined));
      take(/with (\d+(?:\.\d+)?) kW or more/, (x) => expectFig(line, "power filter kW", x[1]!, fd.basis?.minPowerKw ? num(fd.basis.minPowerKw) : undefined));
      leftover(line, rest);
      continue;
    }
    // Numbered station line (search results) or unnumbered (comparison).
    if ((m = line.match(/^(\d+)\. (.+?) — (.+)\.$/))) {
      checkStationLine(line, m[2]!, m[3]!, m[1]);
      continue;
    }
    if ((m = line.match(/^(.+?) — (.+)\.$/))) {
      checkStationLine(line, m[1]!, m[2]!);
      continue;
    }
    // Typed reasons for an empty result.
    if ((m = line.match(/^No compatible station is within (\d+(?:\.\d+)?) km\. The nearest is (\d+(?:\.\d+)?) km away in a straight line\.$/))) {
      const d = f.finds.flatMap((x) => x.unmet?.details ?? []).find((x) => x.kind === "max_distance") as { requestedKm: number; nearestKm: number } | undefined;
      expectFig(line, "distance filter km", m[1]!, d && num(d.requestedKm));
      expectFig(line, "nearest km", m[2]!, d && num(d.nearestKm));
      continue;
    }
    const scopeRe = /^(?:Among the (\d+) nearest compatible stations searched \(all within about (\d+(?:\.\d+)?) km\), )?(.*)$/;
    const scoped = line.match(scopeRe)!;
    const scopeOk = () => {
      if (!scoped[1]) return;
      const fd = f.finds.find((x) => x.searchScope.truncated);
      expectFig(line, "stations searched", scoped[1], fd?.searchScope.stationsSearched !== undefined ? num(fd.searchScope.stationsSearched) : undefined);
      expectFig(line, "searched radius km", scoped[2]!, fd?.searchScope.searchedRadiusKm != null ? num(fd.searchScope.searchedRadiusKm) : undefined);
    };
    const body = scoped[3]!;
    if ((m = body.match(/^(?:T|t)here is no compatible charger of (\d+(?:\.\d+)?) kW or more\. The fastest stated is (\d+(?:\.\d+)?) kW\.$/))) {
      const d = f.finds.flatMap((x) => x.unmet?.details ?? []).find((x) => x.kind === "min_power") as { requestedKw: number; fastestKw: number | null } | undefined;
      scopeOk();
      expectFig(line, "power filter kW", m[1]!, d && num(d.requestedKw));
      expectFig(line, "fastest kW", m[2]!, d?.fastestKw != null ? num(d.fastestKw) : undefined);
      continue;
    }
    if ((m = body.match(/^(?:N|n)o compatible station states its charger power, so none can be shown as (\d+(?:\.\d+)?) kW or more\.$/))) {
      const d = f.finds.flatMap((x) => x.unmet?.details ?? []).find((x) => x.kind === "min_power") as { requestedKw: number; fastestKw: number | null } | undefined;
      scopeOk();
      expectFig(line, "power filter kW", m[1]!, d && d.fastestKw === null ? num(d.requestedKw) : undefined);
      continue;
    }
    if (/^(?:N|n)o compatible station is likely available right now: none has both the owner's status "available" and a fitting charger with no session or booking recorded in EV Spot\.$/.test(body)) {
      scopeOk();
      if (!f.finds.some((x) => x.unmet?.details.some((d) => d.kind === "likely_available"))) bad(line, "says none is likely available, but no search found that");
      continue;
    }
    if (/^(?:S|s)ome compatible stations meet each of these preferences, but none meets all of them together\.$/.test(body)) {
      scopeOk();
      if (!f.finds.some((x) => x.unmet?.details.some((d) => d.kind === "combination"))) bad(line, "combination reason without a matching result");
      continue;
    }
    if ((m = line.match(/^No approved EV Spot station has a (.+) charger right now\.$/))) {
      if (!f.finds.some((x) => x.unmet?.details.some((d) => d.kind === "none_compatible"))) bad(line, "says no compatible station exists, no search found that");
      continue;
    }
    // Search scope note.
    if ((m = line.match(/^Searched (only )?the (\d+) nearest compatible stations EV Spot returned \(all within about (\d+(?:\.\d+)?) km\)\. (.+)$/))) {
      const fd = f.finds.find((x) => x.searchScope.truncated);
      expectFig(line, "stations searched", m[2]!, fd?.searchScope.stationsSearched !== undefined ? num(fd.searchScope.stationsSearched) : undefined);
      expectFig(line, "searched radius km", m[3]!, fd?.searchScope.searchedRadiusKm != null ? num(fd.searchScope.searchedRadiusKm) : undefined);
      const tail = m[4]!.replace(
        /best of those (\d+)/,
        (_x, n: string) => (expectFig(line, "stations searched", n, fd?.searchScope.stationsSearched !== undefined ? num(fd.searchScope.stationsSearched) : undefined), "best of those"),
      );
      if (!!m[1] === fd?.searchScope.networkWide) bad(line, "network-wide wording does not match the search scope");
      leftover(line, tail);
      continue;
    }
    // Charger availability line.
    if ((m = line.match(/^(.+?) \(owner reports (available|busy|offline)\): (.+)\.$/))) {
      const st = station(m[1]!);
      if (!st) {
        bad(line, `unknown station "${m[1]}"`);
        continue;
      }
      if (st.owner !== m[2]) bad(line, `owner status ${m[2]}, fact: ${st.owner}`);
      for (const part of m[3]!.split("; ")) {
        const c = part.match(/^C(\d+) (.+?)(?: (\d+(?:\.\d+)?) kW)?: (.+?)( \(doesn't fit your car\))?$/);
        if (!c) {
          bad(line, `unrecognised charger text "${part}"`);
          continue;
        }
        const ch = st.chargers.get(c[1]!);
        if (!ch) {
          bad(line, `charger C${c[1]} not in the result`, c[1]);
          continue;
        }
        if (c[2] !== ch.connector) bad(line, `C${c[1]} connector ${c[2]}, fact: ${ch.connector}`);
        if (c[3] !== undefined) expectFig(line, `C${c[1]} kW`, c[3], ch.powerKw);
        else if (ch.powerKw !== undefined) bad(line, `C${c[1]} power left out`);
        if (c[4] !== OCCUPANCY_TEXT[ch.occupancy]) bad(line, `C${c[1]} occupancy "${c[4]}", fact: ${ch.occupancy}`);
        if (!!c[5] !== (ch.fits === false)) bad(line, `C${c[1]} fit claim does not match`);
      }
      continue;
    }
    if ((m = line.match(/^(One station|(\d+) stations) can't be used right now\.$/))) {
      expectFig(line, "unusable stations", m[2] ?? "1", f.unusableCounts.has(m[2] ?? "1") ? (m[2] ?? "1") : undefined);
      continue;
    }
    // Slots.
    if ((m = line.match(/^Free one-hour slots(?: at (.+?))? on (.+?)(?:, charger C(\d+) only)?(?:, ((?:starting|covering) [^,(]+?))? \(station's local time\):$/))) {
      // The heading names a charger, and a time of day, exactly when the list was narrowed to them.
      const s = f.slots.find((x) => x.day === m![2] && x.only === m![3] && x.window === m![4] && (!m![1] || x.stationName === norm(m![1])));
      if (!s) bad(line, `no slot result for ${m[1] ?? "the station"} on ${m[2]}${m[3] ? `, charger C${m[3]} only` : ""}${m[4] ? `, ${m[4]}` : ""}`);
      continue;
    }
    if ((m = line.match(/^C(\d+) \((.+?)(?:, (\d+(?:\.\d+)?) kW)?\): (.+)$/))) {
      const s = f.slots.find((x) => x.chargers.has(m![1]!));
      const ch = s?.chargers.get(m[1]!);
      if (!ch) {
        bad(line, `charger C${m[1]} not in a slot result`, m[1]);
        continue;
      }
      if (m[2] !== ch.connector) bad(line, `C${m[1]} connector ${m[2]}, fact: ${ch.connector}`);
      if (m[3] !== undefined) expectFig(line, `C${m[1]} kW`, m[3], ch.powerKw);
      if (m[4] === "no free slots that day" || m[4] === "no free slots in that time") {
        if ((m[4] === "no free slots in that time") !== !!s!.window) bad(line, "the wording does not match whether a time of day was asked for");
        if (ch.times.size) bad(line, `says no free slots, fact: ${ch.times.size}`);
      } else {
        for (const t of m[4]!.split(", ")) if (!ch.times.has(t)) bad(line, `slot time ${t} not free on C${m[1]}`, t);
        if (m[4]!.split(", ").length !== ch.times.size) bad(line, `lists ${m[4]!.split(", ").length} slots, fact: ${ch.times.size}`);
      }
      continue;
    }
    // Comparison.
    if ((m = line.match(/^(.+?)\(Among the compared stations only\.\)$/))) {
      const cd = f.compares[0];
      if (!cd) {
        bad(line, "comparison summary without a comparison");
        continue;
      }
      const nameOf = (id: string | null) => (id ? norm(cd.stations.find((s) => s.stationId === id)?.name ?? "") : null);
      const checks: [RegExp, string | null][] = [
        [/Nearest: (.+?)\./, nameOf(cd.best.nearest)],
        [/Cheapest: (.+?)\./, nameOf(cd.best.cheapest)],
        [/Fastest: (.+?)\./, nameOf(cd.best.fastest)],
      ];
      for (const [re, want] of checks) {
        const x = m[1]!.match(re);
        if (x && x[1] !== want) bad(line, `${re.source.split(":")[0]} is ${x[1]}, fact: ${want}`);
      }
      const likely = m[1]!.match(/Nearest likely to have a free charger: (.+?)\./);
      if (likely && likely[1] !== (nameOf(cd.best.nearestLikelyAvailable) ?? "none of these")) bad(line, `likely-available pick ${likely[1]} does not match`);
      continue;
    }
    if (
      (m = line.match(
        /^(.+?): (Not a station you can use right now\.|Has no charger that fits your (.+) car\.|Not among your (\d+) nearest compatible stations, so its distance was not worked out\.)$/,
      ))
    ) {
      if (m[4] !== undefined) expectFig(line, "nearby limit", m[4], f.compares[0]?.nearbyLimit !== undefined ? num(f.compares[0].nearbyLimit) : undefined);
      continue;
    }
    // Vehicle.
    if ((m = line.match(/^Your selected car is (.+?)(?: \((.+?)\))?: (.+?) connector(?:, (\d+(?:\.\d+)?) kWh battery)?\. EV Spot doesn't record its make, model or maximum charging power\.$/))) {
      const v = f.vehicles.find((x) => norm(x.nickname) === norm(m![1]!));
      if (!v) {
        bad(line, `car "${m[1]}" not in the result`);
        continue;
      }
      if (m[2] && norm(m[2]) !== norm(v.registrationNumber ?? "")) bad(line, "registration does not match");
      if (m[3] !== v.connectorType) bad(line, `connector ${m[3]}, fact: ${v.connectorType}`);
      if (m[4] !== undefined) expectFig(line, "battery kWh", m[4], v.batteryKwh !== undefined ? num(v.batteryKwh) : undefined);
      continue;
    }
    // Anything else (e.g. the model's own sentence): no figures and no claim words. Compatibility wording is a claim word here:
    // it is only ever stated in the recognised lines above, built from a station's checked chargers and validated against the
    // tool results (the model's own sentence cannot even name a station).
    const rest = stripConnectors(line);
    leftover(line, rest);
    if (CLAIM_WORDS.test(rest)) bad(line, `claim wording outside a recognised result line`);
    else if (COMPAT_WORDS.test(rest)) bad(line, `compatibility wording outside a recognised result line: compatibility is per station and connector`);
  }
  return { ok: problems.length === 0, problems, unsupportedFigures: unsupported, actionClaims: actions };
}
