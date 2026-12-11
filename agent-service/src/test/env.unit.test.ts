import { describe, expect, it } from "vitest";
import { env } from "../shared/config/env.js";

describe("test environment", () => {
  it("loads the service config in test mode, against a throwaway database", () => {
    expect(env.NODE_ENV).toBe("test");
    expect(env.isTest).toBe(true);
    expect(env.MONGODB_URI).toMatch(/\/evspot_agent_test$/);
  });
});
