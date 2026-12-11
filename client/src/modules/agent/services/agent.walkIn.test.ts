/*
 * Walk-in requests (Phase 6f) at the service boundary: the agent service's walk-in request shape (agent-service
 * walkInAction.dto.ts) parses with the real schemas in every state, a conversation read may carry both kinds, and the three calls
 * put exactly the allowed fields on the wire, through the real shared axios client.
 */
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import api from "../../../services/api";
import { toAgentError } from "../hooks/agentErrors";
import { bookingAction, conv, sentWalkIn, walkInAction } from "../test/data";
import { ACTION_STATUSES, chatActionSchema, conversationDetailSchema, walkInActionResponseSchema, walkInActionSchema, walkInApproveResponseSchema } from "./agent.schemas";
import { AgentContractError, approveAction, approveWalkInAction, createWalkInProposal, getConversation, rejectAction, rejectWalkInAction } from "./agent.service";

const detail = (actions: unknown[]) => ({ conversation: conv(1), messages: [], actions });

describe("a walk-in request parses, in every state", () => {
  it.each(ACTION_STATUSES)("status %s", (status) => {
    expect(walkInActionSchema.parse(walkInAction({ status })).status).toBe(status);
  });

  it("carries what the server read from EV Spot, its deadline, its hash, its warnings and its fixed wording", () => {
    const a = walkInActionSchema.parse(
      walkInAction({ warnings: ["The owner reports this station as busy. You can still ask: the owner decides."], walkIn: { ...walkInAction().walkIn, ownerReportedStatus: "busy" } }),
    );
    expect(a.kind).toBe("walk_in");
    expect(a.paramsHash).toMatch(/^[a-f0-9]{64}$/);
    expect(a.walkIn).toMatchObject({ stationName: "Marine Drive Hub", carConnectorType: "CCS2", tariffPaisePerKwh: 1200, ownerReportedStatus: "busy" });
    expect(a.walkIn.chargers).toEqual({ total: 3, recordedFree: 2, compatible: 2, recordedFreeCompatible: 1 });
    expect(a.walkIn.compatibleChargers?.map((c) => c.recordedOccupancy)).toEqual(["free", "in_use"]);
    expect(a.warnings).toHaveLength(1);
    expect(a.notice).toMatch(/^Approving sends a walk-in request/);
    expect(a.availabilityNotice).toMatch(/not a live reading/);
  });

  it("a proposal made without its snapshot (older record) still parses: only the ids are required", () => {
    const base = walkInAction();
    const {
      stationName: _s,
      carLabel: _c,
      tariffPaisePerKwh: _t,
      chargers: _ch,
      compatibleChargers: _cc,
      checkedAt: _at,
      ownerReportedStatus: _o,
      stationCode: _sc,
      carConnectorType: _ct,
      ...ids
    } = base.walkIn;
    void [_s, _c, _t, _ch, _cc, _at, _o, _sc, _ct];
    const a = walkInActionSchema.parse({ ...base, walkIn: ids, warnings: undefined });
    expect(a.walkIn).toEqual(ids);
    expect(a.warnings).toEqual([]);
  });

  it("a sent request carries the walk-in EV Spot made, by reference, and only ever as requested", () => {
    const a = walkInActionSchema.parse(sentWalkIn());
    expect(a.result).toMatchObject({ walkInStatus: "requested" });
    expect(a.result?.message).toMatch(/owner still has to accept/);
  });

  it("an unknown outcome and a failure keep their stage and message", () => {
    const unknown = walkInActionSchema.parse(
      walkInAction({ status: "outcome_unknown", failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking whether your request went through…" } }),
    );
    expect([unknown.status, unknown.failure?.stage]).toEqual(["outcome_unknown", "after_unknown"]);
  });

  it("a state this client does not know, a malformed hash, a missing notice, or a booking's shape is refused (never shown as something else)", () => {
    const a = walkInAction();
    expect(walkInActionSchema.safeParse({ ...a, status: "accepted" }).success).toBe(false);
    expect(walkInActionSchema.safeParse({ ...a, paramsHash: "abc" }).success).toBe(false);
    expect(walkInActionSchema.safeParse({ ...a, notice: undefined }).success).toBe(false);
    expect(walkInActionSchema.safeParse({ ...a, kind: "booking" }).success).toBe(false);
    expect(walkInActionSchema.safeParse({ ...a, walkIn: { ...a.walkIn, ownerReportedStatus: "live" } }).success).toBe(false);
  });

  it("the union tells the two kinds apart by `kind` only", () => {
    expect(chatActionSchema.parse(walkInAction()).kind).toBe("walk_in");
    expect(chatActionSchema.parse(bookingAction("action-propose")).kind).toBe("booking");
    expect(chatActionSchema.safeParse({ ...walkInAction(), kind: "refund" }).success).toBe(false);
  });
});

describe("a conversation read carries both kinds", () => {
  it("booking and walk-in requests, in the order the server gave them", () => {
    const b = bookingAction("action-propose");
    const w = walkInAction();
    expect(conversationDetailSchema.parse(detail([w, b])).actions.map((a) => a.kind)).toEqual(["walk_in", "booking"]);
  });

  it("a kind this build does not know is left out; the conversation and the known requests stay", () => {
    const w = walkInAction();
    const r = conversationDetailSchema.parse(detail([{ id: "a".repeat(24), kind: "refund", status: "proposed" }, w]));
    expect(r.actions).toEqual([w]);
  });

  it("a known kind that is malformed rejects the whole read, naming where (a card is never drawn from a guess)", () => {
    const parsed = conversationDetailSchema.safeParse(detail([walkInAction(), { ...walkInAction(), paramsHash: "bad" }]));
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0]!.path.slice(0, 3)).toEqual(["actions", 1, "paramsHash"]);
  });

  it("a request with no kind is refused: nothing is guessed from its other fields", () => {
    const { kind: _k, ...noKind } = walkInAction();
    void _k;
    expect(conversationDetailSchema.safeParse(detail([noKind])).success).toBe(false);
  });

  it("no requests: an empty list; the list may be left out", () => {
    expect(conversationDetailSchema.parse(detail([])).actions).toEqual([]);
    expect(conversationDetailSchema.parse({ conversation: conv(1), messages: [] }).actions).toEqual([]);
  });

  it("the responses of the three calls parse", () => {
    expect(walkInActionResponseSchema.parse({ action: walkInAction() }).action.kind).toBe("walk_in");
    const r = walkInApproveResponseSchema.parse({ action: sentWalkIn(), replayed: true });
    expect([r.action.status, r.replayed, r.inProgress]).toEqual(["succeeded", true, undefined]);
  });
});

/* ---------------- on the wire ---------------- */

type Responder = (config: InternalAxiosRequestConfig) => { status: number; body: unknown };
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
const ok = (data: unknown) => ({ status: 200, body: { success: true, data } });
const sentBody = (c: InternalAxiosRequestConfig) => JSON.parse(String(c.data)) as Record<string, unknown>;
const CID = "6b1a8adf17de7faf9917a50c";
const CAR = "64b0000000000000000000c1";
const STATION = "64b0000000000000000000b1";

describe("the calls", () => {
  it("a proposal sends only the station and the selected car: no price, fee, wallet, charger, user or approval", async () => {
    respond = () => ok({ action: walkInAction() });
    const a = await createWalkInProposal(CID, { stationId: STATION, selectedCarId: CAR, ...({ tariffPaisePerKwh: 1, approved: true, chargerIndex: 0 } as object) });
    expect(seen[0]!.method).toBe("post");
    expect(seen[0]!.url).toBe(`/agent/conversations/${CID}/walk-in-proposals`);
    expect(sentBody(seen[0]!)).toEqual({ stationId: STATION, selectedCarId: CAR });
    expect(a.kind).toBe("walk_in");
  });

  it("approve goes to the walk-in route and sends only the request's own paramsHash, unchanged", async () => {
    respond = () => ok({ action: sentWalkIn() });
    const proposed = walkInAction();
    const r = await approveWalkInAction(CID, proposed);
    expect(seen[0]!.url).toBe(`/agent/conversations/${CID}/walk-in-actions/${proposed.id}/approve`);
    expect(seen[0]!.url).not.toContain("/actions/");
    expect(sentBody(seen[0]!)).toEqual({ paramsHash: proposed.paramsHash });
    expect([r.action.status, r.replayed, r.inProgress]).toEqual(["succeeded", false, false]);
  });

  it("a replayed approval and one still running say so", async () => {
    respond = () => ok({ action: sentWalkIn(), replayed: true });
    expect((await approveWalkInAction(CID, walkInAction())).replayed).toBe(true);
    respond = () => ok({ action: walkInAction({ status: "approving" }), inProgress: true });
    expect((await approveWalkInAction(CID, walkInAction())).inProgress).toBe(true);
  });

  it("reject goes to the walk-in route with an empty body", async () => {
    respond = () => ok({ action: walkInAction({ status: "rejected" }) });
    const r = await rejectWalkInAction(CID, "6b1b760c3ddc21046a64c65e");
    expect(seen[0]!.url).toBe(`/agent/conversations/${CID}/walk-in-actions/6b1b760c3ddc21046a64c65e/reject`);
    expect(sentBody(seen[0]!)).toEqual({});
    expect(r.status).toBe("rejected");
  });

  it("the booking calls still use the booking routes", async () => {
    respond = () => ok({ action: bookingAction("action-approve") });
    await approveAction(CID, { id: "a".repeat(24), paramsHash: "b".repeat(64) });
    respond = () => ok({ action: bookingAction("action-reject") });
    await rejectAction(CID, "a".repeat(24));
    expect(seen.map((c) => c.url)).toEqual([`/agent/conversations/${CID}/actions/${"a".repeat(24)}/approve`, `/agent/conversations/${CID}/actions/${"a".repeat(24)}/reject`]);
  });

  it("reading a conversation returns both kinds of request", async () => {
    respond = () => ok(detail([walkInAction(), bookingAction("action-propose")]));
    expect((await getConversation(CID)).actions.map((a) => a.kind)).toEqual(["walk_in", "booking"]);
  });

  it("a booking answered by the walk-in route (or the other way round) is a contract error, never data", async () => {
    respond = () => ok({ action: bookingAction("action-approve") });
    await expect(approveWalkInAction(CID, walkInAction())).rejects.toBeInstanceOf(AgentContractError);
    respond = () => ok({ action: walkInAction() });
    await expect(approveAction(CID, { id: "a".repeat(24), paramsHash: "b".repeat(64) })).rejects.toBeInstanceOf(AgentContractError);
  });

  it("an answer that is not a walk-in request is a contract error", async () => {
    respond = () => ok({ action: { id: "x", status: "succeeded" } });
    await expect(approveWalkInAction(CID, walkInAction())).rejects.toBeInstanceOf(AgentContractError);
    await expect(createWalkInProposal(CID, { stationId: STATION, selectedCarId: CAR })).rejects.toBeInstanceOf(AgentContractError);
  });

  it("the agent service's refusal reaches the card with its own message", async () => {
    respond = () => ({ status: 409, body: { success: false, code: "ACTION_NOT_PENDING", message: "This request is no longer waiting for your approval." } });
    const e = toAgentError(await approveWalkInAction(CID, walkInAction()).catch((x: unknown) => x));
    expect([e.status, e.code, e.retryable, e.message]).toEqual([409, "ACTION_NOT_PENDING", false, "This request is no longer waiting for your approval."]);
  });
});
