import { z } from "zod";
import type { LlmToolDefinition } from "../../llm/interfaces/ILlmProvider.js";
import { findStationsArgs } from "../tools/findStations.tool.js";
import type { NormalizationSpec } from "./normalizeArgs.js";
import { type Clarification, type RefState, resolveStationRefs, type StationRef } from "./references.js";

/**
 * The tools as the model sees them. Same names as the internal tools (tools/), but every station argument is a reference
 * ("1", "2", ... or "selected"), never an id: the model cannot pick an arbitrary station. `toInternal` turns validated
 * model arguments into the internal tool's arguments, resolving references against this conversation's state only.
 */

const ref = z
  .union([z.number().int().min(1).max(20), z.literal("selected")])
  .describe('A station: its number in the latest list shown to the driver (1, 2, 3 ...), or "selected" for the station selected on the map.');

export interface ModelTool {
  name: string;
  description: string;
  schema: z.ZodType;
  normalization: NormalizationSpec;
  /** Model arguments (already validated) -> internal tool arguments, or a question for the driver. */
  toInternal(args: unknown, state: RefState, now: Date): { ok: true; args: Record<string, unknown> } | { ok: false; clarification: Clarification };
}

const define = <S extends z.ZodType>(
  t: Omit<ModelTool, "schema" | "toInternal"> & { schema: S; toInternal: (args: z.output<S>, state: RefState, now: Date) => ReturnType<ModelTool["toInternal"]> },
): ModelTool => t as unknown as ModelTool;

export const MODEL_TOOLS: ModelTool[] = [
  define({
    name: "get_selected_vehicle",
    description: "Get the driver's selected car: nickname, connector type and battery size. No arguments.",
    schema: z.object({}).strict(),
    normalization: {},
    toInternal: () => ({ ok: true, args: {} }),
  }),
  define({
    name: "find_compatible_stations",
    description:
      "Find, search or list charging stations that fit the driver's car. Use it for any request for stations: nearest, cheapest or fastest (sortBy), with a free charger now (onlyLikelyAvailable: true), within a distance (maxDistanceKm), above a charger power (minPowerKw), or how many to show (limit, 1-5). Leave out anything the driver did not ask for.",
    schema: findStationsArgs,
    normalization: {
      numbers: ["maxDistanceKm", "minPowerKw", "limit"],
      booleans: ["onlyLikelyAvailable"],
      zeroMeansUnset: ["maxDistanceKm", "minPowerKw", "limit"],
      optional: ["sortBy", "onlyLikelyAvailable", "maxDistanceKm", "minPowerKw", "limit"],
    },
    toInternal: (args) => ({ ok: true, args }),
  }),
  define({
    name: "get_charger_availability",
    description: "Check the chargers of 1 to 5 stations ALREADY in the latest list (by number) or the selected station. Not for finding stations: use find_compatible_stations for that.",
    schema: z.object({ stations: z.array(ref).min(1).max(5) }).strict(),
    normalization: { arrays: ["stations"], refs: ["stations"] },
    toInternal: (args, state, now) => {
      const r = resolveStationRefs(args.stations as StationRef[], state, now);
      return r.ok ? { ok: true, args: { stationIds: r.stations.map((s) => s.stationId) } } : r;
    },
  }),
  define({
    name: "get_booking_slots",
    description:
      'Free one-hour booking slots on a day at one station ALREADY in the latest list (by number) or the selected station. date: "today", "tomorrow" or YYYY-MM-DD. charger: a charger number (C1 = 1). Does not book.',
    schema: z
      .object({
        station: ref,
        date: z.union([z.enum(["today", "tomorrow"]), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use "today", "tomorrow" or YYYY-MM-DD.')]),
        charger: z.number().int().min(1).max(21).optional().describe("Charger number as shown to the driver: C1 is 1."),
      })
      .strict(),
    normalization: { refs: ["station"], numbers: ["charger"], optional: ["charger"], days: ["date"] },
    toInternal: (args, state, now) => {
      const r = resolveStationRefs([args.station as StationRef], state, now);
      if (!r.ok) return r;
      return { ok: true, args: { stationId: r.stations[0]!.stationId, date: args.date, ...(args.charger !== undefined ? { chargerIndex: args.charger - 1 } : {}) } };
    },
  }),
  define({
    name: "compare_stations",
    description: "Compare 2 to 5 stations ALREADY in the latest list (by number) or the selected station, side by side.",
    schema: z.object({ stations: z.array(ref).min(2).max(5) }).strict(),
    normalization: { arrays: ["stations"], refs: ["stations"] },
    toInternal: (args, state, now) => {
      const r = resolveStationRefs(args.stations as StationRef[], state, now, 2);
      return r.ok ? { ok: true, args: { stationIds: r.stations.map((s) => s.stationId) } } : r;
    },
  }),
];

export const modelToolByName = (name: unknown): ModelTool | undefined => (typeof name === "string" ? MODEL_TOOLS.find((t) => t.name === name) : undefined);

/** What the model is given: JSON Schema generated from the same strict schemas that validate its calls. */
export const modelToolDefinitions = (): LlmToolDefinition[] =>
  MODEL_TOOLS.map((t) => {
    const { $schema: _ignored, ...parameters } = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
    return { name: t.name, description: t.description, parameters };
  });
