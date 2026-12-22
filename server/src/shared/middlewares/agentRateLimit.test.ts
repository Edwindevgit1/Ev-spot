/*
 * Rate limiting for calls from the agent service, over HTTP against the real app with limits switched on.
 * - Agent calls (valid X-EvSpot-Agent-Key + the driver's own session) are limited per verified driver.
 * - Everything else keeps the per-address limits it had, unchanged.
 * - X-Forwarded-For is believed only from a listed proxy (TRUST_PROXY), so a client cannot pick its own address.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupIntegration, type Agent } from "../../test/integration.js";

// The only trusted proxy is 10.1.2.3. Tests connect from 127.0.0.1, so any X-Forwarded-For they send is forged.
process.env.TRUST_PROXY = "10.1.2.3";
const { env, signedIn } = await setupIntegration("evspot_agent_ratelimit_test");
const { enableRateLimitsForTests } = await import("./rateLimit.middleware.js");
const { AGENT_KEY_HEADER } = await import("./agentService.middleware.js");

const NEARBY_LIMIT = 60; // GET /cars/:id/nearby-stations: 60 a minute
const BBOX_LIMIT = 120; // GET /map/stations: 120 a minute
let plate = 9000;

async function driver() {
  const { account, agent } = await signedIn();
  const car = await agent.post("/cars").send({ nickname: "Ioniq", registrationNumber: `KL-07-RL-${++plate}`, batteryKwh: 58, connectorType: "CCS2" });
  return { id: account.id, agent, carId: car.body.data.car.id as string };
}
type Driver = Awaited<ReturnType<typeof driver>>;
const nearby = (d: Driver, viaAgent: boolean, xff?: string) => {
  let r = d.agent.get(`/cars/${d.carId}/nearby-stations?lat=9.98&lng=76.28`);
  if (viaAgent) r = r.set(AGENT_KEY_HEADER, env.agentServiceKey!);
  if (xff) r = r.set("X-Forwarded-For", xff);
  return r;
};
const statusCounts = (codes: number[]) => codes.reduce<Record<number, number>>((acc, c) => ({ ...acc, [c]: (acc[c] ?? 0) + 1 }), {});

let agentA: Driver, agentB: Driver, browserC: Driver, browserD: Driver, owner: Agent;

beforeAll(async () => {
  // Accounts first, with limits still off (signing in has its own per-address limit).
  [agentA, agentB, browserC, browserD] = [await driver(), await driver(), await driver(), await driver()];
  ({ agent: owner } = await signedIn({ role: "owner" }));
  enableRateLimitsForTests(true);
});
afterAll(() => {
  enableRateLimitsForTests(false);
  delete process.env.TRUST_PROXY;
});

describe("the server's trusted-proxy setting", () => {
  it("is the configured topology", () => {
    expect(env.trustProxy).toEqual(["10.1.2.3"]);
  });
});

describe("agent calls: one allowance per verified driver", () => {
  it("a driver who uses up their allowance through the agent does not affect another driver behind the same agent", async () => {
    const codes: number[] = [];
    // Each call also forges a different X-Forwarded-For: irrelevant, the key is the verified driver.
    for (let i = 0; i < NEARBY_LIMIT; i++) codes.push((await nearby(agentA, true, `203.0.113.${i}`)).status);
    expect(statusCounts(codes)).toEqual({ 200: NEARBY_LIMIT });
    const over = await nearby(agentA, true, "198.51.100.1");
    expect([over.status, over.body.code]).toEqual([429, "RATE_LIMITED"]);
    // Same address (127.0.0.1), same agent key, different driver: still allowed.
    expect((await nearby(agentB, true)).status).toBe(200);
  });
});

describe("ordinary (browser) calls: per address, exactly as before", () => {
  it("two drivers on one address still share that address's allowance", async () => {
    const codes: number[] = [];
    for (let i = 0; i < NEARBY_LIMIT; i++) codes.push((await nearby(browserC, false)).status);
    expect(statusCounts(codes)).toEqual({ 200: NEARBY_LIMIT });
    expect((await nearby(browserD, false)).status).toBe(429);
  });

  it("a forged X-Forwarded-For from an address that is not a trusted proxy is ignored", async () => {
    const codes: number[] = [];
    for (let i = 0; i < BBOX_LIMIT; i++) codes.push((await browserC.agent.get("/map/stations?bbox=76,9,77,10").set("X-Forwarded-For", `203.0.113.${i % 250}, 198.51.100.${i % 250}`)).status);
    expect(statusCounts(codes)).toEqual({ 200: BBOX_LIMIT });
    const res = await browserC.agent.get("/map/stations?bbox=76,9,77,10").set("X-Forwarded-For", "192.0.2.200");
    expect(res.status).toBe(429);
  });
});

describe("the agent key grants nothing but its own rate-limit bucket", () => {
  it("a wrong key is refused", async () => {
    const res = await agentB.agent.get(`/cars/${agentB.carId}/nearby-stations?lat=9.98&lng=76.28`).set(AGENT_KEY_HEADER, "x".repeat(48));
    expect([res.status, res.body.code]).toEqual([401, "AGENT_KEY_INVALID"]);
  });

  it("a valid key without the driver's session is still unauthenticated", async () => {
    const { default: request } = await import("supertest");
    const { default: App } = await import("../../app.js");
    const res = await request(new App().app).get(`/cars/${agentB.carId}/nearby-stations?lat=9.98&lng=76.28`).set(AGENT_KEY_HEADER, env.agentServiceKey!);
    expect(res.status).toBe(401);
  });

  it("a valid key with an owner's session cannot reach driver routes", async () => {
    const res = await owner.get("/favorites").set(AGENT_KEY_HEADER, env.agentServiceKey!);
    expect(res.status).toBe(403);
  });
});
