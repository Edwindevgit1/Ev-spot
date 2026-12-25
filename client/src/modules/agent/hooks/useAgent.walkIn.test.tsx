/*
 * useAgent's walk-in requests (Phase 6f), with the network functions mocked: one approve per click, status only from the server,
 * refresh while approving, unknown outcomes checked until settled, the page told once when a request was sent, bookings unchanged,
 * and typed chat never approving, rejecting or cancelling anything.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentContextInput, ChatAction } from "../types";
import { apiError, bookingAction, conv, deferred, messages, sentWalkIn, turn, walkInAction } from "../test/data";

vi.mock("../services/agent.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/agent.service")>()),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
  createBookingProposal: vi.fn(),
  approveAction: vi.fn(),
  rejectAction: vi.fn(),
  createWalkInProposal: vi.fn(),
  approveWalkInAction: vi.fn(),
  rejectWalkInAction: vi.fn(),
}));

import * as service from "../services/agent.service";
import { ACTION_CHECK_DELAYS_MS, useAgent } from "./useAgent";
import { rememberOpenChat } from "../lib/openChat";

const api = vi.mocked(service);
const A = conv(1);
const B = conv(2);
const CAR = "64b0000000000000000000c1";
const proposed = walkInAction();
const sent = sentWalkIn({ id: proposed.id, createdAt: proposed.createdAt });
const STATION = proposed.walkIn.stationId;

let context: AgentContextInput;
let onBookingCreated: ReturnType<typeof vi.fn<(booking: { bookingId: string; reference?: string }) => void>>;
let onWalkInRequested: ReturnType<typeof vi.fn<(walkIn: { walkInId: string }) => void>>;
let actionsOfA: ChatAction[];

const mount = () => renderHook(() => useAgent({ context, onBookingCreated, onWalkInRequested }));
type Hook = ReturnType<typeof mount>;
async function openA(h: Hook) {
  await act(async () => {
    await h.result.current.open();
  });
  expect(h.result.current.activeId).toBe(A.id);
}
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  vi.useFakeTimers({ shouldAdvanceTime: false });
  context = { selectedCarId: CAR, location: null, selectedStationId: null };
  onBookingCreated = vi.fn();
  onWalkInRequested = vi.fn();
  actionsOfA = [proposed];
  api.listConversations.mockResolvedValue([A, B]);
  api.getConversation.mockImplementation(async (id) => (id === A.id ? { conversation: A, messages: messages(2), actions: actionsOfA } : { conversation: B, messages: messages(2, 20), actions: [] }));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("preparing a walk-in request", () => {
  it("asks the agent service for the chosen station with the map's selected car, and shows the new request", async () => {
    api.createWalkInProposal.mockImplementation(async () => {
      actionsOfA = [proposed]; // the server now has it, as its later read says
      return proposed;
    });
    actionsOfA = [];
    const h = mount();
    await openA(h);
    let r!: Awaited<ReturnType<typeof h.result.current.proposeWalkIn>>;
    await act(async () => void (r = await h.result.current.proposeWalkIn(STATION)));
    await advance(0);
    expect(api.createWalkInProposal).toHaveBeenCalledWith(A.id, { stationId: STATION, selectedCarId: CAR });
    expect(r).toEqual({ ok: true, action: proposed });
    expect(h.result.current.actions.map((a) => a.id)).toEqual([proposed.id]);
    // Preparing is not approving: nothing is sent to the station.
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("reads the conversation's requests again afterwards: an earlier request it replaced shows the server's state", async () => {
    const earlier = bookingAction("action-propose", { expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    actionsOfA = [earlier];
    api.createWalkInProposal.mockImplementation(async () => {
      actionsOfA = [proposed, { ...earlier, status: "superseded" }];
      return proposed;
    });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.proposeWalkIn(STATION)));
    await advance(0);
    expect(h.result.current.actions.map((a) => [a.kind, a.status])).toEqual([
      ["walk_in", "proposed"],
      ["booking", "superseded"],
    ]);
  });

  it("with no car selected nothing is sent, and the driver is told why", async () => {
    context = { ...context, selectedCarId: null };
    const h = mount();
    await openA(h);
    let r!: Awaited<ReturnType<typeof h.result.current.proposeWalkIn>>;
    await act(async () => void (r = await h.result.current.proposeWalkIn(STATION)));
    expect(api.createWalkInProposal).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: false, error: { message: "Select the car you are charging on the map first." } });
  });

  it("with no conversation open nothing is sent", async () => {
    const h = mount();
    let r!: Awaited<ReturnType<typeof h.result.current.proposeWalkIn>>;
    await act(async () => void (r = await h.result.current.proposeWalkIn(STATION)));
    expect(api.createWalkInProposal).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
  });

  it("two clicks in the same tick prepare one request", async () => {
    const answer = deferred<typeof proposed>();
    api.createWalkInProposal.mockReturnValue(answer.promise);
    const h = mount();
    await openA(h);
    let second!: Awaited<ReturnType<typeof h.result.current.proposeWalkIn>>;
    await act(async () => {
      void h.result.current.proposeWalkIn(STATION);
      second = await h.result.current.proposeWalkIn(STATION);
    });
    expect(api.createWalkInProposal).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ ok: false, error: { kind: "busy" } });
    await act(async () => answer.resolve(proposed));
  });

  it("the agent service's refusal is returned with its own message, and nothing is shown", async () => {
    api.createWalkInProposal.mockRejectedValue(apiError("error-proposal-validation"));
    actionsOfA = [];
    const h = mount();
    await openA(h);
    let r!: Awaited<ReturnType<typeof h.result.current.proposeWalkIn>>;
    await act(async () => void (r = await h.result.current.proposeWalkIn(STATION)));
    expect(r.ok).toBe(false);
    expect(h.result.current.actions).toEqual([]);
  });
});

describe("approve", () => {
  it("a double click in the same tick sends one approval to the walk-in route, with the request's own hash; the page is told once", async () => {
    const answer = deferred<Awaited<ReturnType<typeof service.approveWalkInAction>>>();
    api.approveWalkInAction.mockReturnValue(answer.promise);
    const h = mount();
    await openA(h);
    await act(async () => {
      void h.result.current.approveAction(proposed.id);
      void h.result.current.approveAction(proposed.id);
      void h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveWalkInAction).toHaveBeenCalledTimes(1);
    expect(api.approveWalkInAction).toHaveBeenCalledWith(A.id, expect.objectContaining({ id: proposed.id, paramsHash: proposed.paramsHash }));
    expect(api.rejectWalkInAction).not.toHaveBeenCalled();
    expect(api.approveAction).not.toHaveBeenCalled(); // never the booking route
    expect(h.result.current.actionOps).toEqual({ [proposed.id]: "approve" });
    await act(async () => answer.resolve({ action: sent, replayed: false, inProgress: false }));
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
    expect(h.result.current.actionOps).toEqual({});
    expect(onWalkInRequested).toHaveBeenCalledTimes(1);
    expect(onWalkInRequested).toHaveBeenCalledWith({ walkInId: sent.result!.walkInId });
    expect(onBookingCreated).not.toHaveBeenCalled();
  });

  it("a replayed approval does not tell the page again", async () => {
    api.approveWalkInAction.mockResolvedValue({ action: sent, replayed: true, inProgress: false });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    // The same request answered again by a later read.
    actionsOfA = [sent];
    await act(async () => void (await h.result.current.openConversation(B.id)));
    await act(async () => void (await h.result.current.openConversation(A.id)));
    expect(onWalkInRequested).toHaveBeenCalledTimes(1);
  });

  it("a request already sent before this session is not reported as new", async () => {
    actionsOfA = [sent];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
      await h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(api.rejectWalkInAction).not.toHaveBeenCalled();
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("a refused approval keeps the server's reason and reads the request again from the server", async () => {
    api.approveWalkInAction.mockRejectedValue(apiError("error-action-not-pending"));
    const h = mount();
    await openA(h);
    actionsOfA = [{ ...proposed, status: "expired" }];
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    await advance(0);
    expect(h.result.current.actionErrors[proposed.id]?.message).toBe("This booking request can no longer be approved. Please review a new one.");
    expect(h.result.current.actions[0]!.status).toBe("expired");
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("a request that failed or went stale at the station is shown as the server says, and nothing is reported as sent", async () => {
    const stale = walkInAction({
      id: proposed.id,
      status: "stale",
      failure: { stage: "before_create", code: "DETAILS_CHANGED", message: "The station's price changed since you reviewed it. Please review the new request. Nothing was requested." },
    });
    api.approveWalkInAction.mockResolvedValue({ action: stale, replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    expect(h.result.current.actions[0]!.status).toBe("stale");
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("switching conversation while approving: the answer stays out of the new one, and the page is still told the request was sent", async () => {
    const answer = deferred<Awaited<ReturnType<typeof service.approveWalkInAction>>>();
    api.approveWalkInAction.mockReturnValue(answer.promise);
    const h = mount();
    await openA(h);
    await act(async () => void h.result.current.approveAction(proposed.id));
    await act(async () => void (await h.result.current.openConversation(B.id)));
    await act(async () => answer.resolve({ action: sent, replayed: false, inProgress: false }));
    expect([h.result.current.activeId, h.result.current.actions]).toEqual([B.id, []]);
    expect(onWalkInRequested).toHaveBeenCalledTimes(1);
  });
});

describe("reject", () => {
  it("sends one rejection to the walk-in route and shows the server's answer", async () => {
    api.rejectWalkInAction.mockResolvedValue({ ...proposed, status: "rejected" });
    const h = mount();
    await openA(h);
    await act(async () => {
      void h.result.current.rejectAction(proposed.id);
      void h.result.current.rejectAction(proposed.id);
    });
    expect(api.rejectWalkInAction).toHaveBeenCalledTimes(1);
    expect(api.rejectWalkInAction).toHaveBeenCalledWith(A.id, proposed.id);
    expect(api.rejectAction).not.toHaveBeenCalled();
    expect(h.result.current.actions[0]!.status).toBe("rejected");
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("a refused rejection keeps the server's reason", async () => {
    api.rejectWalkInAction.mockRejectedValue(apiError("error-action-not-pending"));
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.rejectAction(proposed.id)));
    expect(h.result.current.actionErrors[proposed.id]).toBeDefined();
    expect(h.result.current.actionOps).toEqual({});
  });
});

describe("expiry and what the hook will not send", () => {
  it("a request past the server's deadline: Approve and Reject send nothing, even before the server has marked it expired", async () => {
    actionsOfA = [{ ...proposed, expiresAt: new Date(Date.now() - 1000).toISOString() }];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
      await h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(api.rejectWalkInAction).not.toHaveBeenCalled();
  });

  it.each(["stale", "expired", "superseded", "rejected", "failed_before_create", "outcome_unknown", "approving", "cancelled"] as const)("a %s request: nothing is sent", async (status) => {
    actionsOfA = [{ ...proposed, status }];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
      await h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(api.rejectWalkInAction).not.toHaveBeenCalled();
  });
});

describe("an unknown outcome after the deadline", () => {
  const late = walkInAction({
    id: proposed.id,
    status: "outcome_unknown",
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
    failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking whether your request went through…" },
  });

  it("is sent again only by the driver's own tap: once for a double tap, with the request's own hash; reading it sends nothing", async () => {
    actionsOfA = [late];
    api.approveWalkInAction.mockResolvedValue({ action: sent, replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    await advance(60_000); // the status checks run: they only read
    expect(api.approveWalkInAction).not.toHaveBeenCalled();

    await act(async () => void (await Promise.all([h.result.current.approveAction(late.id), h.result.current.approveAction(late.id)])));
    expect(api.approveWalkInAction).toHaveBeenCalledTimes(1);
    expect(api.approveWalkInAction.mock.calls[0]![1]).toMatchObject({ id: late.id, paramsHash: late.paramsHash });
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
  });

  it("cannot be rejected, and a booking in the same position is never sent again from here", async () => {
    const booking = bookingAction("action-propose", { status: "outcome_unknown", expiresAt: new Date(Date.now() - 60_000).toISOString() });
    actionsOfA = [late, booking];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.rejectAction(late.id);
      await h.result.current.approveAction(booking.id);
    });
    expect(api.rejectWalkInAction).not.toHaveBeenCalled();
    expect(api.approveAction).not.toHaveBeenCalled();
  });
});

describe("an unknown outcome", () => {
  const unknown = walkInAction({
    id: proposed.id,
    status: "outcome_unknown",
    failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking whether your request went through…" },
  });

  it("is read again, slower each time, until the server settles it; the page is told only once it was sent", async () => {
    api.approveWalkInAction.mockResolvedValue({ action: unknown, replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    actionsOfA = [unknown];
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    expect(h.result.current.actions[0]!.status).toBe("outcome_unknown");
    expect(onWalkInRequested).not.toHaveBeenCalled(); // not known to have been sent
    const reads = () => api.getConversation.mock.calls.length;
    const before = reads();
    await advance(ACTION_CHECK_DELAYS_MS[0]! + 1);
    expect(reads()).toBe(before + 1);
    expect(onWalkInRequested).not.toHaveBeenCalled();
    actionsOfA = [sent];
    await advance(ACTION_CHECK_DELAYS_MS[1]! + 1);
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
    expect(onWalkInRequested).toHaveBeenCalledTimes(1);
    expect(onWalkInRequested).toHaveBeenCalledWith({ walkInId: sent.result!.walkInId });
    // Settled: no more reads.
    const settled = reads();
    await advance(60_000);
    expect(reads()).toBe(settled);
  });

  it("only the request's status says it was sent: an unknown outcome that carries a result is not reported", async () => {
    const odd = { ...unknown, result: sent.result };
    api.approveWalkInAction.mockResolvedValue({ action: odd, replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    expect(h.result.current.actions[0]!.status).toBe("outcome_unknown");
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("one that settles as not sent is never reported as sent", async () => {
    api.approveWalkInAction.mockResolvedValue({ action: unknown, replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    actionsOfA = [
      walkInAction({
        id: proposed.id,
        status: "failed_before_create",
        failure: { stage: "before_create", code: "ALREADY_ACTIVE", message: "You already have a walk-in in progress. Nothing was requested." },
      }),
    ];
    await advance(ACTION_CHECK_DELAYS_MS[0]! + 1);
    expect(h.result.current.actions[0]!.status).toBe("failed_before_create");
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });
});

describe("review again", () => {
  it("prepares the same station and car as a new request", async () => {
    actionsOfA = [{ ...proposed, status: "expired" }];
    api.createWalkInProposal.mockResolvedValue(walkInAction({ id: "64b0000000000000000000a2" }));
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.reviewAgain(proposed.id)));
    expect(api.createWalkInProposal).toHaveBeenCalledWith(A.id, { stationId: proposed.walkIn.stationId, selectedCarId: proposed.walkIn.carId });
    expect(api.createBookingProposal).not.toHaveBeenCalled();
  });

  it("an earlier booking is still reviewed again as a booking", async () => {
    const expired = bookingAction("action-propose", { status: "expired" });
    actionsOfA = [expired];
    api.createBookingProposal.mockResolvedValue(bookingAction("action-propose"));
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.reviewAgain(expired.id)));
    expect(api.createBookingProposal).toHaveBeenCalledTimes(1);
    expect(api.createWalkInProposal).not.toHaveBeenCalled();
  });
});

describe("bookings are unchanged", () => {
  it("a booking approve uses the booking route, tells the map about a booking, and never about a walk-in", async () => {
    const booking = bookingAction("action-propose", { expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    actionsOfA = [booking];
    api.approveAction.mockResolvedValue({ action: bookingAction("action-approve", { id: booking.id }), replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.approveAction(booking.id)));
    expect(api.approveAction).toHaveBeenCalledWith(A.id, expect.objectContaining({ id: booking.id, paramsHash: booking.paramsHash }));
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
    expect(onWalkInRequested).not.toHaveBeenCalled();
  });

  it("a booking reject uses the booking route", async () => {
    const booking = bookingAction("action-propose", { expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    actionsOfA = [booking];
    api.rejectAction.mockResolvedValue(bookingAction("action-reject", { id: booking.id }));
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.rejectAction(booking.id)));
    expect(api.rejectAction).toHaveBeenCalledTimes(1);
    expect(api.rejectWalkInAction).not.toHaveBeenCalled();
  });
});

describe("typed chat never acts on a request", () => {
  it.each(["yes", "approve", "Approve it", "reject", "cancel", "cancel my walk-in", "go ahead", "confirm", "haan", "👍", "#"])("typing %j only sends a chat message", async (text) => {
    api.sendMessage.mockResolvedValue(turn(A.id, 2, "turn-conversational"));
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.sendMessage(text)));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0]![1]).toMatchObject({ text });
    for (const fn of [api.approveWalkInAction, api.rejectWalkInAction, api.approveAction, api.rejectAction, api.createWalkInProposal, api.createBookingProposal]) expect(fn).not.toHaveBeenCalled();
    // The request still waits for its button.
    expect(h.result.current.actions[0]!.status).toBe("proposed");
    expect(h.result.current.actionOps).toEqual({});
  });
});
