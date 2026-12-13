/*
 * Station references. The model never sees or sends a station id: it refers to "1", "2", ... (a position in the latest
 * list shown to the driver) or "selected" (the station the driver selected on the map). They are resolved here, only
 * against this driver's own conversation state. Anything missing, outdated or ambiguous becomes a question to the driver.
 */

import type { TimeWindow } from "./timeWindow.js";

export type StationRef = number | "selected";

export interface RefState {
  lastResults: { position: number; stationId: string; name: string }[];
  lastResultsAt?: Date;
  selectedStation?: { stationId: string; name: string };
  /** The free slots last shown: at which station and for which day, so a follow-up can mean the same ones. */
  lastSlots?: {
    stationId: string;
    name: string;
    date: string;
    at: Date;
    /** The one charger the driver asked for (0 is C1), and the time of day: a follow-up keeps them. */
    chargerIndex?: number;
    window?: TimeWindow;
    /** The charger numbers listed for this station (1 is C1). */
    listedChargers?: number[];
  };
  /** A slot lookup waiting for the driver to say what they meant. Survives a few unrelated messages (orchestrator.ts). */
  pendingSlots?: {
    /** Not yet known while the driver is being asked which station. */
    stationId?: string;
    name: string;
    date: string;
    /** The message that was unclear, and whether it carried on from the slots before it. */
    text: string;
    continuing: boolean;
    ask: "charger" | "meridiem" | "vague" | "station";
    /** The number in the "C2" asked about. */
    charger?: number;
    /** What the driver has already answered about the charger. */
    answeredCharger?: number | "car" | "all";
    /** How many unrelated messages have come in since the question, and the map selection when it was asked. */
    skipped?: number;
    selectedId?: string;
    at: Date;
  };
}

export interface Clarification {
  code: "NO_RESULTS" | "STALE_RESULTS" | "OUT_OF_RANGE" | "NO_SELECTION" | "SAME_STATION" | "AMBIGUOUS" | "AMBIGUOUS_TIME" | "AMBIGUOUS_CHARGER";
  message: string;
  /** The figures in `message`, as typed values: how many stations were shown, or how many different ones are needed. */
  values?: { shown?: number; required?: number };
}

export type ResolveResult = { ok: true; stations: { stationId: string; name: string }[] } | { ok: false; clarification: Clarification };

/** Results older than this may have changed (availability, prices, even whether the station is usable). */
export const RESULTS_MAX_AGE_MS = 30 * 60_000;

export function resolveStationRefs(refs: StationRef[], state: RefState, now: Date, minDistinct = 1): ResolveResult {
  const out: { stationId: string; name: string }[] = [];
  for (const ref of refs) {
    if (ref === "selected") {
      if (!state.selectedStation)
        return { ok: false, clarification: { code: "NO_SELECTION", message: "No station is selected on the map. Select one on the map, or tell me its number from the list." } };
      out.push(state.selectedStation);
      continue;
    }
    if (state.lastResults.length === 0) {
      return { ok: false, clarification: { code: "NO_RESULTS", message: "I haven't shown you any stations in this conversation yet. Ask me to find stations first, or select one on the map." } };
    }
    if (!state.lastResultsAt || now.getTime() - state.lastResultsAt.getTime() > RESULTS_MAX_AGE_MS) {
      return {
        ok: false,
        clarification: { code: "STALE_RESULTS", message: "The station list I showed earlier is out of date and may have changed. Ask me to search again, and then tell me which one you mean." },
      };
    }
    const hit = state.lastResults.find((r) => r.position === ref);
    if (!hit) {
      const n = state.lastResults.length;
      return {
        ok: false,
        clarification: { code: "OUT_OF_RANGE", message: `I only showed ${n} station${n === 1 ? "" : "s"}. Which one do you mean (1${n > 1 ? `–${n}` : ""})?`, values: { shown: n } },
      };
    }
    out.push({ stationId: hit.stationId, name: hit.name });
  }
  const distinct = [...new Map(out.map((s) => [s.stationId, s])).values()];
  if (distinct.length < minDistinct) {
    return {
      ok: false,
      clarification: { code: "SAME_STATION", message: `Those all refer to the same station. Which ${minDistinct} different stations do you mean?`, values: { required: minDistinct } },
    };
  }
  return { ok: true, stations: distinct };
}
