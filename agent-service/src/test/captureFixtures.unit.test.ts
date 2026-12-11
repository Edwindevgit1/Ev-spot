import { describe, expect, it } from "vitest";
import { sameContract } from "../../scripts/capture-client-fixtures.js";

/** The fixture capture keeps a file when a new capture only differs in what changes from run to run. */
describe("fixture capture: what counts as the same response", () => {
  const a = {
    request: { method: "GET", path: "/agent/conversations/6b1a8d9aa67a9c7938ea8110" },
    status: 200,
    body: { data: { id: "6b1a8d9aa67a9c7938ea8110", createdAt: "2026-12-10T05:00:00.123Z", paramsHash: "a".repeat(64), meta: { latencyMs: 12 }, text: "Here you go." } },
  };
  const rerun = {
    request: { method: "GET", path: "/agent/conversations/6b1b760b3ddc21046a64c62e" },
    status: 200,
    body: { data: { id: "6b1b760b3ddc21046a64c62e", createdAt: "2026-12-11T04:03:24.457Z", paramsHash: "b".repeat(64), meta: { latencyMs: 30 }, text: "Here you go." } },
  };

  it("ids, times, hashes and timings alone do not count", () => {
    expect(sameContract(a, rerun)).toBe(true);
  });

  it.each([
    ["a new field", { ...rerun, body: { data: { ...rerun.body.data, actions: [] } } }],
    ["different text", { ...rerun, body: { data: { ...rerun.body.data, text: "Here's what I found." } } }],
    ["a different status code", { ...rerun, status: 409 }],
    ["a different path", { ...rerun, request: { ...rerun.request, path: "/agent/conversations" } }],
  ])("%s counts", (_l, changed) => {
    expect(sameContract(a, changed)).toBe(false);
  });
});
