import { describe, expect, it } from "vitest";
import { agentContextSchema } from "./agentContext.js";

describe("agentContextSchema (what the web app sends with a request)", () => {
  it("accepts the selected car and the location, and nothing is required", () => {
    expect(agentContextSchema.parse({})).toEqual({});
    expect(agentContextSchema.parse({ selectedCarId: "64B0000000000000000000C1", location: { lat: 9.98, lng: 76.28, accuracyM: 12 } })).toEqual({
      selectedCarId: "64b0000000000000000000c1",
      location: { lat: 9.98, lng: 76.28, accuracyM: 12 },
    });
  });

  it.each([
    ["a user id (identity never comes from the request)", { userId: "64b000000000000000000001" }],
    ["a role", { role: "admin" }],
    ["a car id that is not an id", { selectedCarId: "my-car" }],
    ["an impossible latitude", { location: { lat: 91, lng: 0 } }],
    ["extra location fields", { location: { lat: 1, lng: 1, city: "Kochi" } }],
  ])("refuses %s", (_l, value) => {
    expect(agentContextSchema.safeParse(value).success).toBe(false);
  });
});

describe("selectedStationId: an id, null, or left out", () => {
  const id = "64B0000000000000000000D2";
  it("an id is accepted (and lower-cased)", () => {
    expect(agentContextSchema.parse({ selectedStationId: id })).toEqual({ selectedStationId: id.toLowerCase() });
  });
  it("null is accepted and stays null: it means 'nothing selected'", () => {
    expect(agentContextSchema.parse({ selectedStationId: null })).toEqual({ selectedStationId: null });
  });
  it("leaving it out stays left out: it means 'no change'", () => {
    const parsed = agentContextSchema.parse({});
    expect("selectedStationId" in parsed).toBe(false);
  });
  it.each([
    ["an empty string", ""],
    ["a name", "Marine Drive Hub"],
    ["a number", 7],
    ["a boolean", false],
  ])("refuses %s", (_l, v) => {
    expect(agentContextSchema.safeParse({ selectedStationId: v }).success).toBe(false);
  });
});
