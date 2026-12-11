/* The reducer with both kinds of request (Phase 6f): one list, status only from a server record, each request found by its own id. */
import { describe, expect, it } from "vitest";
import { bookingAction, conv, messages, sentWalkIn, walkInAction } from "../test/data";
import type { AgentError } from "./agentErrors";
import { agentReducer, createInitialState, selectActionsToCheck, selectLiveAction, type AgentAction, type AgentState } from "./agentReducer";

const A = conv(1);
const B = conv(2);
const run = (state: AgentState, ...actions: AgentAction[]) => actions.reduce(agentReducer, state);
const refused: AgentError = { kind: "unknown", message: "This request can no longer be approved.", status: 409, code: "ACTION_NOT_PENDING", retryable: false, toastShown: false };

const booking = bookingAction("action-propose", { createdAt: "2026-12-11T09:00:00.000Z" });
const walkIn = walkInAction({ createdAt: "2026-12-11T09:05:00.000Z" });

const openA = (actions: AgentState["actions"] = [walkIn]) =>
  run(
    createInitialState(),
    { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
    { type: "MESSAGES_LOADED", loadId: 1, conversationId: A.id, conversation: A, messages: messages(2), actions },
  );

describe("a conversation's requests", () => {
  it("hold both kinds, newest first, each as the server gave it", () => {
    const s = run(openA([booking]), { type: "ACTION_UPSERTED", conversationId: A.id, action: walkIn });
    expect(s.actions.map((a) => [a.kind, a.id])).toEqual([
      ["walk_in", walkIn.id],
      ["booking", booking.id],
    ]);
  });

  it("the live one is whichever kind is open", () => {
    expect(selectLiveAction(openA([walkIn]))?.kind).toBe("walk_in");
    expect(selectLiveAction(openA([booking]))?.kind).toBe("booking");
    expect(
      selectLiveAction(
        openA([
          { ...walkIn, status: "rejected" },
          { ...booking, status: "superseded" },
        ]),
      ),
    ).toBeNull();
  });

  it("a new walk-in proposal and the booking it replaced: the server's states are taken as they come", () => {
    const s = run(
      openA([booking]),
      { type: "ACTION_UPSERTED", conversationId: A.id, action: walkIn },
      { type: "ACTIONS_READ_STARTED", readId: 1 },
      {
        type: "ACTIONS_REFRESHED",
        conversationId: A.id,
        readId: 1,
        actions: [walkIn, { ...booking, status: "superseded" }],
      },
    );
    expect(s.actions.map((a) => [a.kind, a.status])).toEqual([
      ["walk_in", "proposed"],
      ["booking", "superseded"],
    ]);
  });

  it("another conversation starts with none of them", () => {
    const b = run(openA(), { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 2 });
    expect([b.actions, b.actionOps, b.actionErrors]).toEqual([[], {}, {}]);
  });
});

describe("approve and reject of a walk-in request", () => {
  it("one in progress is kept by its own id, and the answer replaces only that request", () => {
    const started = run(openA([walkIn, booking]), { type: "APPROVE_STARTED", conversationId: A.id, actionId: walkIn.id });
    expect(started.actionOps).toEqual({ [walkIn.id]: "approve" });
    const done = run(started, { type: "APPROVE_SUCCEEDED", conversationId: A.id, action: sentWalkIn({ id: walkIn.id, createdAt: walkIn.createdAt }) });
    expect(done.actionOps).toEqual({});
    expect(done.actions.find((a) => a.id === walkIn.id)?.status).toBe("succeeded");
    expect(done.actions.find((a) => a.id === booking.id)).toEqual(booking);
  });

  it("a rejection is the server's answer; a refusal keeps the server's reason", () => {
    const rejected = run(openA(), { type: "REJECT_STARTED", conversationId: A.id, actionId: walkIn.id }, { type: "REJECT_SUCCEEDED", conversationId: A.id, action: { ...walkIn, status: "rejected" } });
    expect(rejected.actions[0]!.status).toBe("rejected");
    const failed = run(openA(), { type: "APPROVE_STARTED", conversationId: A.id, actionId: walkIn.id }, { type: "APPROVE_FAILED", conversationId: A.id, actionId: walkIn.id, error: refused });
    expect([failed.actionOps, failed.actionErrors[walkIn.id]?.message, failed.actions[0]!.status]).toEqual([{}, refused.message, "proposed"]);
  });

  it("an answer for another conversation is kept out", () => {
    const s = run(
      openA(),
      { type: "OPENED" },
      { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 2 },
      { type: "APPROVE_SUCCEEDED", conversationId: A.id, action: sentWalkIn({ id: walkIn.id }) },
    );
    expect(s.actions).toEqual([]);
  });

  it("an older read cannot put a sent request back to waiting", () => {
    const s = run(
      openA(),
      { type: "ACTIONS_READ_STARTED", readId: 1 },
      { type: "APPROVE_STARTED", conversationId: A.id, actionId: walkIn.id },
      { type: "APPROVE_SUCCEEDED", conversationId: A.id, action: sentWalkIn({ id: walkIn.id, createdAt: walkIn.createdAt }) },
      { type: "ACTIONS_REFRESHED", conversationId: A.id, readId: 1, actions: [walkIn] },
    );
    expect(s.actions[0]!.status).toBe("succeeded");
  });
});

describe("a request being sent or its outcome checked", () => {
  it.each(["approving", "outcome_unknown"] as const)("a walk-in %s is read again; a waiting or finished one is not", (status) => {
    expect(selectActionsToCheck(openA([{ ...walkIn, status }]))).toBe(true);
    expect(selectActionsToCheck(openA([walkIn]))).toBe(false);
    expect(selectActionsToCheck(openA([sentWalkIn()]))).toBe(false);
  });

  it("not while an approve of its own is being sent", () => {
    const s = run(openA([{ ...walkIn, status: "approving" }]), { type: "APPROVE_STARTED", conversationId: A.id, actionId: walkIn.id });
    expect(selectActionsToCheck(s)).toBe(false);
  });
});
