import { describe, expect, it } from "vitest";
import { CaptureRefused, checkCaptureSafety } from "../../scripts/capture-client-fixtures.js";
import { assertTestDatabase } from "./testDatabase.js";

const check = (env: Record<string, string | undefined>) => checkCaptureSafety(env, assertTestDatabase);
const DEFAULT = "mongodb://127.0.0.1:27018/evspot_agent_fixturecapture_test";

describe("fixture capture safety: it only ever uses a throwaway local test database", () => {
  it("uses its own default when nothing is set", () => {
    expect(check({})).toBe(DEFAULT);
  });

  it("does not use the normal MONGODB_URI as its target, even when that is the development database", () => {
    expect(check({ MONGODB_URI: "mongodb://127.0.0.1:27017/evspot_agent" })).toBe(DEFAULT);
    expect(check({ MONGODB_URI: "mongodb://127.0.0.1:27017/evspot" })).toBe(DEFAULT);
  });

  it("accepts another local throwaway database it is told to use", () => {
    expect(check({ FIXTURE_CAPTURE_MONGODB_URI: "mongodb://localhost:27099/evspot_agent_mine_test" })).toBe("mongodb://localhost:27099/evspot_agent_mine_test");
  });

  it.each([
    ["the EV Spot server's database", "mongodb://127.0.0.1:27017/evspot"],
    ["the agent's normal database", "mongodb://127.0.0.1:27017/evspot_agent"],
    ["an agent database that is not a test one", "mongodb://127.0.0.1:27017/evspot_agent_prod"],
    ["a test database that is not an agent one", "mongodb://127.0.0.1:27017/evspot_e2e_test"],
    ["no database name", "mongodb://127.0.0.1:27017"],
    ["a remote host", "mongodb://db.example.com:27017/evspot_agent_x_test"],
    ["a remote host in a replica set", "mongodb://127.0.0.1:27017,db.example.com:27017/evspot_agent_x_test"],
    ["something that is not a MongoDB address", "http://localhost/evspot_agent_x_test"],
  ])("refuses %s", (_l, uri) => {
    expect(() => check({ FIXTURE_CAPTURE_MONGODB_URI: uri })).toThrow(CaptureRefused);
  });

  it("refuses when started with NODE_ENV=production", () => {
    expect(() => check({ NODE_ENV: "production" })).toThrow(/production/);
  });

  it("refuses when the target is the very database the environment's MONGODB_URI names", () => {
    const same = "mongodb://127.0.0.1:27018/evspot_agent_fixturecapture_test";
    expect(() => check({ FIXTURE_CAPTURE_MONGODB_URI: same, MONGODB_URI: `${same}/` })).toThrow(/same database/);
  });

  it("a refusal never repeats the address (it could hold a password)", () => {
    expect(() => check({ FIXTURE_CAPTURE_MONGODB_URI: "mongodb://admin:hunter2@127.0.0.1:27017/evspot" })).toThrow(expect.objectContaining({ message: expect.not.stringContaining("hunter2") }));
  });
});
