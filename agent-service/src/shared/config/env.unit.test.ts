import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

describe("parseEnv", () => {
  it("uses local development defaults outside production", () => {
    const e = parseEnv({ NODE_ENV: "development" });
    expect(e.PORT).toBe(4002);
    expect(e.MONGODB_URI).toBe("mongodb://127.0.0.1:27017/evspot_agent");
    expect(e.EVSPOT_API_URL).toBe("http://localhost:4001");
    expect(e.OLLAMA_URL).toBe("http://localhost:11434");
    expect(e.OLLAMA_MODEL).toBe("llama3.2:latest");
    expect(e.trustProxy).toBe(0);
    expect(e.AGENT_SERVICE_KEY).toBe("evspot-development-agent-service-key-not-for-production");
  });

  it("refuses to start in production without explicit service URLs (no localhost fallbacks)", () => {
    expect(() => parseEnv({ NODE_ENV: "production" })).toThrow(/MONGODB_URI is required in production/);
    expect(() => parseEnv({ NODE_ENV: "production", MONGODB_URI: "mongodb://mongo:27017/evspot_agent" })).toThrow(/EVSPOT_API_URL is required/);
  });

  it("accepts a complete production environment and trusts one proxy hop by default", () => {
    const e = parseEnv({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb://mongo:27017/evspot_agent",
      EVSPOT_API_URL: "http://server:4001/",
      OLLAMA_URL: "http://ollama:11434",
      AGENT_SERVICE_KEY: "p".repeat(40),
    });
    expect(e.isProd).toBe(true);
    expect(e.EVSPOT_API_URL).toBe("http://server:4001");
    expect(e.trustProxy).toBe(1);
    expect(e.AGENT_SERVICE_KEY).toBe("p".repeat(40));
  });

  it("requires the shared agent key in production, and takes the proxies' exact addresses", () => {
    const prod = { NODE_ENV: "production", MONGODB_URI: "mongodb://mongo:27017/evspot_agent", EVSPOT_API_URL: "http://server:4001", OLLAMA_URL: "http://ollama:11434" };
    expect(() => parseEnv(prod)).toThrow(/AGENT_SERVICE_KEY is required in production/);
    expect(() => parseEnv({ ...prod, AGENT_SERVICE_KEY: "short" })).toThrow(/at least 32/);
    expect(parseEnv({ ...prod, AGENT_SERVICE_KEY: "p".repeat(40), TRUST_PROXY: "10.0.0.5,loopback" }).trustProxy).toEqual(["10.0.0.5", "loopback"]);
    expect(() => parseEnv({ TRUST_PROXY: "*" })).toThrow(/TRUST_PROXY/);
  });

  it("rejects malformed values", () => {
    expect(() => parseEnv({ EVSPOT_API_URL: "not a url" })).toThrow();
    expect(() => parseEnv({ PORT: "99999" })).toThrow();
    expect(() => parseEnv({ LLM_TIMEOUT_MS: "5" })).toThrow();
  });
});

describe("parseEnv: model and agent settings", () => {
  it("has working defaults", () => {
    const e = parseEnv({});
    expect([e.OLLAMA_NUM_CTX, e.OLLAMA_KEEP_ALIVE, e.LLM_MAX_REPLY_TOKENS, e.LLM_TEMPERATURE]).toEqual([8192, "10m", 300, 0.1]);
    expect([e.AGENT_MAX_ITERATIONS, e.AGENT_MAX_TOOL_CALLS, e.AGENT_HISTORY_MESSAGES, e.AGENT_TURN_TIMEOUT_MS, e.AGENT_TURNS_PER_MINUTE, e.CONVERSATION_RETENTION_DAYS]).toEqual([
      3, 4, 8, 120_000, 10, 30,
    ]);
  });

  it.each([
    ["OLLAMA_NUM_CTX", "512"],
    ["OLLAMA_KEEP_ALIVE", "forever"],
    ["LLM_TEMPERATURE", "2"],
    ["AGENT_MAX_ITERATIONS", "0"],
    ["AGENT_MAX_TOOL_CALLS", "50"],
    ["CONVERSATION_RETENTION_DAYS", "0"],
  ])("refuses %s=%s", (key, value) => {
    expect(() => parseEnv({ [key]: value })).toThrow();
  });
});
