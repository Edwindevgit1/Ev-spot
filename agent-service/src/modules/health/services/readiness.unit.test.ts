import { describe, expect, it } from "vitest";
import { ReadinessFailure } from "../interfaces/IReadinessService.js";
import { llmProbe } from "./probes.js";
import { ReadinessService } from "./readiness.service.js";

describe("ReadinessService", () => {
  it("is ready only when every dependency is up", async () => {
    const ok = await new ReadinessService({ a: async () => undefined, b: async () => "detail" }, 200).check();
    expect(ok.ready).toBe(true);
    expect(ok.checks.b).toMatchObject({ status: "up", detail: "detail" });

    const one = await new ReadinessService(
      {
        a: async () => undefined,
        b: async () => {
          throw new ReadinessFailure("not connected");
        },
      },
      200,
    ).check();
    expect(one.ready).toBe(false);
    expect(one.checks.b).toMatchObject({ status: "down", detail: "not connected" });
  });

  it("times out a hanging dependency instead of hanging the probe", async () => {
    const started = Date.now();
    const report = await new ReadinessService({ slow: () => new Promise(() => undefined) }, 100).check();
    expect(report.checks.slow).toMatchObject({ status: "down", detail: "timed out" });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("never reports raw error text (it could hold a URL or host)", async () => {
    const report = await new ReadinessService(
      {
        x: async () => {
          throw new Error("connect ECONNREFUSED 10.0.0.5:27017");
        },
      },
      200,
    ).check();
    expect(report.checks.x!.detail).toBe("unreachable");
  });

  it("reports a missing model separately from an unreachable Ollama", async () => {
    const probe = (reachable: boolean, modelAvailable: boolean) => llmProbe({ provider: "ollama", health: async () => ({ reachable, modelAvailable, model: "llama3.2:latest" }) });
    const report = await new ReadinessService({ down: probe(false, false), missing: probe(true, false), up: probe(true, true) }, 200).check();
    expect(report.checks.down!.detail).toBe("ollama unreachable");
    expect(report.checks.missing!.detail).toBe("model llama3.2:latest is not installed");
    expect(report.checks.up).toMatchObject({ status: "up", detail: "ollama llama3.2:latest" });
  });
});
