/* The reducer's booking-request state (Phase 5f): status only ever comes from a server record, late answers stay out. */
import { describe, expect, it } from "vitest";
import { bookingAction, capturedActions, conv, messages } from "../test/data";
import type { AgentError } from "./agentErrors";
import { agentReducer, createInitialState, selectActionsToCheck, selectLiveAction, type AgentAction, type AgentState } from "./agentReducer";

const A = conv(1);
const B = conv(2);
const run = (state: AgentState, ...actions: AgentAction[]) => actions.reduce(agentReducer, state);
const refused: AgentError = { kind: "unknown", message: "This booking request can no longer be approved.", status: 409, code: "ACTION_NOT_PENDING", retryable: false, toastShown: false };

const proposed = bookingAction("action-propose");
const succeeded = bookingAction("action-approve", { id: proposed.id });

/** Conversation A open and loaded, with the given requests. */
const openA = (actions = [proposed]) =>
  run(
    createInitialState(),
    { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
    { type: "MESSAGES_LOADED", loadId: 1, conversationId: A.id, conversation: A, messages: messages(2), actions },
  );

describe("loading", () => {
  it("a conversation's requests come with it; another conversation starts with none of them", () => {
    const s = openA();
    expect(s.actions.map((a) => a.id)).toEqual([proposed.id]);
    expect(selectLiveAction(s)?.id).toBe(proposed.id);
    const b = run(s, { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 2 });
    expect([b.actions, b.actionOps, b.actionErrors]).toEqual([[], {}, {}]);
    expect(selectLiveAction(b)).toBeNull();
  });

  it("a load answered without requests (an older server) holds none", () => {
    const s = run(createInitialState(), { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 }, { type: "MESSAGES_LOADED", loadId: 1, conversationId: A.id, conversation: A, messages: [] });
    expect(s.actions).toEqual([]);
  });

  it("finished requests are not live", () => {
    expect(selectLiveAction(openA(capturedActions.mixed()))).toBeNull();
    expect(selectLiveAction(openA(capturedActions.supersededExpired()))).toBeNull();
  });
});

describe("approve and reject", () => {
  it("approving: the op is recorded (buttons off), then the server's answer replaces the request", () => {
    const started = run(openA(), { type: "APPROVE_STARTED", conversationId: A.id, actionId: proposed.id });
    expect(started.actionOps).toEqual({ [proposed.id]: "approve" });
    expect(started.actions[0]!.status).toBe("proposed"); // never assumed: still what the server last said
    const done = run(started, { type: "APPROVE_SUCCEEDED", conversationId: A.id, action: succeeded });
    expect(done.actionOps).toEqual({});
    expect(done.actions.map((a) => [a.id, a.status])).toEqual([[proposed.id, "succeeded"]]);
  });

  it("a refusal clears the op and keeps the reason for that request; the request's status is left as the server said", () => {
    const s = run(openA(), { type: "APPROVE_STARTED", conversationId: A.id, actionId: proposed.id }, { type: "APPROVE_FAILED", conversationId: A.id, actionId: proposed.id, error: refused });
    expect(s.actionOps).toEqual({});
    expect(s.actionErrors[proposed.id]).toBe(refused);
    expect(s.actions[0]!.status).toBe("proposed");
    // Trying again clears the old reason.
    expect(run(s, { type: "REJECT_STARTED", conversationId: A.id, actionId: proposed.id }).actionErrors).toEqual({});
  });

  it("reject works the same way", () => {
    const rejected = bookingAction("action-reject", { id: proposed.id });
    const s = run(openA(), { type: "REJECT_STARTED", conversationId: A.id, actionId: proposed.id });
    expect(s.actionOps[proposed.id]).toBe("reject");
    expect(run(s, { type: "REJECT_SUCCEEDED", conversationId: A.id, action: rejected }).actions[0]!.status).toBe("rejected");
  });

  it("an answer for a conversation no longer on screen changes nothing here (the server has it)", () => {
    const s = run(openA(), { type: "APPROVE_STARTED", conversationId: A.id, actionId: proposed.id }, { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 2 });
    const after = run(s, { type: "APPROVE_SUCCEEDED", conversationId: A.id, action: succeeded }, { type: "ACTION_UPSERTED", conversationId: A.id, action: succeeded });
    expect(after.actions).toEqual([]);
    expect(after.actionOps).toEqual({});
  });
});

describe("refreshes", () => {
  it("a refresh replaces the requests with the server's, and closes its read", () => {
    const r = run(openA(), { type: "ACTIONS_READ_STARTED", readId: 7 }, { type: "ACTIONS_REFRESHED", conversationId: A.id, readId: 7, actions: [succeeded] });
    expect(r.actions[0]!.status).toBe("succeeded");
    expect(r.actionReads).toEqual({});
  });

  it("a refresh that started before an answer arrived cannot put the older state back", () => {
    const answered = run(
      openA(),
      { type: "ACTIONS_READ_STARTED", readId: 7 },
      { type: "APPROVE_STARTED", conversationId: A.id, actionId: proposed.id },
      { type: "APPROVE_SUCCEEDED", conversationId: A.id, action: succeeded },
    );
    const late = run(answered, { type: "ACTIONS_REFRESHED", conversationId: A.id, readId: 7, actions: [proposed] });
    expect(late.actions[0]!.status).toBe("succeeded");
  });

  it("a refresh that started after a refusal applies (the order of dispatches decides, not when the screen updated)", () => {
    const s = run(
      openA(),
      { type: "APPROVE_STARTED", conversationId: A.id, actionId: proposed.id },
      { type: "APPROVE_FAILED", conversationId: A.id, actionId: proposed.id, error: refused },
      { type: "ACTIONS_READ_STARTED", readId: 8 },
      { type: "ACTIONS_REFRESHED", conversationId: A.id, readId: 8, actions: [{ ...proposed, status: "expired" }] },
    );
    expect(s.actions[0]!.status).toBe("expired");
  });

  it("a refresh for another conversation, or one never started, is ignored", () => {
    const s = run(openA(), { type: "ACTIONS_READ_STARTED", readId: 7 });
    expect(run(s, { type: "ACTIONS_REFRESHED", conversationId: B.id, readId: 7, actions: [succeeded] }).actions[0]!.status).toBe("proposed");
    expect(run(openA(), { type: "ACTIONS_REFRESHED", conversationId: A.id, readId: 99, actions: [succeeded] }).actions[0]!.status).toBe("proposed");
  });

  it("a new request is added newest first", () => {
    const older = bookingAction("action-reject", { createdAt: "2026-12-11T03:00:00.000Z" });
    const s = run(openA([older]), { type: "ACTION_UPSERTED", conversationId: A.id, action: proposed });
    expect(s.actions.map((a) => a.id)).toEqual([proposed.id, older.id]);
  });
});

describe("what needs checking with the server", () => {
  it("a request being sent or with an unknown outcome is checked again, unless an approve or reject of ours is still running", () => {
    expect(selectActionsToCheck(openA())).toBe(false);
    const unknown = bookingAction("action-approve-unknown");
    expect(selectActionsToCheck(openA([unknown]))).toBe(true);
    expect(selectActionsToCheck(openA([{ ...proposed, status: "approving" }]))).toBe(true);
    expect(selectActionsToCheck(run(openA([unknown, proposed]), { type: "APPROVE_STARTED", conversationId: A.id, actionId: proposed.id }))).toBe(false);
    expect(selectActionsToCheck(openA([succeeded]))).toBe(false);
  });
});
