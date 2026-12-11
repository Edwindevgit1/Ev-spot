/*
 * Station ranking: plain TypeScript over values the EV Spot server returned. The model picks the criterion; it never
 * supplies or adjusts a distance, price, power or availability, and nothing here invents one.
 */

export type SortBy = "nearest" | "cheapest" | "fastest";
export type OwnerReportedStatus = "available" | "busy" | "offline";

export interface Candidate {
  stationId: string;
  stationCode?: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Straight-line distance from the driver, as the EV Spot server computed it. */
  straightLineKm: number;
  tariffPaisePerKwh: number;
  /** The highest stated power among the chargers that fit the car. Absent when no fitting charger states its power. */
  maxCompatiblePowerKw?: number;
  compatibleChargers: number;
  /** Fitting chargers with no EV Spot session or booking recorded on them now. */
  recordedFreeCompatibleChargers: number;
  ownerReportedStatus: OwnerReportedStatus;
}

export interface Preferences {
  sortBy: SortBy;
  onlyLikelyAvailable: boolean;
  maxDistanceKm?: number;
  minPowerKw?: number;
  limit: number;
}

export interface Ranked extends Candidate {
  rank: number;
  likelyAvailable: boolean;
}

/** What the candidates are: every compatible station, or only the nearest few the server returned. */
export interface SearchScope {
  truncated: boolean;
  searched: number;
  /** When truncated: the farthest searched station's straight-line distance. Every closer compatible station was searched. */
  radiusKm?: number;
}

export interface RankingResult {
  sortBy: SortBy;
  /** Compatible stations looked at. */
  considered: number;
  /** How many met every preference. */
  matched: number;
  stations: Ranked[];
  /** Set when nothing met every preference: why (as text and as typed values), and the closest valid alternatives. */
  unmet: { reasons: string[]; details: UnmetDetail[]; alternatives: Ranked[] } | null;
}

/** Why nothing matched, as typed values: the text in `reasons` is rendered from these. */
export type UnmetDetail =
  { kind: "max_distance"; requestedKm: number; nearestKm: number } | { kind: "min_power"; requestedKw: number; fastestKw: number | null } | { kind: "likely_available" } | { kind: "combination" };

/**
 * "Likely available": the owner says the station is available AND EV Spot records a fitting charger as free. Neither is
 * physical verification, and the agent must present it that way.
 */
export const isLikelyAvailable = (c: Candidate): boolean => c.ownerReportedStatus === "available" && c.recordedFreeCompatibleChargers > 0;

const byId = (a: Candidate, b: Candidate) => (a.stationId < b.stationId ? -1 : a.stationId > b.stationId ? 1 : 0);
/** Higher power first; a charger whose power is not stated comes last. */
const byPowerDesc = (a: Candidate, b: Candidate) => (b.maxCompatiblePowerKw ?? -1) - (a.maxCompatiblePowerKw ?? -1);

const COMPARE: Record<SortBy, (a: Candidate, b: Candidate) => number> = {
  nearest: (a, b) => a.straightLineKm - b.straightLineKm || a.tariffPaisePerKwh - b.tariffPaisePerKwh || byPowerDesc(a, b) || byId(a, b),
  cheapest: (a, b) => a.tariffPaisePerKwh - b.tariffPaisePerKwh || a.straightLineKm - b.straightLineKm || byId(a, b),
  fastest: (a, b) => byPowerDesc(a, b) || a.straightLineKm - b.straightLineKm || byId(a, b),
};

interface Filter {
  test: (c: Candidate) => boolean;
  /** Why no candidate passes this filter on its own, as typed values. */
  detail: (all: Candidate[]) => UnmetDetail;
}

/** The text for a typed reason. */
const reasonText = (d: UnmetDetail, scope?: SearchScope): string => {
  switch (d.kind) {
    case "max_distance":
      // Always true of the whole network: the searched stations are the nearest ones, so the nearest overall is among them.
      return `No compatible station is within ${d.requestedKm} km. The nearest is ${d.nearestKm} km away in a straight line.`;
    case "min_power":
      return d.fastestKw !== null
        ? scoped(scope, `there is no compatible charger of ${d.requestedKw} kW or more. The fastest stated is ${d.fastestKw} kW.`)
        : scoped(scope, `no compatible station states its charger power, so none can be shown as ${d.requestedKw} kW or more.`);
    case "likely_available":
      return scoped(scope, 'no compatible station is likely available right now: none has both the owner\'s status "available" and a fitting charger with no session or booking recorded in EV Spot.');
    case "combination":
      return scoped(scope, "some compatible stations meet each of these preferences, but none meets all of them together.");
  }
};

/** "Among the 20 nearest ... , there is ..." when the search was cut short; otherwise the plain sentence. */
const scoped = (scope: SearchScope | undefined, sentence: string): string =>
  scope?.truncated ? `Among the ${scope.searched} nearest compatible stations searched (all within about ${scope.radiusKm} km), ${sentence}` : sentence.charAt(0).toUpperCase() + sentence.slice(1);

const filtersFor = (p: Preferences): Filter[] => {
  const f: Filter[] = [];
  if (p.maxDistanceKm !== undefined) {
    const max = p.maxDistanceKm;
    f.push({ test: (c) => c.straightLineKm <= max, detail: (all) => ({ kind: "max_distance", requestedKm: max, nearestKm: Math.min(...all.map((c) => c.straightLineKm)) }) });
  }
  if (p.minPowerKw !== undefined) {
    const min = p.minPowerKw;
    f.push({
      test: (c) => c.maxCompatiblePowerKw !== undefined && c.maxCompatiblePowerKw >= min,
      detail: (all) => {
        const stated = all.map((c) => c.maxCompatiblePowerKw).filter((p): p is number => p !== undefined);
        return { kind: "min_power", requestedKw: min, fastestKw: stated.length ? Math.max(...stated) : null };
      },
    });
  }
  if (p.onlyLikelyAvailable) f.push({ test: isLikelyAvailable, detail: () => ({ kind: "likely_available" }) });
  return f;
};

const ranked = (list: Candidate[], limit: number): Ranked[] => list.slice(0, limit).map((c, i) => ({ ...c, rank: i + 1, likelyAvailable: isLikelyAvailable(c) }));

export function rankStations(candidates: Candidate[], prefs: Preferences, scope?: SearchScope): RankingResult {
  const sorted = [...candidates].sort(COMPARE[prefs.sortBy]);
  const filters = filtersFor(prefs);
  const matching = sorted.filter((c) => filters.every((f) => f.test(c)));
  const base = { sortBy: prefs.sortBy, considered: candidates.length, matched: matching.length };

  if (matching.length > 0 || candidates.length === 0) return { ...base, stations: ranked(matching, prefs.limit), unmet: null };

  const failing = filters.filter((f) => !sorted.some(f.test));
  const details: UnmetDetail[] = failing.length ? failing.map((f) => f.detail(sorted)) : [{ kind: "combination" }];
  return { ...base, stations: [], unmet: { reasons: details.map((d) => reasonText(d, scope)), details, alternatives: ranked(sorted, prefs.limit) } };
}
