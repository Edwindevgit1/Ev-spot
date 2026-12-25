/*
 * useAgent's booking requests (Phase 5f), with the network functions mocked and real captured requests as data: one approve
 * per click however fast, status only from the server, refresh while approving, unknown outcomes checked until settled,
 * conversation switches, and the map told once when a booking it approved was made.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentContextInput, BookingAction } from "../types";
import { apiError, bookingAction, conv, deferred, messages } from "../test/data";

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
}));

import * as service from "../services/agent.service";
import { ACTION_CHECK_DELAYS_MS, useAgent } from "./useAgent";
import { rememberOpenChat } from "../lib/openChat";

const api = vi.mocked(service);
const A = conv(1);
const B = conv(2);
const CAR = "64b0000000000000000000c1";
/** A captured proposal, with its approval deadline moved into the future (the captured one has passed by now). */
const proposed = bookingAction("action-propose", { expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
const succeeded = bookingAction("action-approve", { id: proposed.id });
const INPUT = { stationId: proposed.booking.stationId, chargerIndex: 0, startsAt: proposed.booking.startsAt, slotDate: proposed.booking.slotDate, socCurrent: 30, socTarget: 90 };

let context: AgentContextInput;
let onBookingCreated: ReturnType<typeof vi.fn<(booking: { bookingId: string; reference?: string }) => void>>;
/** What GET /conversations/:id answers for A, changeable per test. */
let actionsOfA: BookingAction[];

const mount = () => renderHook(() => useAgent({ context, onBookingCreated }));
type Hook = ReturnType<typeof mount>;
async function openA(h: Hook) {
  await act(async () => {
    await h.result.current.open();
  });
  expect(h.result.current.activeId).toBe(A.id);
}
/** Lets pending promises and timers up to `ms` run. */
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  vi.useFakeTimers({ shouldAdvanceTime: false });
  context = { selectedCarId: CAR, location: null, selectedStationId: null };
  onBookingCreated = vi.fn();
  actionsOfA = [proposed];
  api.listConversations.mockResolvedValue([A, B]);
  api.getConversation.mockImplementation(async (id) => (id === A.id ? { conversation: A, messages: messages(2), actions: actionsOfA } : { conversation: B, messages: messages(2, 20), actions: [] }));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("approve", () => {
  it("a double click in the same tick sends one approval, with the request's own hash", async () => {
    const answer = deferred<Awaited<ReturnType<typeof service.approveAction>>>();
    api.approveAction.mockReturnValue(answer.promise);
    const h = mount();
    await openA(h);
    await act(async () => {
      void h.result.current.approveAction(proposed.id);
      void h.result.current.approveAction(proposed.id);
      void h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveAction).toHaveBeenCalledTimes(1);
    expect(api.approveAction).toHaveBeenCalledWith(A.id, expect.objectContaining({ id: proposed.id, paramsHash: proposed.paramsHash }));
    expect(api.rejectAction).not.toHaveBeenCalled();
    expect(h.result.current.actionOps).toEqual({ [proposed.id]: "approve" });
    await act(async () => answer.resolve({ action: succeeded, replayed: false, inProgress: false }));
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
    expect(h.result.current.actionOps).toEqual({});
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
    expect(onBookingCreated).toHaveBeenCalledWith({ bookingId: succeeded.result!.bookingId, reference: succeeded.result!.reference });
  });

  it("nothing is sent for a request that is not waiting for the driver", async () => {
    actionsOfA = [succeeded];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
      await h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveAction).not.toHaveBeenCalled();
    expect(api.rejectAction).not.toHaveBeenCalled();
    expect(onBookingCreated).not.toHaveBeenCalled(); // made before this session: not reported as new
  });

  it("a refused approval keeps the server's reason and reads the request again from the server", async () => {
    api.approveAction.mockRejectedValue(apiError("error-action-not-pending"));
    const h = mount();
    await openA(h);
    actionsOfA = [{ ...proposed, status: "expired" }];
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
    });
    await advance(0);
    expect(h.result.current.actionErrors[proposed.id]?.message).toBe("This booking request can no longer be approved. Please review a new one.");
    expect(h.result.current.actions[0]!.status).toBe("expired");
    expect(onBookingCreated).not.toHaveBeenCalled();
  });

  it("reject sends one rejection and shows the server's answer", async () => {
    api.rejectAction.mockResolvedValue(bookingAction("action-reject", { id: proposed.id }));
    const h = mount();
    await openA(h);
    await act(async () => {
      void h.result.current.rejectAction(proposed.id);
      void h.result.current.rejectAction(proposed.id);
    });
    expect(api.rejectAction).toHaveBeenCalledTimes(1);
    expect(h.result.current.actions[0]!.status).toBe("rejected");
  });

  it("switching conversation while approving: the answer stays out of the new one, and the map is still told about the booking", async () => {
    const answer = deferred<Awaited<ReturnType<typeof service.approveAction>>>();
    api.approveAction.mockReturnValue(answer.promise);
    const h = mount();
    await openA(h);
    await act(async () => void h.result.current.approveAction(proposed.id));
    await act(async () => {
      await h.result.current.openConversation(B.id);
    });
    await act(async () => answer.resolve({ action: succeeded, replayed: false, inProgress: false }));
    expect(h.result.current.activeId).toBe(B.id);
    expect(h.result.current.actions).toEqual([]);
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
  });
});

describe("what the hook will not send", () => {
  it("a request past the server's deadline: Approve and Reject send nothing, even before the server has marked it expired", async () => {
    actionsOfA = [{ ...proposed, expiresAt: new Date(Date.now() - 1000).toISOString() }];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
      await h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveAction).not.toHaveBeenCalled();
    expect(api.rejectAction).not.toHaveBeenCalled();
  });

  it.each(["stale", "expired", "superseded", "rejected", "failed_before_create", "outcome_unknown", "approving"] as const)("a %s request: nothing is sent", async (status) => {
    actionsOfA = [{ ...proposed, status }];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
      await h.result.current.rejectAction(proposed.id);
    });
    expect(api.approveAction).not.toHaveBeenCalled();
    expect(api.rejectAction).not.toHaveBeenCalled();
  });
});

describe("answers in the wrong order or place", () => {
  it("an older read that answers after the approval cannot put the request back to waiting", async () => {
    api.createBookingProposal.mockResolvedValue(proposed);
    api.approveAction.mockResolvedValue({ action: succeeded, replayed: false, inProgress: false });
    actionsOfA = [];
    const h = mount();
    await openA(h);
    // The read that follows the proposal is slow, and answers with the state from before the approval.
    const slowRead = deferred<Awaited<ReturnType<typeof service.getConversation>>>();
    api.getConversation.mockReturnValueOnce(slowRead.promise);
    await act(async () => {
      await h.result.current.proposeBooking(INPUT);
    });
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
    });
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
    await act(async () => slowRead.resolve({ conversation: A, messages: messages(2), actions: [proposed] }));
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
  });

  it("switching conversation while rejecting: the answer stays out of the new one", async () => {
    const answer = deferred<BookingAction>();
    api.rejectAction.mockReturnValue(answer.promise);
    const h = mount();
    await openA(h);
    await act(async () => void h.result.current.rejectAction(proposed.id));
    await act(async () => {
      await h.result.current.openConversation(B.id);
    });
    await act(async () => answer.resolve(bookingAction("action-reject", { id: proposed.id })));
    expect([h.result.current.activeId, h.result.current.actions]).toEqual([B.id, []]);
    expect(onBookingCreated).not.toHaveBeenCalled();
  });
});

describe("the map is told only about a booking that was made", () => {
  it("not for a proposal, a rejection, a request refused before sending, or an unknown outcome that stays unknown", async () => {
    api.createBookingProposal.mockResolvedValue(proposed);
    actionsOfA = [];
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.proposeBooking(INPUT)));
    expect(onBookingCreated).not.toHaveBeenCalled();

    // Rejected.
    actionsOfA = [proposed];
    api.rejectAction.mockResolvedValue(bookingAction("action-reject", { id: proposed.id }));
    await act(async () => void (await h.result.current.rejectAction(proposed.id)));

    // Refused before anything was sent (wallet short).
    const second = { ...proposed, id: "6b1b760c3ddc21046a64c6a1" };
    actionsOfA = [second];
    await act(async () => void (await h.result.current.openConversation(B.id)));
    await act(async () => void (await h.result.current.openConversation(A.id)));
    api.approveAction.mockResolvedValueOnce({ action: bookingAction("action-approve-insufficient", { id: second.id }), replayed: false, inProgress: false });
    await act(async () => void (await h.result.current.approveAction(second.id)));
    expect(h.result.current.actions[0]!.status).toBe("failed_before_create");

    // Unknown outcome, still unknown after the server is asked again.
    const third = { ...proposed, id: "6b1b760c3ddc21046a64c6a2" };
    actionsOfA = [third];
    await act(async () => void (await h.result.current.openConversation(B.id)));
    await act(async () => void (await h.result.current.openConversation(A.id)));
    const unknown = bookingAction("action-approve-unknown", { id: third.id });
    api.approveAction.mockResolvedValueOnce({ action: unknown, replayed: false, inProgress: false });
    actionsOfA = [unknown];
    await act(async () => void (await h.result.current.approveAction(third.id)));
    await advance(ACTION_CHECK_DELAYS_MS[0]!);
    expect(h.result.current.actions[0]!.status).toBe("outcome_unknown");

    expect(onBookingCreated).not.toHaveBeenCalled();
  });

  it("a replayed approval of a booking made earlier in this session is not reported twice", async () => {
    api.approveAction.mockResolvedValue({ action: succeeded, replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    await act(async () => void (await h.result.current.approveAction(proposed.id)));
    actionsOfA = [succeeded];
    await act(async () => void (await h.result.current.openConversation(B.id)));
    await act(async () => void (await h.result.current.openConversation(A.id)));
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
  });
});

describe("checking with the server", () => {
  it("refresh while approving: the request loads as being sent, is read again until settled, and the map is told once", async () => {
    actionsOfA = [{ ...proposed, status: "approving" }];
    const h = mount();
    await openA(h);
    expect(h.result.current.actions[0]!.status).toBe("approving");
    expect(api.approveAction).not.toHaveBeenCalled(); // never sent again from here
    const reads = () => api.getConversation.mock.calls.filter((c) => c[0] === A.id).length;
    const before = reads();
    await advance(ACTION_CHECK_DELAYS_MS[0]!);
    expect(reads()).toBe(before + 1);
    actionsOfA = [succeeded];
    await advance(ACTION_CHECK_DELAYS_MS[1]!);
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
    const settled = reads();
    await advance(60_000);
    expect(reads()).toBe(settled); // nothing left to check
  });

  it("an unknown outcome is read again, more slowly each time, until the server knows", async () => {
    api.approveAction.mockResolvedValue({ action: bookingAction("action-approve-unknown", { id: proposed.id }), replayed: false, inProgress: false });
    const h = mount();
    await openA(h);
    actionsOfA = [bookingAction("action-approve-unknown", { id: proposed.id })];
    await act(async () => {
      await h.result.current.approveAction(proposed.id);
    });
    expect(h.result.current.actions[0]!.status).toBe("outcome_unknown");
    const reads = () => api.getConversation.mock.calls.length;
    const start = reads();
    for (const d of ACTION_CHECK_DELAYS_MS.slice(0, 3)) await advance(d);
    expect(reads()).toBe(start + 3);
    await advance(ACTION_CHECK_DELAYS_MS[3]! - 1);
    expect(reads()).toBe(start + 3); // the fourth waits longer
    actionsOfA = [succeeded];
    await advance(1);
    expect(h.result.current.actions[0]!.status).toBe("succeeded");
    expect(api.approveAction).toHaveBeenCalledTimes(1);
    expect(onBookingCreated).toHaveBeenCalledTimes(1);
  });

  it("checking stops when the driver switches to another conversation", async () => {
    actionsOfA = [{ ...proposed, status: "approving" }];
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.openConversation(B.id);
    });
    const reads = api.getConversation.mock.calls.length;
    await advance(60_000);
    expect(api.getConversation.mock.calls.length).toBe(reads);
  });
});

describe("proposing", () => {
  it("sends the picked slot and battery levels with the map's selected car, then reads the conversation's requests again", async () => {
    api.createBookingProposal.mockResolvedValue(proposed);
    actionsOfA = [];
    const h = mount();
    await openA(h);
    actionsOfA = [proposed];
    let r!: Awaited<ReturnType<typeof h.result.current.proposeBooking>>;
    await act(async () => {
      r = await h.result.current.proposeBooking(INPUT);
    });
    expect(r.ok).toBe(true);
    expect(api.createBookingProposal).toHaveBeenCalledWith(A.id, { ...INPUT, selectedCarId: CAR });
    await advance(0);
    expect(api.getConversation.mock.calls.filter((c) => c[0] === A.id).length).toBe(2);
    expect(h.result.current.liveAction?.id).toBe(proposed.id);
  });

  it("without a selected car nothing is sent", async () => {
    context = { ...context, selectedCarId: null };
    const h = mount();
    await openA(h);
    let r!: Awaited<ReturnType<typeof h.result.current.proposeBooking>>;
    await act(async () => {
      r = await h.result.current.proposeBooking(INPUT);
    });
    expect(r).toMatchObject({ ok: false, error: { message: "Select the car you are charging on the map first." } });
    expect(api.createBookingProposal).not.toHaveBeenCalled();
    expect(h.result.current.carSelected).toBe(false);
  });

  it("the server's refusal is returned for the form to show", async () => {
    api.createBookingProposal.mockRejectedValue(apiError("error-slot-unavailable"));
    const h = mount();
    await openA(h);
    let r!: Awaited<ReturnType<typeof h.result.current.proposeBooking>>;
    await act(async () => {
      r = await h.result.current.proposeBooking(INPUT);
    });
    expect(r).toMatchObject({ ok: false, error: { code: "SLOT_UNAVAILABLE", message: "That slot is no longer available. Please pick another one." } });
  });

  it("review again prepares the same booking, with that request's own car, as a new request", async () => {
    actionsOfA = [{ ...proposed, status: "expired" }];
    context = { ...context, selectedCarId: "64b0000000000000000000c9" };
    api.createBookingProposal.mockResolvedValue({ ...proposed, id: "6b1b760c3ddc21046a64c6ff" });
    const h = mount();
    await openA(h);
    await act(async () => {
      await h.result.current.reviewAgain(proposed.id);
    });
    const b = proposed.booking;
    expect(api.createBookingProposal).toHaveBeenCalledWith(A.id, {
      stationId: b.stationId,
      chargerIndex: b.chargerIndex,
      startsAt: b.startsAt,
      slotDate: b.slotDate,
      socCurrent: b.socCurrent,
      socTarget: b.socTarget,
      selectedCarId: b.carId,
    });
    expect(api.approveAction).not.toHaveBeenCalled();
  });
});
