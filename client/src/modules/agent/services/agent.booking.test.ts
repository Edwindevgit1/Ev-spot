/*
 * Booking requests (Phase 5f) at the service boundary: the captured agent-service responses for every request state parse with
 * the real schemas, and the three calls put exactly the allowed fields on the wire, through the real shared axios client.
 */
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import api from "../../../services/api";
import { toAgentError } from "../hooks/agentErrors";
import { fixture, type Fixture } from "./fixtures/load";
import { actionResponseSchema, approveResponseSchema, bookingActionSchema, conversationDetailSchema } from "./agent.schemas";
import { AgentContractError, approveAction, createBookingProposal, getConversation, rejectAction } from "./agent.service";

const data = (name: string) => (fixture(name).body as { data: unknown }).data;

describe("captured responses parse", () => {
  it.each([
    ["action-propose", "proposed"],
    ["action-propose-low-balance", "proposed"],
    ["action-reject", "rejected"],
  ])("%s: a %s request", (name, status) => {
    expect(actionResponseSchema.parse(data(name)).action.status).toBe(status);
  });

  it.each([
    ["action-approve", "succeeded", undefined],
    ["action-approve-replayed", "succeeded", true],
    ["action-approve-insufficient", "failed_before_create", undefined],
    ["action-approve-slot-taken", "stale", undefined],
    ["action-approve-details-changed", "stale", undefined],
    ["action-approve-unknown", "outcome_unknown", undefined],
  ])("%s: %s", (name, status, replayed) => {
    const r = approveResponseSchema.parse(data(name));
    expect(r.action.status).toBe(status);
    expect(r.replayed).toBe(replayed);
  });

  it("a conversation read carries its requests: every finished state, and expired and superseded ones", () => {
    expect(conversationDetailSchema.parse(data("conversation-get-actions")).actions.map((a) => a.status)).toEqual(["succeeded", "stale", "stale", "failed_before_create", "superseded"]);
    expect(conversationDetailSchema.parse(data("conversation-get-superseded-expired")).actions.map((a) => a.status)).toEqual(["expired", "superseded"]);
    // A conversation with none: an empty list.
    expect(conversationDetailSchema.parse(data("conversation-get")).actions).toEqual([]);
  });

  it("a proposal carries the server's figures, its deadline and the hash to approve with", () => {
    const a = actionResponseSchema.parse(data("action-propose")).action;
    expect(a.paramsHash).toMatch(/^[a-f0-9]{64}$/);
    expect(a.booking).toMatchObject({ socCurrent: 20, socTarget: 80, bookingFeePaise: 3000, chargerId: "EVS-d1-C1" });
    expect(Date.parse(a.expiresAt) - Date.parse(a.createdAt)).toBeGreaterThan(0);
    expect(a.wallet).toMatchObject({ balancePaise: 12000, sufficient: true });
  });

  it("a request in a state this client does not know, or with a malformed hash, is refused (never shown as something else)", () => {
    const a = actionResponseSchema.parse(data("action-propose")).action;
    expect(bookingActionSchema.safeParse({ ...a, status: "booked" }).success).toBe(false);
    expect(bookingActionSchema.safeParse({ ...a, paramsHash: "abc" }).success).toBe(false);
  });
});

/* ---------------- on the wire ---------------- */

type Responder = (config: InternalAxiosRequestConfig) => Fixture | { status: number; body: unknown };
const original = api.defaults.adapter;
let seen: InternalAxiosRequestConfig[] = [];
let respond: Responder;
const adapter: AxiosAdapter = async (config) => {
  seen.push(config);
  const r = respond(config);
  const response = { data: r.body, status: r.status, statusText: "", headers: {}, config };
  if (r.status >= 400) throw new AxiosError(`Request failed with status code ${r.status}`, "ERR_BAD_RESPONSE", config, null, response);
  return response;
};
beforeEach(() => {
  seen = [];
  api.defaults.adapter = adapter;
});
afterEach(() => {
  api.defaults.adapter = original;
});
const sentBody = (c: InternalAxiosRequestConfig) => JSON.parse(String(c.data)) as Record<string, unknown>;
const CID = "6b1a8adf17de7faf9917a50c";
const INPUT = { stationId: "64b0000000000000000000d1", chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 };

describe("the calls", () => {
  it("a proposal sends only what the driver picked and the selected car: no price, fee, user or approval", async () => {
    respond = () => fixture("action-propose");
    const a = await createBookingProposal(CID, { ...INPUT, selectedCarId: "64b0000000000000000000c1", ...({ bookingFeePaise: 1, approved: true } as object) });
    expect(seen[0]!.method).toBe("post");
    expect(seen[0]!.url).toBe(`/agent/conversations/${CID}/booking-proposals`);
    expect(sentBody(seen[0]!)).toEqual({ ...INPUT, selectedCarId: "64b0000000000000000000c1" });
    expect(a.status).toBe("proposed");
  });

  it("approve sends only the request's own paramsHash, unchanged", async () => {
    respond = () => fixture("action-approve");
    const proposed = actionResponseSchema.parse(data("action-propose")).action;
    const r = await approveAction(CID, proposed);
    expect(seen[0]!.url).toBe(`/agent/conversations/${CID}/actions/${proposed.id}/approve`);
    expect(sentBody(seen[0]!)).toEqual({ paramsHash: proposed.paramsHash });
    expect([r.action.status, r.replayed, r.inProgress]).toEqual(["succeeded", false, false]);
  });

  it("a replayed approval says so", async () => {
    respond = () => fixture("action-approve-replayed");
    expect((await approveAction(CID, { id: "a".repeat(24), paramsHash: "b".repeat(64) })).replayed).toBe(true);
  });

  it("reject sends an empty body", async () => {
    respond = () => fixture("action-reject");
    const r = await rejectAction(CID, "6b1b760c3ddc21046a64c65e");
    expect(seen[0]!.url).toBe(`/agent/conversations/${CID}/actions/6b1b760c3ddc21046a64c65e/reject`);
    expect(sentBody(seen[0]!)).toEqual({});
    expect(r.status).toBe("rejected");
  });

  it("reading a conversation returns its requests", async () => {
    respond = () => fixture("conversation-get-actions");
    expect((await getConversation(CID)).actions).toHaveLength(5);
  });

  it("an answer that is not a request is a contract error, never data", async () => {
    respond = () => ({ status: 200, body: { success: true, data: { action: { id: "x", status: "succeeded" } } } });
    await expect(approveAction(CID, { id: "a".repeat(24), paramsHash: "b".repeat(64) })).rejects.toBeInstanceOf(AgentContractError);
  });

  it.each([
    ["error-action-changed", 409, "ACTION_CHANGED"],
    ["error-action-not-pending", 409, "ACTION_NOT_PENDING"],
    ["error-slot-unavailable", 409, "SLOT_UNAVAILABLE"],
    ["error-proposal-validation", 400, "VALIDATION"],
  ])("%s: the agent service's refusal reaches the card with its own message", async (name, status, code) => {
    respond = () => fixture(name);
    const call =
      name === "error-slot-unavailable" || name === "error-proposal-validation"
        ? createBookingProposal(CID, { ...INPUT, selectedCarId: "c".repeat(24) })
        : approveAction(CID, { id: "a".repeat(24), paramsHash: "b".repeat(64) });
    const e = toAgentError(await call.catch((x: unknown) => x));
    expect([e.status, e.code, e.retryable]).toEqual([status, code, false]);
    expect(e.message).toBe((fixture(name).body as { message: string }).message);
  });
});
