import { afterEach, describe, expect, it, vi } from "vitest";
import { DriverSession } from "../../auth/session/DriverSession.js";
import { call, calls, CAR_ID, driverSession, fakeEvSpotApi, says, ScriptedLlm } from "../../../test/fakes.js";
import { startStubServer, type StubServer } from "../../../test/stubServer.js";
import { turnSignal, withTurnDeadline } from "../../../shared/utils/turnDeadline.js";
import { EvSpotClient } from "../../evspot/evspot.client.js";
import { createDriverTools } from "../tools/index.js";
import { Orchestrator } from "./orchestrator.js";
import { TEMPLATES } from "./replies.js";
import { SessionStatusReader } from "./sessionStatusReader.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const never = () => new Promise<never>(() => undefined);
/** A little over the least a model call needs, so the turn starts one and then runs out during the lookup. */
const BUDGET_MS = 2500;

const input = (userText: string, driver: DriverSession = driverSession()) => ({
  driver,
  requestId: "r",
  userText,
  context: { selectedCarId: CAR_ID, location: { lat: 9.97, lng: 76.28 } },
  state: { lastResults: [] },
  history: [],
  deadline: Date.now() + BUDGET_MS,
});
const limits = { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 };
const timed = async <T>(work: Promise<T>): Promise<[T, number]> => {
  const t0 = Date.now();
  return [await work, Date.now() - t0];
};

describe("the turn's deadline", () => {
  it("a lookup that never returns ends the turn on time, saying so, and no further model or tool call is made", async () => {
    const { api, mocks } = fakeEvSpotApi({ listCars: vi.fn(never) });
    const llm = new ScriptedLlm([calls(call("get_selected_vehicle"), call("find_compatible_stations", {})), says("unused")]);
    const orchestrator = new Orchestrator(llm, createDriverTools(api, logger), limits, logger);

    const [r, ms] = await timed(orchestrator.run(input("What car am I using?")));

    expect(ms).toBeLessThan(BUDGET_MS + 1000);
    expect([r.outcome, r.text]).toEqual(["fallback", TEMPLATES.TIMED_OUT]);
    expect(r.meta.toolCalls.map((t) => t.errorCode)).toEqual(["TURN_TIMEOUT", "TURN_TIMEOUT"]);
    expect(mocks.listCars).toHaveBeenCalledTimes(1); // the second tool was never started
    expect(llm.requests).toHaveLength(1);
  });

  it("a status question whose read never returns ends on time too, as unverified", async () => {
    const reader = new SessionStatusReader({ bookings: never, walkIns: never }, logger);
    const orchestrator = new Orchestrator(new ScriptedLlm([]), createDriverTools(fakeEvSpotApi().api, logger), limits, logger, Date.now, reader);

    const [r, ms] = await timed(orchestrator.run(input("Has my payment gone through?")));

    expect(ms).toBeLessThan(BUDGET_MS + 1000);
    expect(r.toolRecords[0]).toMatchObject({ tool: "get_session_status", ok: false });
    expect(r.text).not.toMatch(/\bpaid\b/i);
  });

  describe("on the wire", () => {
    let server: StubServer | undefined;
    afterEach(async () => {
      await server?.close();
      server = undefined;
    });

    it("an EV Spot request still open at the deadline is cancelled, long before its own timeout", async () => {
      server = await startStubServer(() => ({ status: 200, delayMs: 30_000, body: { success: true, message: "ok", data: {} } }));
      const client = new EvSpotClient(server.url, 60_000);
      const [failure, ms] = await timed(
        withTurnDeadline(200, () =>
          client.request({ path: "/cars" }).then(
            () => "answered",
            (e: { reason?: string }) => e.reason,
          ),
        ),
      );
      expect(failure).toBe("timeout");
      expect(ms).toBeLessThan(1500);
    });

    it("outside a turn there is no deadline: an approval's write is never cut off by one", () => {
      expect(turnSignal()).toBeUndefined();
    });
  });
});
