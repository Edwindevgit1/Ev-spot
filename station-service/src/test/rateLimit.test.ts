/*
 * Rate limits as deployed (the other tests run with them off): the agent service's calls count per driver, everyone else's
 * per address, and saving and removing favorites is limited.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { env, signedIn, createCar } = await setupIntegration("evspot_station_ratelimit_test");
const { getDependencies } = await import("@/config/dependencies");
const { RateLimitMiddleware } = await import("@/middlewares/rateLimit.middleware");

beforeEach(() => {
  getDependencies().rateLimitMiddleware = new RateLimitMiddleware(true);
});

const driver = () => {
  const { account, agent } = signedIn();
  const car = createCar(account.id);
  return { agent, nearby: () => agent.get(`/cars/${car.id}/nearby-stations?lat=9.93&lng=76.26`) };
};
const viaAgent = (d: ReturnType<typeof driver>) => d.nearby().set("x-evspot-agent-key", env.AGENT_SERVICE_KEY!);

/** Uses up the 60 nearby searches a minute allows. */
const useUp = async (search: () => PromiseLike<{ status: number }>) => {
  for (let i = 0; i < 60; i++) expect((await search()).status).toBe(200);
};

describe("nearby chargers", () => {
  it("counts drivers without the agent key together, by their address", async () => {
    const [first, second] = [driver(), driver()];
    await useUp(first.nearby);
    const refused = await second.nearby();
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe("RATE_LIMITED");
    expect(refused.headers["retry-after"]).toBeDefined();
  });

  it("gives each driver their own allowance through the agent, whose calls all come from one address", async () => {
    const [first, second] = [driver(), driver()];
    await useUp(() => viaAgent(first));
    expect((await viaAgent(first)).status).toBe(429);
    expect((await viaAgent(second)).status).toBe(200);
  });

  it("refuses a wrong agent key", async () => {
    const res = await driver().nearby().set("x-evspot-agent-key", "w".repeat(40));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("AGENT_KEY_INVALID");
  });
});

describe("favorites", () => {
  it.each(["put", "delete"] as const)("limits %s to 60 in 15 minutes", async (method) => {
    const { agent } = signedIn();
    const call = () => agent[method]("/favorites/64b7f0c2a1b2c3d4e5f6a7b8");
    for (let i = 0; i < 60; i++) expect((await call()).status).not.toBe(429);
    expect((await call()).status).toBe(429);
  });
});
