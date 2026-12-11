import { describe, expect, it } from "vitest";
import { assertAgentDatabase } from "./db.js";

describe("assertAgentDatabase", () => {
  it.each(["mongodb://127.0.0.1:27017/evspot_agent", "mongodb://u:p@mongo:27017/evspot_agent?authSource=admin", "mongodb://a:1,b:2/evspot_agent_test", "mongodb+srv://c.example.net/evspot_agent"])(
    "accepts the agent's own database: %s",
    (uri) => {
      expect(assertAgentDatabase(uri)).toMatch(/^evspot_agent/);
    },
  );

  it.each([
    ["the EV Spot server's database", "mongodb://127.0.0.1:27017/evspot"],
    ["no database name (Mongo would use 'test')", "mongodb://127.0.0.1:27017"],
    ["no database name, with options", "mongodb://127.0.0.1:27017/?retryWrites=true"],
    ["a look-alike prefix", "mongodb://127.0.0.1:27017/evspot_agentx"],
    ["another database", "mongodb://127.0.0.1:27017/evspot_e2e_test"],
  ])("refuses %s", (_label, uri) => {
    expect(() => assertAgentDatabase(uri)).toThrow(/Refusing to use database/);
  });

  it("never repeats the URI (it may hold a password) in its error", () => {
    expect(() => assertAgentDatabase("mongodb://admin:hunter2@db:27017/evspot")).toThrow(expect.objectContaining({ message: expect.not.stringContaining("hunter2") }));
    expect(() => assertAgentDatabase("not a uri")).toThrow(/not a valid mongodb/);
  });
});
