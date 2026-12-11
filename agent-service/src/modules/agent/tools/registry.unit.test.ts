import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DRIVER_ID, TOKEN } from "../../../test/stubServer.js";
import { DriverSession } from "../../auth/session/DriverSession.js";
import { UpstreamCredentials } from "../../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { createDriverTools } from "./index.js";
import { ToolRegistry } from "./registry.js";
import { defineTool, ok, type ToolContext } from "./types.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const ctx: ToolContext = {
  driver: new DriverSession(DRIVER_ID, "user", "Asha", new UpstreamCredentials(DRIVER_ID, TOKEN)),
  selectedCarId: "64b0000000000000000000c1",
  location: { lat: 9.98, lng: 76.28 },
};
const STATION = "64b0000000000000000000d1";

const throwingApi = (e: unknown) => ({ listCars: vi.fn(async () => Promise.reject(e)) }) as unknown as IEvSpotApi;
const registry = createDriverTools({} as IEvSpotApi, logger);

describe("ToolRegistry: the allowlist", () => {
  it("has exactly the read-only discovery tools", () => {
    expect(registry.names()).toEqual(["get_selected_vehicle", "find_compatible_stations", "get_charger_availability", "get_booking_slots", "compare_stations"]);
  });

  it("refuses a tool that is not on the list, without running anything", async () => {
    for (const name of ["create_booking", "pay", "run_query", "", undefined, 42]) {
      const r = await registry.execute(name, {}, ctx);
      expect(r).toMatchObject({ ok: false, error: { code: "UNKNOWN_TOOL" } });
    }
  });

  it("refuses duplicate tool names", () => {
    const t = defineTool({ name: "x", description: "x", args: z.object({}).strict(), run: async () => ok(1) });
    expect(() => new ToolRegistry([t, t], logger)).toThrow(/Duplicate/);
  });
});

describe("ToolRegistry: argument validation (before any call)", () => {
  it.each([
    ["an extra field such as a user id", "find_compatible_stations", { sortBy: "nearest", userId: "64b000000000000000000099" }],
    ["a price supplied by the model", "find_compatible_stations", { tariffPaisePerKwh: 1 }],
    ["an unknown sort", "find_compatible_stations", { sortBy: "best" }],
    ["a limit above 5", "find_compatible_stations", { limit: 50 }],
    ["a negative distance", "find_compatible_stations", { maxDistanceKm: -3 }],
    ["a distance as text", "find_compatible_stations", { maxDistanceKm: "10" }],
    ["a station id that is not one", "get_charger_availability", { stationIds: ["Marine Drive Hub"] }],
    ["too many stations", "get_charger_availability", { stationIds: Array.from({ length: 6 }, (_, i) => `64b0000000000000000000a${i}`) }],
    ["the same station twice", "compare_stations", { stationIds: [STATION, STATION] }],
    ["one station to compare", "compare_stations", { stationIds: [STATION] }],
    ["a vague date", "get_booking_slots", { stationId: STATION, date: "next friday" }],
    ["a charger index out of range", "get_booking_slots", { stationId: STATION, date: "today", chargerIndex: 99 }],
    ["a missing station", "get_booking_slots", { date: "today" }],
    ["any argument where none are taken", "get_selected_vehicle", { carId: "64b0000000000000000000c9" }],
    ["arguments that are not an object", "find_compatible_stations", [1, 2]],
    ["arguments that are not JSON", "find_compatible_stations", "{sortBy: nearest"],
  ])("INVALID_ARGUMENTS for %s", async (_label, tool, args) => {
    const r = await registry.execute(tool, args, ctx);
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENTS" } });
  });

  it("lists each problem with its field", async () => {
    const r = await registry.execute("find_compatible_stations", { limit: 0, sortBy: "best" }, ctx);
    expect(r.ok).toBe(false);
    const issues = (r as { error: { details: { issues: { path: string }[] } } }).error.details.issues.map((i) => i.path).sort();
    expect(issues).toEqual(["limit", "sortBy"]);
  });

  it("accepts arguments sent as a JSON string, and no arguments at all where all are optional", async () => {
    const api = { listCars: vi.fn(async () => []) } as unknown as IEvSpotApi;
    const r1 = await createDriverTools(api, logger).execute("find_compatible_stations", '{"sortBy":"cheapest"}', ctx);
    const r2 = await createDriverTools(api, logger).execute("find_compatible_stations", undefined, ctx);
    for (const r of [r1, r2]) expect(r).toMatchObject({ ok: false, error: { code: "NO_VEHICLES" } }); // got past validation
  });
});

describe("ToolRegistry: definitions for the model", () => {
  it("are generated from the validating schemas: strict, and with no identity, price or availability inputs", () => {
    const defs = registry.definitions();
    expect(defs.map((d) => d.name)).toEqual(registry.names());
    for (const d of defs) {
      expect(d.parameters).toMatchObject({ type: "object", additionalProperties: false });
      expect(d.parameters).not.toHaveProperty("$schema");
      // Every input field name, at any depth. Descriptions may mention prices; inputs may not carry one.
      const fields: string[] = [];
      const walk = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        const props = (node as { properties?: Record<string, unknown> }).properties;
        if (props) {
          for (const [k, v] of Object.entries(props)) {
            fields.push(k);
            walk(v);
          }
        }
        walk((node as { items?: unknown }).items);
        for (const key of ["anyOf", "oneOf"]) for (const v of (node as Record<string, unknown[]>)[key] ?? []) walk(v);
      };
      walk(d.parameters);
      const FORBIDDEN =
        /^(userId|user|driverId|role|tariff\w*|price\w*|amount\w*|\w*Paise|cost\w*|available|isAvailable|availability|distanceKm|straightLineKm|lat|lng|latitude|longitude|location|ownerReportedStatus|recordedOccupancy|status|carId)$/i;
      for (const f of fields) expect(f).not.toMatch(FORBIDDEN);
    }
    const find = defs.find((d) => d.name === "find_compatible_stations")!.parameters as { properties: Record<string, unknown>; required?: string[] };
    expect(Object.keys(find.properties).sort()).toEqual(["limit", "maxDistanceKm", "minPowerKw", "onlyLikelyAvailable", "sortBy"]);
    expect(find.required ?? []).toEqual([]);
  });
});

describe("ToolRegistry: failures from EV Spot become explainable results", () => {
  it.each([
    [new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in"), "SESSION_EXPIRED"],
    [new EvSpotApiError(404, "NOT_FOUND", "Car not found."), "NOT_FOUND"],
    [new EvSpotApiError(429, "RATE_LIMITED", "Too many"), "RATE_LIMITED"],
    [new EvSpotApiError(400, "VALIDATION", "This charger does not fit your car."), "REJECTED_BY_EVSPOT"],
    [new EvSpotUnavailableError("timeout"), "EVSPOT_UNAVAILABLE"],
    [new Error("bug"), "INTERNAL"],
  ])("%s -> %s", async (error, code) => {
    const r = await createDriverTools(throwingApi(error), logger).execute("get_selected_vehicle", {}, ctx);
    expect(r).toMatchObject({ ok: false, error: { code } });
  });

  it("keeps the EV Spot server's own message for its refusals", async () => {
    const r = await createDriverTools(throwingApi(new EvSpotApiError(400, "VALIDATION", "This charger does not fit your car.")), logger).execute("get_selected_vehicle", {}, ctx);
    expect(r).toMatchObject({ ok: false, error: { message: "This charger does not fit your car.", details: { status: 400, evspotCode: "VALIDATION" } } });
  });
});
