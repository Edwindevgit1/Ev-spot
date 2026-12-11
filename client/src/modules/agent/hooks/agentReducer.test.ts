import { describe, expect, it } from "vitest";
import { createMessageDraft } from "../services/agent.service";
import { agentError, conv, messages, turn } from "../test/data";
import {
  type AgentAction,
  agentReducer,
  type AgentState,
  canStartSend,
  createInitialState,
  isExpired,
  MESSAGE_PAGE_SIZE,
  selectActivePending,
  selectCurrentResults,
  selectVisibleMessages,
} from "./agentReducer";

const run = (actions: AgentAction[], from: AgentState = createInitialState()) => actions.reduce(agentReducer, from);
const A = conv(1);
const B = conv(2);
const draft = (text = "Find charging stations for my car.") => createMessageDraft(text, { selectedCarId: null, location: null, selectedStationId: null });
const NOW = "2026-12-10T06:00:00.000Z";

/** A state looking at conversation A, loaded with `n` messages. */
const viewing = (c = A, n = 2, extra: AgentAction[] = []) =>
  run([
    { type: "LIST_LOAD_STARTED", loadId: 1 },
    { type: "LIST_LOADED", loadId: 1, conversations: [A, B] },
    { type: "CONVERSATION_OPENED", conversationId: c.id, loadId: 2 },
    { type: "MESSAGES_LOADED", loadId: 2, conversationId: c.id, conversation: c, messages: messages(n) },
    ...extra,
  ]);

describe("the panel", () => {
  it("opens and closes without touching anything else", () => {
    const s = viewing();
    const closed = agentReducer(s, { type: "CLOSED" });
    expect(closed.isOpen).toBe(false);
    expect({ ...closed, isOpen: s.isOpen }).toEqual(s);
    expect(agentReducer(closed, { type: "OPENED" }).isOpen).toBe(true);
  });
  it("opening an open panel, or closing a closed one, changes nothing (same object)", () => {
    const open = agentReducer(createInitialState(), { type: "OPENED" });
    expect(agentReducer(open, { type: "OPENED" })).toBe(open);
    const initial = createInitialState();
    expect(agentReducer(initial, { type: "CLOSED" })).toBe(initial);
  });
});

describe("the conversation list", () => {
  it("loading, then loaded", () => {
    const loading = agentReducer(createInitialState(), { type: "LIST_LOAD_STARTED", loadId: 1 });
    expect([loading.listStatus, loading.listLoadId]).toEqual(["loading", 1]);
    const ready = agentReducer(loading, { type: "LIST_LOADED", loadId: 1, conversations: [A, B] });
    expect([ready.listStatus, ready.conversations.map((c) => c.id)]).toEqual(["ready", [A.id, B.id]]);
  });
  it("a failure is kept with its error, and a later load clears it", () => {
    const failed = run([
      { type: "LIST_LOAD_STARTED", loadId: 1 },
      { type: "LIST_FAILED", loadId: 1, error: agentError("error-llm-unavailable") },
    ]);
    expect([failed.listStatus, failed.listError?.kind]).toEqual(["error", "unavailable"]);
    expect(agentReducer(failed, { type: "LIST_LOAD_STARTED", loadId: 2 }).listError).toBeNull();
  });
  it("an answer from an older load is ignored (stale response protection)", () => {
    const s = run([
      { type: "LIST_LOAD_STARTED", loadId: 1 },
      { type: "LIST_LOAD_STARTED", loadId: 2 },
      { type: "LIST_LOADED", loadId: 1, conversations: [A] },
    ]);
    expect([s.listStatus, s.conversations]).toEqual(["loading", []]);
    expect(agentReducer(s, { type: "LIST_FAILED", loadId: 1, error: agentError("error-internal") }).listStatus).toBe("loading");
  });
  it("keeps the conversation on screen even when the list answer was asked for before it existed", () => {
    const s = run([
      { type: "LIST_LOAD_STARTED", loadId: 1 },
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 2 },
      { type: "MESSAGES_LOADED", loadId: 2, conversationId: A.id, conversation: A, messages: [] },
      { type: "LIST_LOADED", loadId: 1, conversations: [B] },
    ]);
    expect(s.conversations.map((c) => c.id).sort()).toEqual([A.id, B.id].sort());
  });
  it("does not bring a conversation deleted in this session back, even from a late list answer", () => {
    const s = run([
      { type: "LIST_LOAD_STARTED", loadId: 1 },
      { type: "DELETE_SUCCEEDED", conversationId: A.id },
      { type: "LIST_LOADED", loadId: 1, conversations: [A, B] },
    ]);
    expect(s.conversations.map((c) => c.id)).toEqual([B.id]);
  });
});

describe("opening a conversation", () => {
  it("shows it loading with no old messages, then loaded; and keeps the list's copy meanwhile", () => {
    const s = run([
      { type: "LIST_LOAD_STARTED", loadId: 1 },
      { type: "LIST_LOADED", loadId: 1, conversations: [A, B] },
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 2 },
    ]);
    expect([s.activeId, s.conversation?.id, s.messages, s.messagesStatus]).toEqual([A.id, A.id, [], "loading"]);
    const loaded = agentReducer(s, { type: "MESSAGES_LOADED", loadId: 2, conversationId: A.id, conversation: A, messages: messages(4) });
    expect([loaded.messagesStatus, loaded.messages.length]).toEqual(["ready", 4]);
  });
  it("a full page means there may be older messages; a short one means there are none", () => {
    expect(viewing(A, MESSAGE_PAGE_SIZE).hasMoreHistory).toBe(true);
    expect(viewing(A, MESSAGE_PAGE_SIZE - 1).hasMoreHistory).toBe(false);
  });
  it("a failed load is kept, and can be loaded again", () => {
    const s = run([
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
      { type: "MESSAGES_FAILED", loadId: 1, conversationId: A.id, error: agentError("error-llm-unavailable") },
    ]);
    expect([s.messagesStatus, s.error?.kind, s.activeId]).toEqual(["error", "unavailable", A.id]);
    expect(agentReducer(s, { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 2 }).error).toBeNull();
  });
  it("a conversation that is gone (404): dropped from the list, back to a new chat, with the reason", () => {
    const s = viewing();
    const opened = agentReducer(s, { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 9 });
    const gone = agentReducer(opened, { type: "MESSAGES_FAILED", loadId: 9, conversationId: B.id, error: agentError("error-not-found") });
    expect([gone.activeId, gone.conversations.map((c) => c.id), gone.error?.kind, gone.messagesStatus]).toEqual([null, [A.id], "not_found", "ready"]);
  });
});

describe("a late answer cannot change another conversation (stale response protection)", () => {
  it("messages of A arriving after the driver switched to B are dropped", () => {
    const s = run([
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
      { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 2 },
      { type: "MESSAGES_LOADED", loadId: 1, conversationId: A.id, conversation: A, messages: messages(3) },
    ]);
    expect([s.activeId, s.messages, s.messagesStatus]).toEqual([B.id, [], "loading"]);
  });
  it("an older load of the same conversation does not overwrite a newer one", () => {
    const s = run([
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 2 },
      { type: "MESSAGES_LOADED", loadId: 2, conversationId: A.id, conversation: A, messages: messages(4) },
      { type: "MESSAGES_LOADED", loadId: 1, conversationId: A.id, conversation: A, messages: messages(1) },
    ]);
    expect(s.messages).toHaveLength(4);
  });
  it("a late failure of an abandoned load does not show an error on the new view", () => {
    const s = run([
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
      { type: "NEW_CHAT_STARTED" },
      { type: "MESSAGES_FAILED", loadId: 1, conversationId: A.id, error: agentError("error-internal") },
    ]);
    expect([s.error, s.activeId]).toEqual([null, null]);
  });
  it("a late 404 for an abandoned conversation does not throw the driver out of the one they are in", () => {
    const s = run([
      { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 },
      { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 2 },
      { type: "MESSAGES_FAILED", loadId: 1, conversationId: A.id, error: agentError("error-not-found") },
    ]);
    expect([s.activeId, s.error]).toEqual([B.id, null]);
  });
});

describe("older messages", () => {
  const full = () => viewing(A, MESSAGE_PAGE_SIZE);
  it("are put before the ones shown, once, in order", () => {
    const s = run(
      [
        { type: "OLDER_LOAD_STARTED", loadId: 5, conversationId: A.id },
        { type: "OLDER_LOADED", loadId: 5, conversationId: A.id, messages: messages(10, -9) },
      ],
      full(),
    );
    expect(s.messages).toHaveLength(MESSAGE_PAGE_SIZE + 10);
    expect(s.messages[0]!.id).toBe(messages(1, -9)[0]!.id);
    expect(s.hasMoreHistory).toBe(false); // a short page: that was all of it
    expect(s.olderStatus).toBe("idle");
  });
  it("never repeats a message already shown", () => {
    const s = run(
      [
        { type: "OLDER_LOAD_STARTED", loadId: 5, conversationId: A.id },
        { type: "OLDER_LOADED", loadId: 5, conversationId: A.id, messages: [...messages(MESSAGE_PAGE_SIZE, 1)] },
      ],
      full(),
    );
    expect(s.messages).toHaveLength(MESSAGE_PAGE_SIZE);
  });
  it("one load at a time, and not when there is nothing more", () => {
    const loading = agentReducer(full(), { type: "OLDER_LOAD_STARTED", loadId: 5, conversationId: A.id });
    expect(agentReducer(loading, { type: "OLDER_LOAD_STARTED", loadId: 6, conversationId: A.id })).toBe(loading);
    const short = viewing(A, 3);
    expect(agentReducer(short, { type: "OLDER_LOAD_STARTED", loadId: 5, conversationId: A.id })).toBe(short);
  });
  it("a page for a conversation that is no longer on screen is dropped", () => {
    const loading = agentReducer(full(), { type: "OLDER_LOAD_STARTED", loadId: 5, conversationId: A.id });
    const away = agentReducer(loading, { type: "NEW_CHAT_STARTED" });
    const after = agentReducer(away, { type: "OLDER_LOADED", loadId: 5, conversationId: A.id, messages: messages(5, -4) });
    expect(after.messages).toEqual([]);
  });
  it("a failure is kept and can be tried again", () => {
    const s = run(
      [
        { type: "OLDER_LOAD_STARTED", loadId: 5, conversationId: A.id },
        { type: "OLDER_FAILED", loadId: 5, conversationId: A.id, error: agentError("error-internal") },
      ],
      full(),
    );
    expect([s.olderStatus, s.error?.kind, s.messages.length]).toEqual(["error", "server", MESSAGE_PAGE_SIZE]);
    expect(agentReducer(s, { type: "OLDER_LOAD_STARTED", loadId: 6, conversationId: A.id }).olderStatus).toBe("loading");
  });
});

describe("sending in an existing conversation", () => {
  it("the message appears at once as sending, with its own id kept", () => {
    const d = draft();
    const s = agentReducer(viewing(), { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW });
    const p = selectActivePending(s)!;
    expect([p.status, p.clientMessageId, p.conversationId, p.attempts]).toEqual(["sending", d.clientMessageId, A.id, 1]);
    const last = selectVisibleMessages(s).at(-1)!;
    expect([last.delivery, last.role, last.text, last.clientMessageId]).toEqual(["sending", "user", d.text, d.clientMessageId]);
    expect(canStartSend(s)).toBe(false);
  });

  it("the answer replaces the pending message with the server's two messages and updates the conversation", () => {
    const d = draft();
    const t = turn(A.id, 7);
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 10, turn: t },
      ],
      viewing(),
    );
    expect(s.pending).toEqual([]);
    expect(s.messages.slice(-2).map((m) => m.id)).toEqual([t.userMessage.id, t.assistantMessage.id]);
    expect(selectVisibleMessages(s).every((m) => m.delivery === "sent")).toBe(true);
    expect(s.conversation?.state.resultsCount).toBe(3);
    expect(canStartSend(s)).toBe(true);
  });

  it("DUPLICATE: the same answer applied twice (a replay) adds nothing the second time", () => {
    const d = draft();
    const t = turn(A.id, 7);
    const once = run(
      [
        { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 10, turn: t },
      ],
      viewing(),
    );
    const twice = agentReducer(once, { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 10, turn: t });
    expect(twice).toBe(once);
  });

  it("DUPLICATE: a replayed answer whose messages are already shown is not appended again", () => {
    // The history was reloaded after the server answered, and then the (replayed) answer to the same send arrives.
    const d = draft();
    const t = turn(A.id, 7, "turn-stations", { replayed: true });
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW },
        { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 20 },
        { type: "MESSAGES_LOADED", loadId: 20, conversationId: A.id, conversation: A, messages: [...messages(2), t.userMessage, t.assistantMessage] },
        { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 10, turn: t },
      ],
      viewing(),
    );
    expect(s.messages.filter((m) => m.id === t.userMessage.id)).toHaveLength(1);
    expect(s.messages.filter((m) => m.id === t.assistantMessage.id)).toHaveLength(1);
    expect(s.messages).toHaveLength(4);
  });

  it("DUPLICATE: a second message cannot start while one is being sent, nor the same message twice", () => {
    const d = draft();
    const first = agentReducer(viewing(), { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW });
    expect(agentReducer(first, { type: "SEND_STARTED", requestId: 11, draft: draft("Another one"), createdAt: NOW })).toBe(first);
    expect(agentReducer(first, { type: "SEND_STARTED", requestId: 12, draft: d, createdAt: NOW })).toBe(first);
    expect(first.pending).toHaveLength(1);
  });

  it("the server's stored copy of a message still being sent is not shown next to the pending one", () => {
    const d = draft("Hello there!");
    const base = viewing(A, 2);
    const stored = { ...messages(1, 3)[0]!, text: "Hello there!", status: "processing" as const };
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW },
        { type: "MESSAGES_LOADED", loadId: 2, conversationId: A.id, conversation: A, messages: [...base.messages, stored] },
      ],
      base,
    );
    const shown = selectVisibleMessages(s);
    expect(shown.filter((m) => m.text === "Hello there!")).toHaveLength(1);
    expect(shown.at(-1)!.delivery).toBe("sending");
  });
});

describe("failure and retry", () => {
  const failed = (errorName = "error-llm-unavailable", from = viewing()) => {
    const d = draft();
    const sent = agentReducer(from, { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW });
    return { d, s: agentReducer(sent, { type: "SEND_FAILED", clientMessageId: d.clientMessageId, requestId: 10, error: agentError(errorName) }) };
  };

  it("a failed message stays, marked failed, with its error and the same id", () => {
    const { d, s } = failed();
    const last = selectVisibleMessages(s).at(-1)!;
    expect([last.delivery, last.clientMessageId, last.error?.kind, last.text]).toEqual(["failed", d.clientMessageId, "unavailable", d.text]);
    expect(canStartSend(s)).toBe(false); // it must be retried or discarded first
  });

  it("RETRY: the same message goes again with the same id, the attempt count rises, and the error clears", () => {
    const { d, s } = failed();
    const retried = agentReducer(s, { type: "RETRY_STARTED", clientMessageId: d.clientMessageId, requestId: 11 });
    const p = selectActivePending(retried)!;
    expect([p.status, p.attempts, p.requestId, p.error, p.clientMessageId, p.draft]).toEqual(["sending", 2, 11, null, d.clientMessageId, d]);
    expect(p.draft).toBe(d); // the very same draft object: text and id cannot differ
  });

  it("RETRY: many failures and retries never change the id", () => {
    const { d, s: first } = failed("error-llm-unavailable");
    let s = first;
    for (let i = 0; i < 4; i++) {
      s = agentReducer(s, { type: "RETRY_STARTED", clientMessageId: d.clientMessageId, requestId: 20 + i });
      s = agentReducer(s, { type: "SEND_FAILED", clientMessageId: d.clientMessageId, requestId: 20 + i, error: agentError("error-internal") });
    }
    const p = s.pending[0]!;
    expect([p.clientMessageId, p.attempts, p.status]).toEqual([d.clientMessageId, 5, "failed"]);
  });

  it("only a failed message can be retried: a sending one, an unknown one, and an answered one are left alone", () => {
    const d = draft();
    const sending = agentReducer(viewing(), { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW });
    expect(agentReducer(sending, { type: "RETRY_STARTED", clientMessageId: d.clientMessageId, requestId: 11 })).toBe(sending);
    expect(agentReducer(sending, { type: "RETRY_STARTED", clientMessageId: "nope-nope-nope", requestId: 11 })).toBe(sending);
  });

  it("a failure from an attempt that is no longer the current one is ignored", () => {
    const { d, s } = failed();
    const retried = agentReducer(s, { type: "RETRY_STARTED", clientMessageId: d.clientMessageId, requestId: 11 });
    // The first attempt's failure arrives again, late: nothing changes.
    expect(agentReducer(retried, { type: "SEND_FAILED", clientMessageId: d.clientMessageId, requestId: 10, error: agentError("error-internal") })).toBe(retried);
  });

  it("an answer from an older attempt is ignored; the current attempt's answer is applied (and only once)", () => {
    const { d, s } = failed();
    const retried = agentReducer(s, { type: "RETRY_STARTED", clientMessageId: d.clientMessageId, requestId: 11 });
    const t = turn(A.id, 8);
    expect(agentReducer(retried, { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 10, turn: t })).toBe(retried);
    const done = agentReducer(retried, { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 11, turn: t });
    expect([done.pending.length, done.messages.length]).toEqual([0, 4]);
  });

  it("a rate limit remembers when the server said to try again", () => {
    const d = draft();
    const sent = agentReducer(viewing(), { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW });
    const s = agentReducer(sent, {
      type: "SEND_FAILED",
      clientMessageId: d.clientMessageId,
      requestId: 10,
      error: agentError("error-rate-limited", { "retry-after": "30" }),
      retryNotBefore: 1_000_030_000,
    });
    expect(selectVisibleMessages(s).at(-1)).toMatchObject({ delivery: "failed", retryNotBefore: 1_000_030_000 });
    expect(selectVisibleMessages(s).at(-1)!.error).toMatchObject({ kind: "rate_limited", retryAfterSec: 30 });
  });

  it("a closed conversation: it is marked closed, so nothing more can be sent into it", () => {
    const { s } = failed("error-conversation-closed");
    expect(s.conversation?.status).toBe("closed");
    expect(s.conversations.find((c) => c.id === A.id)?.status).toBe("closed");
    expect(canStartSend(agentReducer(s, { type: "PENDING_DISCARDED", clientMessageId: s.pending[0]!.clientMessageId }))).toBe(false);
  });

  it("a conversation that is gone (404 on send): removed from the list", () => {
    const { s } = failed("error-not-found");
    expect(s.conversations.map((c) => c.id)).toEqual([B.id]);
  });

  it("discarding a failed message removes it; a message being sent cannot be discarded", () => {
    const { d, s } = failed();
    expect(agentReducer(s, { type: "PENDING_DISCARDED", clientMessageId: d.clientMessageId }).pending).toEqual([]);
    const sending = agentReducer(viewing(), { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW });
    expect(agentReducer(sending, { type: "PENDING_DISCARDED", clientMessageId: d.clientMessageId })).toBe(sending);
  });

  it("a failed message can move to a new chat with the same id, and its retry creates the conversation", () => {
    const { d, s } = failed("error-conversation-closed");
    const moved = agentReducer(s, { type: "PENDING_MOVED_TO_NEW_CHAT", clientMessageId: d.clientMessageId });
    expect(moved.activeId).toBeNull();
    const p = selectActivePending(moved)!;
    expect([p.clientMessageId, p.conversationId, p.status]).toEqual([d.clientMessageId, null, "failed"]);
    expect(selectVisibleMessages(moved).at(-1)).toMatchObject({ delivery: "failed", text: d.text });
    // The old conversation's "closed" refusal no longer applies: it can be retried in the new chat.
    expect([p.error, p.retryNotBefore]).toEqual([null, null]);
  });
});

describe("a new chat: the conversation is made on the first message", () => {
  const fresh = () => run([{ type: "NEW_CHAT_STARTED" }]);

  it("a new chat has no conversation, no messages, and is ready", () => {
    const s = fresh();
    expect([s.activeId, s.conversation, s.messages, s.messagesStatus, canStartSend(s)]).toEqual([null, null, [], "ready", true]);
  });

  it("the first message has no conversation until it is created; then the chat becomes that conversation", () => {
    const d = draft();
    const sent = agentReducer(fresh(), { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW });
    expect(selectActivePending(sent)!.conversationId).toBeNull();
    const created = agentReducer(sent, { type: "CONVERSATION_CREATED", clientMessageId: d.clientMessageId, requestId: 1, conversation: A });
    expect([created.activeId, created.conversation?.id, created.conversations.map((c) => c.id), selectActivePending(created)!.conversationId]).toEqual([A.id, A.id, [A.id], A.id]);
    expect(selectVisibleMessages(created).map((m) => m.delivery)).toEqual(["sending"]);
    const done = agentReducer(created, { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 1, turn: turn(A.id, 3) });
    expect([done.messages.length, done.pending.length]).toEqual([2, 0]);
  });

  it("a failure before the conversation existed leaves the message ready to retry, still with no conversation", () => {
    const d = draft();
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW },
        { type: "SEND_FAILED", clientMessageId: d.clientMessageId, requestId: 1, error: agentError("error-llm-unavailable") },
      ],
      fresh(),
    );
    expect([selectActivePending(s)!.conversationId, s.activeId, s.conversations]).toEqual([null, null, []]);
  });

  it("a failure after the conversation was made keeps that conversation: the retry sends into it, not into a second one", () => {
    const d = draft();
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW },
        { type: "CONVERSATION_CREATED", clientMessageId: d.clientMessageId, requestId: 1, conversation: A },
        { type: "SEND_FAILED", clientMessageId: d.clientMessageId, requestId: 1, error: agentError("error-llm-unavailable") },
        { type: "RETRY_STARTED", clientMessageId: d.clientMessageId, requestId: 2 },
      ],
      fresh(),
    );
    expect(selectActivePending(s)).toMatchObject({ conversationId: A.id, status: "sending", attempts: 2 });
  });

  it("the conversation is created only once for a message (a second CONVERSATION_CREATED is ignored)", () => {
    const d = draft();
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW },
        { type: "CONVERSATION_CREATED", clientMessageId: d.clientMessageId, requestId: 1, conversation: A },
      ],
      fresh(),
    );
    expect(agentReducer(s, { type: "CONVERSATION_CREATED", clientMessageId: d.clientMessageId, requestId: 1, conversation: B })).toBe(s);
  });

  it("if the driver moved elsewhere while the conversation was being made, it is added to the list but the screen stays where it is", () => {
    const d = draft();
    const away = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW },
        { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 5 },
        { type: "CONVERSATION_CREATED", clientMessageId: d.clientMessageId, requestId: 1, conversation: A },
      ],
      fresh(),
    );
    expect([away.activeId, away.conversations.map((c) => c.id)]).toEqual([B.id, [A.id]]);
    expect(selectVisibleMessages(away).some((m) => m.text === d.text)).toBe(false);
  });
});

describe("switching conversations while a message is in flight", () => {
  const inFlightInA = () => {
    const d = draft();
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 10, draft: d, createdAt: NOW },
        { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 30 },
        { type: "MESSAGES_LOADED", loadId: 30, conversationId: B.id, conversation: B, messages: messages(2, 1) },
      ],
      viewing(),
    );
    return { d, s };
  };

  it("the pending message is not shown in the other conversation, and does not block it", () => {
    const { s } = inFlightInA();
    expect(selectVisibleMessages(s).every((m) => m.delivery === "sent")).toBe(true);
    expect(selectActivePending(s)).toBeNull();
    expect(canStartSend(s)).toBe(true);
  });

  it("its answer arrives for A while B is on screen: B is unchanged, the list is updated, the pending message is done", () => {
    const { d, s } = inFlightInA();
    const t = turn(A.id, 9);
    const done = agentReducer(s, { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 10, turn: t });
    expect(done.messages).toEqual(s.messages);
    expect(done.conversation?.id).toBe(B.id);
    expect(done.pending).toEqual([]);
    expect(done.conversations.find((c) => c.id === A.id)?.state.resultsCount).toBe(3);
  });

  it("its failure arrives for A while B is on screen: B shows no error; A shows the failed message when the driver returns", () => {
    const { d, s } = inFlightInA();
    const failed = agentReducer(s, { type: "SEND_FAILED", clientMessageId: d.clientMessageId, requestId: 10, error: agentError("error-llm-unavailable") });
    expect([failed.error, selectVisibleMessages(failed).every((m) => m.delivery === "sent")]).toEqual([null, true]);
    const back = run(
      [
        { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 40 },
        { type: "MESSAGES_LOADED", loadId: 40, conversationId: A.id, conversation: A, messages: messages(2) },
      ],
      failed,
    );
    expect(selectVisibleMessages(back).at(-1)).toMatchObject({ delivery: "failed", clientMessageId: d.clientMessageId });
  });

  it("returning to A while the message is still being sent shows it as sending again", () => {
    const { d, s } = inFlightInA();
    const back = run(
      [
        { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 40 },
        { type: "MESSAGES_LOADED", loadId: 40, conversationId: A.id, conversation: A, messages: messages(2) },
      ],
      s,
    );
    expect(selectVisibleMessages(back).at(-1)).toMatchObject({ delivery: "sending", clientMessageId: d.clientMessageId });
    expect(canStartSend(back)).toBe(false);
  });

  it("messages are never added to the wrong conversation even if the ids were to arrive in any order", () => {
    const dA = draft("In A");
    const dB = draft("In B");
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: dA, createdAt: NOW },
        { type: "CONVERSATION_OPENED", conversationId: B.id, loadId: 30 },
        { type: "MESSAGES_LOADED", loadId: 30, conversationId: B.id, conversation: B, messages: [] },
        { type: "SEND_STARTED", requestId: 2, draft: dB, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: dA.clientMessageId, requestId: 1, turn: turn(A.id, 1) },
        { type: "SEND_SUCCEEDED", clientMessageId: dB.clientMessageId, requestId: 2, turn: turn(B.id, 2) },
      ],
      viewing(),
    );
    expect(s.activeId).toBe(B.id);
    expect(s.messages.map((m) => m.id)).toEqual([turn(B.id, 2).userMessage.id, turn(B.id, 2).assistantMessage.id]);
  });
});

describe("new chat, switching and deleting", () => {
  it("starting a new chat clears the screen's messages but keeps the list and any pending message", () => {
    const d = draft();
    const s = run([{ type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW }, { type: "NEW_CHAT_STARTED" }], viewing());
    expect([s.activeId, s.conversation, s.messages, s.conversations.length, s.pending.length]).toEqual([null, null, [], 2, 1]);
    expect(selectVisibleMessages(s)).toEqual([]);
  });
  it("every change of view gets a new view id", () => {
    const a = viewing();
    const b = agentReducer(a, { type: "NEW_CHAT_STARTED" });
    const c = agentReducer(b, { type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 50 });
    expect(new Set([a.viewId, b.viewId, c.viewId]).size).toBe(3);
  });
  it("deleting the conversation on screen goes to a new chat; deleting another leaves the screen alone", () => {
    const onScreen = agentReducer(viewing(), { type: "DELETE_SUCCEEDED", conversationId: A.id });
    expect([onScreen.activeId, onScreen.messages, onScreen.conversations.map((c) => c.id)]).toEqual([null, [], [B.id]]);
    const other = agentReducer(viewing(), { type: "DELETE_SUCCEEDED", conversationId: B.id });
    expect([other.activeId, other.messages.length, other.conversations.map((c) => c.id)]).toEqual([A.id, 2, [A.id]]);
  });
  it("deleting a conversation also drops its pending messages, and a late answer for it is not shown or listed again", () => {
    const d = draft();
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW },
        { type: "DELETE_SUCCEEDED", conversationId: A.id },
      ],
      viewing(),
    );
    expect(s.pending).toEqual([]);
    const late = agentReducer(s, { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 1, turn: turn(A.id, 4) });
    expect(late).toBe(s);
    expect(late.conversations.map((c) => c.id)).toEqual([B.id]);
  });
});

describe("errors", () => {
  it("are set and dismissed; dismissing nothing changes nothing", () => {
    const s = agentReducer(createInitialState(), { type: "ERROR_SET", error: agentError("error-rate-limited") });
    expect(s.error?.kind).toBe("rate_limited");
    expect(agentReducer(s, { type: "ERROR_DISMISSED" }).error).toBeNull();
    const none = createInitialState();
    expect(agentReducer(none, { type: "ERROR_DISMISSED" })).toBe(none);
  });
  it("changing view clears the error of the old one", () => {
    expect(agentReducer(agentReducer(viewing(), { type: "ERROR_SET", error: agentError("error-internal") }), { type: "NEW_CHAT_STARTED" }).error).toBeNull();
  });
});

describe("what a new message needs: sending is blocked while history loads or fails to load, and in a closed conversation", () => {
  it("blocked while the conversation's messages load, and after they failed to load", () => {
    const loading = run([{ type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 }]);
    expect(canStartSend(loading)).toBe(false);
    const failed = agentReducer(loading, { type: "MESSAGES_FAILED", loadId: 1, conversationId: A.id, error: agentError("error-internal") });
    expect(canStartSend(failed)).toBe(false);
  });
  it("a SEND_STARTED while blocked changes nothing", () => {
    const loading = run([{ type: "CONVERSATION_OPENED", conversationId: A.id, loadId: 1 }]);
    expect(agentReducer(loading, { type: "SEND_STARTED", requestId: 1, draft: draft(), createdAt: NOW })).toBe(loading);
  });
  it("blocked in a conversation the server reports as closed", () => {
    const closed = conv(5, { status: "closed" });
    const s = run([
      { type: "CONVERSATION_OPENED", conversationId: closed.id, loadId: 1 },
      { type: "MESSAGES_LOADED", loadId: 1, conversationId: closed.id, conversation: closed, messages: [] },
    ]);
    expect(canStartSend(s)).toBe(false);
  });
});

describe("the current station results", () => {
  it("is the latest stations card, with the server's own expiry; none when no list was shown", () => {
    expect(selectCurrentResults(viewing(A, 0))).toBeNull();
    const t = turn(A.id, 3);
    const d = draft();
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d.clientMessageId, requestId: 1, turn: t },
      ],
      viewing(A, 0),
    );
    const r = selectCurrentResults(s)!;
    expect([r.messageId, r.card.stations.length, r.expiresAt]).toEqual([t.assistantMessage.id, 3, t.conversation.state.resultsExpiresAt]);
  });

  it("follows the newest list: a later stations card replaces an earlier one", () => {
    const first = turn(A.id, 3, "turn-stations");
    const second = turn(A.id, 4, "turn-stations-cheapest");
    const d1 = draft("one one one");
    const d2 = draft("two two two");
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d1, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d1.clientMessageId, requestId: 1, turn: first },
        { type: "SEND_STARTED", requestId: 2, draft: d2, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d2.clientMessageId, requestId: 2, turn: second },
      ],
      viewing(A, 0),
    );
    const results = selectCurrentResults(s)!;
    expect(results.messageId).toBe(second.assistantMessage.id);
    expect(results.card.sortBy).toBe("cheapest");
    expect(results.expiresAt).toBe(second.conversation.state.resultsExpiresAt);
  });

  it("an answer without a stations card (a greeting, a clarification) does not replace the list", () => {
    const list = turn(A.id, 3, "turn-stations");
    const hello = turn(A.id, 4, "turn-conversational");
    const d1 = draft("one one one");
    const d2 = draft("two two two");
    const s = run(
      [
        { type: "SEND_STARTED", requestId: 1, draft: d1, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d1.clientMessageId, requestId: 1, turn: list },
        { type: "SEND_STARTED", requestId: 2, draft: d2, createdAt: NOW },
        { type: "SEND_SUCCEEDED", clientMessageId: d2.clientMessageId, requestId: 2, turn: hello },
      ],
      viewing(A, 0),
    );
    expect(selectCurrentResults(s)!.messageId).toBe(list.assistantMessage.id);
  });

  it("isExpired uses only the server's time, and treats null as not expired", () => {
    expect(isExpired(null, Date.now())).toBe(false);
    expect(isExpired("2026-12-10T06:30:00.000Z", Date.parse("2026-12-10T06:29:59.000Z"))).toBe(false);
    expect(isExpired("2026-12-10T06:30:00.000Z", Date.parse("2026-12-10T06:30:00.000Z"))).toBe(true);
  });
});
