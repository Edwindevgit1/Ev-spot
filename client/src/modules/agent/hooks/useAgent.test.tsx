/*
 * useAgent with the network functions replaced by mocks (the draft and id logic, the error classes and the error
 * classifier stay real) and real captured responses as the data. Context is read through a ref-like object that tests change
 * between renders, to prove it is read at send time.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentContextInput, MessageDraft } from "../types";
import { apiError, conv, deferred, messages, networkError, timeoutError, turn } from "../test/data";

vi.mock("../services/agent.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/agent.service")>()),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
}));

import * as service from "../services/agent.service";
import { useAgent } from "./useAgent";
import { openChat, rememberOpenChat } from "../lib/openChat";

const api = vi.mocked(service);
const A = conv(1);
const B = conv(2);
const closedConv = conv(3, { status: "closed" });

let context: AgentContextInput;
let clock: number;
const mount = () => renderHook(() => useAgent({ context, now: () => clock }));
type Hook = ReturnType<typeof mount>;

const sentDrafts = (): MessageDraft[] => api.sendMessage.mock.calls.map((c) => c[1]);
/** The context each attempt put on the wire: the draft's own, frozen payload. */
const sentContexts = () => api.sendMessage.mock.calls.map((c) => c[1].context);

/** Opens the panel and waits for the list (and any resumed conversation) to settle. */
async function openPanel(h: Hook) {
  await act(async () => {
    await h.result.current.open();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  context = { selectedCarId: "64b0000000000000000000c1", location: { lat: 9.97, lng: 76.28 }, selectedStationId: null };
  clock = Date.UTC(2026, 11, 10, 6, 0, 0);
  api.listConversations.mockResolvedValue([A, B]);
  api.getConversation.mockImplementation(async (id) => ({ conversation: id === B.id ? B : A, messages: messages(2), actions: [] }));
  api.createConversation.mockResolvedValue(A);
  api.deleteConversation.mockResolvedValue(undefined);
});

describe("opening the panel", () => {
  it("loads the list and resumes the conversation this tab had open, with its messages", async () => {
    const h = mount();
    expect(h.result.current.isOpen).toBe(false);
    expect(api.listConversations).not.toHaveBeenCalled(); // nothing is loaded until the panel opens
    await openPanel(h);
    expect(h.result.current.isOpen).toBe(true);
    expect(h.result.current.conversations.map((c) => c.id)).toEqual([A.id, B.id]);
    expect(h.result.current.activeId).toBe(A.id);
    expect(api.getConversation).toHaveBeenCalledWith(A.id);
    expect(h.result.current.messages).toHaveLength(2);
    expect(h.result.current.messagesStatus).toBe("ready");
  });

  it("resumes the one that was open, not just the latest", async () => {
    rememberOpenChat(B.id);
    const h = mount();
    await openPanel(h);
    expect(h.result.current.activeId).toBe(B.id);
  });

  it("after a sign-in (nothing was open) it starts with a new chat, keeping the earlier ones in the history", async () => {
    rememberOpenChat(null);
    const h = mount();
    await openPanel(h);
    expect([h.result.current.activeId, h.result.current.messages, h.result.current.conversations.length]).toEqual([null, [], 2]);
    expect(api.getConversation).not.toHaveBeenCalled();
  });

  it("remembers the chat that is open, and forgets it when a new one is started", async () => {
    const h = mount();
    await openPanel(h);
    await act(() => h.result.current.openConversation(B.id));
    expect(openChat()).toBe(B.id);
    act(() => h.result.current.startNewConversation());
    expect(openChat()).toBeNull();
  });

  it("with no conversations (or only closed ones) it stays on an empty new chat and creates nothing", async () => {
    api.listConversations.mockResolvedValue([closedConv]);
    const h = mount();
    await openPanel(h);
    expect([h.result.current.activeId, h.result.current.messages]).toEqual([null, []]);
    expect(api.createConversation).not.toHaveBeenCalled();
    expect(h.result.current.canSend).toBe(true);
  });

  it("a failed list is kept as an error and can be loaded again", async () => {
    api.listConversations.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    const h = mount();
    await openPanel(h);
    expect([h.result.current.listStatus, h.result.current.listError?.kind, h.result.current.isOpen]).toEqual(["error", "unavailable", true]);
    await act(() => h.result.current.reload());
    expect(h.result.current.listStatus).toBe("ready");
  });

  it("reloading a list that failed the first time then does the first-time resume it missed", async () => {
    api.listConversations.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    const h = mount();
    await openPanel(h);
    expect(h.result.current.activeId).toBeNull();
    await act(() => h.result.current.reload());
    expect([h.result.current.listStatus, h.result.current.activeId, h.result.current.messages.length]).toEqual(["ready", A.id, 2]);
    expect(api.getConversation).toHaveBeenCalledWith(A.id);
  });

  it("but not if the driver has started a new chat in the meantime", async () => {
    api.listConversations.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    const h = mount();
    await openPanel(h);
    act(() => h.result.current.startNewConversation());
    await act(() => h.result.current.reload());
    expect([h.result.current.listStatus, h.result.current.activeId]).toEqual(["ready", null]);
    expect(api.getConversation).not.toHaveBeenCalled();
  });

  it("opening twice at once asks for the list once", async () => {
    const list = deferred<(typeof A)[]>();
    api.listConversations.mockReturnValue(list.promise);
    const h = mount();
    await act(async () => {
      void h.result.current.open();
      void h.result.current.open();
    });
    expect(api.listConversations).toHaveBeenCalledTimes(1);
    await act(async () => list.resolve([A]));
  });
});

describe("close and reopen without losing anything", () => {
  it("keeps the conversation, its messages and a message being sent while the panel is closed", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));
    expect(h.result.current.messages.at(-1)).toMatchObject({ delivery: "sending" });

    act(() => h.result.current.close());
    expect(h.result.current.isOpen).toBe(false);
    expect(h.result.current.messages.at(-1)).toMatchObject({ delivery: "sending" }); // still there

    const t = turn(A.id, 5);
    await act(async () => answer.resolve(t)); // the answer arrives while hidden
    expect(h.result.current.messages.slice(-2).map((m) => m.id)).toEqual([t.userMessage.id, t.assistantMessage.id]);

    const listCalls = api.listConversations.mock.calls.length;
    await openPanel(h);
    expect(h.result.current.activeId).toBe(A.id);
    expect(h.result.current.messages.slice(-2).map((m) => m.id)).toEqual([t.userMessage.id, t.assistantMessage.id]);
    expect(api.listConversations.mock.calls.length).toBe(listCalls + 1); // the list is refreshed, nothing else is reloaded
    expect(api.getConversation).toHaveBeenCalledTimes(1);
  });

  it("reopening does not jump back to the latest conversation after the driver chose another or a new chat", async () => {
    const h = mount();
    await openPanel(h);
    act(() => h.result.current.startNewConversation());
    act(() => h.result.current.close());
    await openPanel(h);
    expect(h.result.current.activeId).toBeNull();
    await act(() => h.result.current.openConversation(B.id));
    act(() => h.result.current.close());
    await openPanel(h);
    expect(h.result.current.activeId).toBe(B.id);
  });

  it("rapid open, close, open settles open with one conversation on screen", async () => {
    const h = mount();
    await act(async () => {
      void h.result.current.open();
      h.result.current.close();
      void h.result.current.open();
    });
    await waitFor(() => expect(h.result.current.activeId).toBe(A.id));
    expect(h.result.current.isOpen).toBe(true);
    expect(api.getConversation).toHaveBeenCalledTimes(1);
  });

  it("toggle opens and closes", async () => {
    const h = mount();
    await act(async () => h.result.current.toggle());
    await waitFor(() => expect(h.result.current.isOpen).toBe(true));
    act(() => h.result.current.toggle());
    expect(h.result.current.isOpen).toBe(false);
  });
});

describe("sending a message", () => {
  it("in the resumed conversation: the draft goes with the conversation id and the context, and the answer is added once", async () => {
    const h = mount();
    await openPanel(h);
    const t = turn(A.id, 5);
    api.sendMessage.mockResolvedValue(t);
    await act(() => h.result.current.sendMessage("  Find charging stations for my car.  "));

    expect(api.createConversation).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0]![0]).toBe(A.id);
    expect(sentDrafts()[0]).toMatchObject({ text: "Find charging stations for my car.", inputMode: "text" });
    expect(sentDrafts()[0]!.clientMessageId).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(sentContexts()[0]).toEqual(context);
    expect(h.result.current.messages.slice(-2).map((m) => [m.role, m.delivery])).toEqual([
      ["user", "sent"],
      ["assistant", "sent"],
    ]);
    expect(h.result.current.messages).toHaveLength(4);
    expect(h.result.current.currentResults?.card.stations).toHaveLength(3);
    expect(h.result.current.currentResults?.expiresAt).toBe(t.conversation.state.resultsExpiresAt);
    expect(h.result.current.sending).toBe(false);
  });

  it("the driver's message shows at once as sending, and the composer is blocked until the answer", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));
    expect(h.result.current.messages.at(-1)).toMatchObject({ role: "user", delivery: "sending" });
    expect([h.result.current.sending, h.result.current.canSend]).toEqual([true, false]);
    await act(async () => answer.resolve(turn(A.id, 5)));
    expect([h.result.current.sending, h.result.current.canSend]).toEqual([false, true]);
  });

  it("an empty or too long message is refused before anything is sent, with an error to show", async () => {
    const h = mount();
    await openPanel(h);
    await act(() => h.result.current.sendMessage("   "));
    expect(h.result.current.error?.kind).toBe("invalid_input");
    await act(() => h.result.current.sendMessage("x".repeat(1001)));
    expect(h.result.current.error?.message).toMatch(/under 1000/);
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(h.result.current.messages).toHaveLength(2);
    act(() => h.result.current.dismissError());
    expect(h.result.current.error).toBeNull();
  });
});

describe("a new chat: the conversation is made on the first message only", () => {
  it("nothing is created on open or on 'new chat'; the first send creates it once, then sends into it", async () => {
    api.listConversations.mockResolvedValue([]);
    const h = mount();
    await openPanel(h);
    act(() => h.result.current.startNewConversation());
    expect(api.createConversation).not.toHaveBeenCalled();

    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0]![0]).toBe(A.id);
    expect([h.result.current.activeId, h.result.current.conversations.map((c) => c.id), h.result.current.messages.length]).toEqual([A.id, [A.id], 2]);

    // The next message goes into the same conversation: no second one is created.
    api.sendMessage.mockResolvedValue(turn(A.id, 6));
    await act(() => h.result.current.sendMessage("Compare all three of them."));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[1]![0]).toBe(A.id);
  });

  it("'new chat' from an existing conversation starts empty; the first message makes a different conversation", async () => {
    const h = mount();
    await openPanel(h);
    act(() => h.result.current.startNewConversation());
    expect([h.result.current.activeId, h.result.current.messages]).toEqual([null, []]);
    api.createConversation.mockResolvedValue(B);
    api.sendMessage.mockResolvedValue(turn(B.id, 5));
    await act(() => h.result.current.sendMessage("Hello there!"));
    expect(h.result.current.activeId).toBe(B.id);
    expect(h.result.current.messages).toHaveLength(2);
  });

  it("if creating the conversation fails, the message waits for retry; the retry creates it, with the same id", async () => {
    api.listConversations.mockResolvedValue([]);
    const h = mount();
    await openPanel(h);
    api.createConversation.mockRejectedValueOnce(networkError());
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    expect(api.sendMessage).not.toHaveBeenCalled();
    const failed = h.result.current.messages.at(-1)!;
    expect([failed.delivery, failed.error?.kind]).toEqual(["failed", "network"]);

    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(failed.clientMessageId!));
    expect(api.createConversation).toHaveBeenCalledTimes(2);
    expect(sentDrafts()[0]!.clientMessageId).toBe(failed.clientMessageId);
    expect(h.result.current.activeId).toBe(A.id);
  });

  it("if sending fails after the conversation was created, the retry sends into that conversation and creates no second one", async () => {
    api.listConversations.mockResolvedValue([]);
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    const failed = h.result.current.messages.at(-1)!;
    expect(failed.delivery).toBe("failed");

    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(failed.clientMessageId!));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls.map((c) => c[0])).toEqual([A.id, A.id]);
    expect(h.result.current.messages.map((m) => m.delivery)).toEqual(["sent", "sent"]);
  });
});

describe("IDEMPOTENCY: one id per message, reused by every retry", () => {
  it("a retry after a network failure, a timeout and an outage sends the very same clientMessageId and text", async () => {
    const h = mount();
    await openPanel(h);
    for (const failure of [networkError(), timeoutError(), apiError("error-llm-unavailable")]) api.sendMessage.mockRejectedValueOnce(failure);
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const id = h.result.current.messages.at(-1)!.clientMessageId!;
    await act(() => h.result.current.retryMessage(id));
    await act(() => h.result.current.retryMessage(id));
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(id));

    expect(api.sendMessage).toHaveBeenCalledTimes(4);
    const drafts = sentDrafts();
    expect(new Set(drafts.map((d) => d.clientMessageId)).size).toBe(1);
    expect(new Set(drafts.map((d) => d.text)).size).toBe(1);
    expect(drafts.every((d) => d === drafts[0])).toBe(true); // literally the same draft object
    expect(h.result.current.messages.map((m) => m.delivery)).toEqual(["sent", "sent", "sent", "sent"]);
  });

  it("a different message gets a different id", async () => {
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockResolvedValueOnce(turn(A.id, 5)).mockResolvedValueOnce(turn(A.id, 6));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    await act(() => h.result.current.sendMessage("Compare all three of them."));
    const [a, b] = sentDrafts();
    expect(a!.clientMessageId).not.toBe(b!.clientMessageId);
  });

  it("a replayed answer (the server had already answered) is shown once", async () => {
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(timeoutError());
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const id = h.result.current.messages.at(-1)!.clientMessageId!;
    api.sendMessage.mockResolvedValue(turn(A.id, 5, "turn-stations-replayed", { replayed: true }));
    await act(() => h.result.current.retryMessage(id));
    expect(h.result.current.messages).toHaveLength(4);
    expect(h.result.current.messages.filter((m) => m.role === "assistant" && m.cards.some((c) => c.type === "stations"))).toHaveLength(1);
  });

  it("a retry cannot be started for a message that is not failed, or that is unknown", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));
    const id = h.result.current.messages.at(-1)!.clientMessageId!;
    await act(() => h.result.current.retryMessage(id)); // still sending
    await act(() => h.result.current.retryMessage("not-a-message-id"));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve(turn(A.id, 5)));
  });
});

describe("DUPLICATE SUBMISSION", () => {
  it("two sends in the same tick send one message", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    await act(async () => {
      void h.result.current.sendMessage("Find charging stations for my car.");
      void h.result.current.sendMessage("Find charging stations for my car.");
      void h.result.current.sendMessage("Something else entirely");
    });
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.result.current.messages.filter((m) => m.role === "user" && m.delivery === "sending")).toHaveLength(1);
    await act(async () => answer.resolve(turn(A.id, 5)));
  });

  it("a new chat's first message sent twice at once makes one conversation and one message", async () => {
    api.listConversations.mockResolvedValue([]);
    const h = mount();
    await openPanel(h);
    const created = deferred<typeof A>();
    api.createConversation.mockReturnValue(created.promise);
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(async () => {
      void h.result.current.sendMessage("Find charging stations for my car.");
      void h.result.current.sendMessage("Find charging stations for my car.");
    });
    await act(async () => created.resolve(A));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("while a message is being sent or waits for retry, a new message is refused (it must not jump ahead)", async () => {
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    await act(() => h.result.current.sendMessage("First message here"));
    expect(h.result.current.canSend).toBe(false);
    await act(() => h.result.current.sendMessage("Second message here"));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(h.result.current.messages.filter((m) => m.role === "user" && m.delivery !== "sent")).toHaveLength(1);
    // After discarding the failed one, sending works again.
    act(() => h.result.current.discardMessage(h.result.current.messages.at(-1)!.clientMessageId!));
    expect(h.result.current.canSend).toBe(true);
  });

  it("a retry clicked twice at once sends once", async () => {
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const id = h.result.current.messages.at(-1)!.clientMessageId!;
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    await act(async () => {
      void h.result.current.retryMessage(id);
      void h.result.current.retryMessage(id);
    });
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    await act(async () => answer.resolve(turn(A.id, 5)));
  });

  it("nothing is sent while the conversation's history is still loading or failed to load", async () => {
    const history = deferred<{ conversation: typeof A; messages: ReturnType<typeof messages>; actions: [] }>();
    api.getConversation.mockReturnValue(history.promise);
    const h = mount();
    await act(async () => {
      void h.result.current.open();
    });
    await waitFor(() => expect(h.result.current.messagesStatus).toBe("loading"));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    expect(api.sendMessage).not.toHaveBeenCalled();
    await act(async () => history.resolve({ conversation: A, messages: messages(2), actions: [] }));
  });
});

describe("CONTEXT: captured when a message is written, frozen into it, never stored", () => {
  it("a new message uses the context as it is when it is written, not as it was when the hook mounted", async () => {
    const h = mount();
    await openPanel(h);
    context = { selectedCarId: "64b0000000000000000000c2", location: { lat: 10.5, lng: 76.9, accuracyM: 8 }, selectedStationId: "64b0000000000000000000d2" };
    h.rerender();
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.sendMessage("Check the chargers at the selected station."));
    expect(sentContexts()[0]).toEqual(context);
  });

  it("a station deselected on the map is sent as an explicit null", async () => {
    context = { ...context, selectedStationId: "64b0000000000000000000d2" };
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockResolvedValueOnce(turn(A.id, 5)).mockResolvedValueOnce(turn(A.id, 6));
    await act(() => h.result.current.sendMessage("Check the chargers at the selected station."));
    context = { ...context, selectedStationId: null };
    h.rerender();
    await act(() => h.result.current.sendMessage("Hello there!"));
    expect(sentContexts().map((c) => c.selectedStationId)).toEqual(["64b0000000000000000000d2", null]);
  });

  const CAR_A = "64b0000000000000000000c1";
  const CAR_B = "64b0000000000000000000c2";
  const LOC_A = { lat: 9.97, lng: 76.28, accuracyM: 12 };
  const LOC_B = { lat: 11.01, lng: 77.02, accuracyM: 30 };
  const payload = (i: number) => {
    const d = sentDrafts()[i]!;
    return { text: d.text, inputMode: d.inputMode, clientMessageId: d.clientMessageId, context: d.context };
  };

  it("REGRESSION: a retry after a network failure sends Car A and Location A even though the map now shows Car B and Location B", async () => {
    context = { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null };
    const h = mount();
    await openPanel(h);

    // 1-2. Send with Car A and Location A; the network fails after the request was sent.
    api.sendMessage.mockRejectedValueOnce(networkError());
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const failed = h.result.current.messages.at(-1)!;
    expect([failed.delivery, failed.error?.kind]).toEqual(["failed", "network"]);

    // 3. The map moves on to Car B and Location B.
    context = { selectedCarId: CAR_B, location: LOC_B, selectedStationId: null };
    h.rerender();

    // 4. Retry the original message.
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(failed.clientMessageId!));

    // 5. The retry is the first request again: Car A and Location A, same text, input mode and clientMessageId.
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(payload(1)).toEqual(payload(0));
    expect(payload(1)).toEqual({
      text: "Find charging stations for my car.",
      inputMode: "text",
      clientMessageId: failed.clientMessageId,
      context: { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null },
    });
    expect(JSON.stringify(sentDrafts()[1])).toBe(JSON.stringify(sentDrafts()[0])); // the same body, exactly
    expect(sentDrafts()[1]).toBe(sentDrafts()[0]); // literally the same frozen draft
  });

  it("REGRESSION: a message written after the change uses Car B and Location B", async () => {
    context = { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null };
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(networkError());
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const failed = h.result.current.messages.at(-1)!;

    context = { selectedCarId: CAR_B, location: LOC_B, selectedStationId: null };
    h.rerender();
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(failed.clientMessageId!)); // still Car A
    await act(() => h.result.current.sendMessage("Compare all three of them.")); // a new message

    expect(sentContexts()).toEqual([
      { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null },
      { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null },
      { selectedCarId: CAR_B, location: LOC_B, selectedStationId: null },
    ]);
    expect(sentDrafts()[2]!.clientMessageId).not.toBe(sentDrafts()[0]!.clientMessageId);
  });

  it("an explicit selectedStationId: null is preserved in the retry, and so is a selected station that has since been cleared", async () => {
    context = { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null };
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(timeoutError());
    await act(() => h.result.current.sendMessage("Hello there!"));
    const first = h.result.current.messages.at(-1)!;
    // The driver now selects a station on the map: the failed message must still say "nothing selected".
    context = { ...context, selectedStationId: "64b0000000000000000000d2" };
    h.rerender();
    api.sendMessage.mockRejectedValueOnce(timeoutError());
    await act(() => h.result.current.retryMessage(first.clientMessageId!));
    expect(sentContexts().map((c) => c.selectedStationId)).toEqual([null, null]);
    expect(Object.hasOwn(sentContexts()[1]!, "selectedStationId")).toBe(true);

    // And the other way round: a message written with a station selected keeps it after the map is cleared.
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(first.clientMessageId!));
    expect(h.result.current.messages.every((m) => m.delivery === "sent")).toBe(true);

    context = { ...context, selectedStationId: "64b0000000000000000000d2" };
    h.rerender();
    api.sendMessage.mockRejectedValueOnce(networkError());
    await act(() => h.result.current.sendMessage("Check the chargers at the selected station."));
    const second = h.result.current.messages.at(-1)!;
    context = { ...context, selectedStationId: null };
    h.rerender();
    api.sendMessage.mockResolvedValue(turn(A.id, 6));
    await act(() => h.result.current.retryMessage(second.clientMessageId!));
    expect(
      sentContexts()
        .slice(-2)
        .map((c) => c.selectedStationId),
    ).toEqual(["64b0000000000000000000d2", "64b0000000000000000000d2"]);
  });

  it("every retry of a message, however many, carries the identical payload", async () => {
    context = { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null };
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValue(networkError());
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const id = h.result.current.messages.at(-1)!.clientMessageId!;
    for (let i = 0; i < 3; i++) {
      context = { selectedCarId: `64b00000000000000000010${i}`, location: { lat: i, lng: i }, selectedStationId: "64b0000000000000000000d3" };
      h.rerender();
      await act(() => h.result.current.retryMessage(id));
    }
    expect(api.sendMessage).toHaveBeenCalledTimes(4);
    for (let i = 1; i < 4; i++) expect(payload(i)).toEqual(payload(0));
  });

  it("a failed message moved to a new chat keeps its id and its frozen context", async () => {
    context = { selectedCarId: CAR_A, location: LOC_A, selectedStationId: null };
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(apiError("error-conversation-closed"));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const m = h.result.current.messages.at(-1)!;
    context = { selectedCarId: CAR_B, location: LOC_B, selectedStationId: null };
    h.rerender();
    act(() => h.result.current.moveMessageToNewConversation(m.clientMessageId!));
    api.createConversation.mockResolvedValue(B);
    api.sendMessage.mockResolvedValue(turn(B.id, 7));
    await act(() => h.result.current.retryMessage(m.clientMessageId!));
    expect(api.sendMessage.mock.calls[1]![0]).toBe(B.id);
    expect(payload(1)).toEqual(payload(0));
  });

  it("nothing of it is written to browser storage: only which chat is open", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    expect(set.mock.calls).toEqual([["evspot.agent.openChat", A.id]]);
    set.mockRestore();
  });
});

describe("ERRORS", () => {
  const failOnce = async (h: Hook, failure: unknown) => {
    api.sendMessage.mockRejectedValueOnce(failure);
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    return h.result.current.messages.at(-1)!;
  };

  it("503 LLM_UNAVAILABLE: the message is kept for retry, and says the toast was already shown", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-llm-unavailable"));
    expect([m.delivery, m.error?.kind, m.error?.retryable, m.error?.toastShown]).toEqual(["failed", "unavailable", true, true]);
  });

  it("network error and timeout: kept for retry; the network one already toasted, the timeout not", async () => {
    const h = mount();
    await openPanel(h);
    const net = await failOnce(h, networkError());
    expect([net.error?.kind, net.error?.toastShown]).toEqual(["network", true]);
    api.sendMessage.mockRejectedValueOnce(timeoutError());
    await act(() => h.result.current.retryMessage(net.clientMessageId!));
    const timed = h.result.current.messages.at(-1)!;
    expect([timed.delivery, timed.error?.kind, timed.error?.toastShown]).toEqual(["failed", "timeout", false]);
  });

  it("409 CONVERSATION_BUSY: the message is kept, nothing else can be sent, and a later retry recovers", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-conversation-busy"));
    expect([m.error?.kind, m.error?.retryable, h.result.current.canSend]).toEqual(["busy", true, false]);
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(m.clientMessageId!));
    expect([h.result.current.canSend, h.result.current.messages.map((x) => x.delivery)]).toEqual([true, ["sent", "sent", "sent", "sent"]]);
  });

  it("409 CONVERSATION_CLOSED: the conversation is marked closed; the message can move to a new chat and be sent there with the same id", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-conversation-closed"));
    expect([m.error?.kind, m.error?.retryable, h.result.current.conversation?.status, h.result.current.canSend]).toEqual(["closed", false, "closed", false]);
    await act(() => h.result.current.retryMessage(m.clientMessageId!)); // not retryable here
    expect(api.sendMessage).toHaveBeenCalledTimes(1);

    act(() => h.result.current.moveMessageToNewConversation(m.clientMessageId!));
    expect(h.result.current.activeId).toBeNull();
    api.createConversation.mockResolvedValue(B);
    api.sendMessage.mockResolvedValue(turn(B.id, 7));
    await act(() => h.result.current.retryMessage(m.clientMessageId!));
    expect(api.sendMessage.mock.calls[1]![0]).toBe(B.id);
    expect(sentDrafts()[1]!.clientMessageId).toBe(m.clientMessageId);
    expect(h.result.current.activeId).toBe(B.id);
  });

  it("opening a conversation the server has closed shows it, and blocks sending into it", async () => {
    api.listConversations.mockResolvedValue([A, closedConv]);
    api.getConversation.mockResolvedValue({ conversation: closedConv, messages: messages(2), actions: [] });
    const h = mount();
    await openPanel(h);
    await act(() => h.result.current.openConversation(closedConv.id));
    expect([h.result.current.conversation?.status, h.result.current.canSend]).toEqual(["closed", false]);
  });

  it("429: kept for retry; the server's wait is honoured, a retry before it is not sent", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-rate-limited", { "retry-after": "30" }));
    expect([m.error?.kind, m.error?.retryAfterSec, m.retryNotBefore]).toEqual(["rate_limited", 30, clock + 30_000]);
    await act(() => h.result.current.retryMessage(m.clientMessageId!)); // too early
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    clock += 31_000;
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(m.clientMessageId!));
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(sentDrafts()[1]!.clientMessageId).toBe(m.clientMessageId);
  });

  it("429 without a wait given: can be retried at once", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-rate-limited"));
    expect([m.error?.retryAfterSec, m.retryNotBefore]).toEqual([undefined, null]);
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(m.clientMessageId!));
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
  });

  it("401 after the shared client's refresh failed: kept for retry (the interceptor handles the sign-in)", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-unauthenticated"));
    expect([m.delivery, m.error?.kind, m.error?.retryable]).toEqual(["failed", "auth", true]);
  });

  it("403 blocked account: shown, not retryable (the shared client signs the tab out)", async () => {
    const e = apiError("error-unauthenticated");
    e.response!.status = 403;
    (e.response!.data as { code: string }).code = "ACCOUNT_BLOCKED";
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, e);
    expect([m.error?.kind, m.error?.retryable]).toEqual(["blocked", false]);
    await act(() => h.result.current.retryMessage(m.clientMessageId!));
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("404 when sending: the conversation is gone; it leaves the list and the message can move to a new chat", async () => {
    const h = mount();
    await openPanel(h);
    const m = await failOnce(h, apiError("error-not-found"));
    expect([m.error?.kind, m.error?.retryable, h.result.current.conversations.map((c) => c.id)]).toEqual(["not_found", false, [B.id]]);
  });

  it("an answer that does not match its schema is a retryable failure, never shown as data", async () => {
    const h = mount();
    await openPanel(h);
    const { AgentContractError } = await import("../services/agent.service");
    const m = await failOnce(h, new AgentContractError("POST x", ["a: b"]));
    expect([m.delivery, m.error?.kind, m.error?.retryable]).toEqual(["failed", "contract", true]);
  });

  it("a failed list or conversation load: 404 on open returns to a new chat with the reason", async () => {
    api.getConversation.mockRejectedValue(apiError("error-not-found"));
    const h = mount();
    await openPanel(h);
    expect([h.result.current.activeId, h.result.current.error?.kind, h.result.current.conversations.map((c) => c.id)]).toEqual([null, "not_found", [B.id]]);
  });

  it("a failed conversation load can be reloaded", async () => {
    api.getConversation.mockRejectedValueOnce(apiError("error-internal"));
    const h = mount();
    await openPanel(h);
    expect([h.result.current.messagesStatus, h.result.current.error?.kind]).toEqual(["error", "server"]);
    await act(() => h.result.current.reload());
    expect([h.result.current.messagesStatus, h.result.current.messages.length, h.result.current.error]).toEqual(["ready", 2, null]);
  });
});

describe("history, switching and deleting", () => {
  it("switching to another conversation loads its messages; switching to the one on screen does nothing", async () => {
    const h = mount();
    await openPanel(h);
    const bMessages = messages(3, 20);
    api.getConversation.mockResolvedValueOnce({ conversation: B, messages: bMessages, actions: [] });
    await act(() => h.result.current.openConversation(B.id));
    expect([h.result.current.activeId, h.result.current.messages.map((m) => m.id)]).toEqual([B.id, bMessages.map((m) => m.id)]);
    const calls = api.getConversation.mock.calls.length;
    await act(() => h.result.current.openConversation(B.id));
    expect(api.getConversation.mock.calls.length).toBe(calls);
  });

  it("loads older messages with the actual `before` cursor (the oldest shown), and only while pages come back full", async () => {
    const page = messages(50, 100);
    api.getConversation.mockResolvedValueOnce({ conversation: A, messages: page, actions: [] });
    const h = mount();
    await openPanel(h);
    expect(h.result.current.hasMoreHistory).toBe(true);
    const older = messages(20, 10);
    api.getConversation.mockResolvedValueOnce({ conversation: A, messages: older, actions: [] });
    await act(() => h.result.current.loadOlderMessages());
    expect(api.getConversation).toHaveBeenLastCalledWith(A.id, { before: page[0]!.id });
    expect(h.result.current.messages).toHaveLength(70);
    expect(h.result.current.messages[0]!.id).toBe(older[0]!.id);
    expect(h.result.current.hasMoreHistory).toBe(false);
    const calls = api.getConversation.mock.calls.length;
    await act(() => h.result.current.loadOlderMessages());
    expect(api.getConversation.mock.calls.length).toBe(calls);
  });

  it("does not offer older messages for a short first page", async () => {
    const h = mount();
    await openPanel(h);
    expect(h.result.current.hasMoreHistory).toBe(false);
    await act(() => h.result.current.loadOlderMessages());
    expect(api.getConversation).toHaveBeenCalledTimes(1);
  });

  it("deleting the conversation on screen deletes it on the server and goes to a new chat", async () => {
    const h = mount();
    await openPanel(h);
    await act(() => h.result.current.deleteConversation(A.id));
    expect(api.deleteConversation).toHaveBeenCalledWith(A.id);
    expect([h.result.current.activeId, h.result.current.messages, h.result.current.conversations.map((c) => c.id)]).toEqual([null, [], [B.id]]);
  });

  it("deleting another conversation leaves the screen alone", async () => {
    const h = mount();
    await openPanel(h);
    await act(() => h.result.current.deleteConversation(B.id));
    expect([h.result.current.activeId, h.result.current.messages.length, h.result.current.conversations.map((c) => c.id)]).toEqual([A.id, 2, [A.id]]);
  });

  it("a conversation that is already gone (404) counts as deleted; any other failure keeps it and says why", async () => {
    const h = mount();
    await openPanel(h);
    api.deleteConversation.mockRejectedValueOnce(apiError("error-not-found"));
    await act(() => h.result.current.deleteConversation(B.id));
    expect(h.result.current.conversations.map((c) => c.id)).toEqual([A.id]);

    api.deleteConversation.mockRejectedValueOnce(apiError("error-internal"));
    await act(() => h.result.current.deleteConversation(A.id));
    expect([h.result.current.conversations.map((c) => c.id), h.result.current.error?.kind]).toEqual([[A.id], "server"]);
  });
});

describe("CONCURRENCY: late responses cannot change the wrong conversation", () => {
  it("a send in A, then the driver switches to B: the answer for A does not touch B", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));

    const bMessages = messages(2, 20);
    api.getConversation.mockResolvedValueOnce({ conversation: B, messages: bMessages, actions: [] });
    await act(() => h.result.current.openConversation(B.id));
    expect(h.result.current.canSend).toBe(true); // A's message does not block B

    await act(async () => answer.resolve(turn(A.id, 9)));
    expect(h.result.current.activeId).toBe(B.id);
    expect(h.result.current.messages.map((m) => m.id)).toEqual(bMessages.map((m) => m.id));
    expect(h.result.current.currentResults).toBeNull();
    // A's list entry did update, and A shows the answer when the driver goes back.
    expect(h.result.current.conversations.find((c) => c.id === A.id)?.state.resultsCount).toBe(3);
  });

  it("a failure for A arriving while B is on screen shows no error on B", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));
    api.getConversation.mockResolvedValueOnce({ conversation: B, messages: messages(2, 20), actions: [] });
    await act(() => h.result.current.openConversation(B.id));
    await act(async () => answer.reject(apiError("error-llm-unavailable")));
    expect([h.result.current.error, h.result.current.messages.every((m) => m.delivery === "sent")]).toEqual([null, true]);
    // Back in A the failed message is waiting for its retry.
    api.getConversation.mockResolvedValueOnce({ conversation: A, messages: messages(2), actions: [] });
    await act(() => h.result.current.openConversation(A.id));
    expect(h.result.current.messages.at(-1)).toMatchObject({ delivery: "failed", error: { kind: "unavailable" } });
  });

  it("slow history of A arriving after the driver moved to B is dropped", async () => {
    const slowA = deferred<{ conversation: typeof A; messages: ReturnType<typeof messages>; actions: [] }>();
    api.getConversation.mockImplementation((id) => (id === A.id ? slowA.promise : Promise.resolve({ conversation: B, messages: messages(1, 40), actions: [] })));
    const h = mount();
    await act(async () => {
      void h.result.current.open();
    });
    await waitFor(() => expect(h.result.current.messagesStatus).toBe("loading"));
    await act(() => h.result.current.openConversation(B.id));
    await act(async () => slowA.resolve({ conversation: A, messages: messages(5), actions: [] }));
    expect([h.result.current.activeId, h.result.current.messages.map((m) => m.id)]).toEqual([B.id, messages(1, 40).map((m) => m.id)]);
  });

  it("a slow conversation list answering after a new chat was started does not resume a conversation over it", async () => {
    const list = deferred<(typeof A)[]>();
    api.listConversations.mockReturnValue(list.promise);
    const h = mount();
    await act(async () => {
      void h.result.current.open();
    });
    act(() => h.result.current.startNewConversation());
    await act(async () => list.resolve([A, B]));
    expect(h.result.current.activeId).toBeNull();
    expect(api.getConversation).not.toHaveBeenCalled();
    expect(h.result.current.conversations).toHaveLength(2);
  });

  it("a conversation deleted while its answer is on the way: the answer does not bring it back", async () => {
    const h = mount();
    await openPanel(h);
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));
    await act(() => h.result.current.deleteConversation(A.id));
    await act(async () => answer.resolve(turn(A.id, 9)));
    expect([h.result.current.activeId, h.result.current.conversations.map((c) => c.id), h.result.current.messages]).toEqual([null, [B.id], []]);
  });

  it("unmounting while a request is in flight aborts it, and its late result changes nothing and does not throw", async () => {
    const h = mount();
    await openPanel(h);
    let signal: AbortSignal | undefined;
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockImplementation((_id, _d, options) => {
      signal = options?.signal;
      return answer.promise;
    });
    act(() => void h.result.current.sendMessage("Find charging stations for my car."));
    h.unmount();
    expect(signal?.aborted).toBe(true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => answer.resolve(turn(A.id, 9)));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("session expiry", () => {
  it("an expired session that the shared client refreshed and replayed looks like a normal success to the hook", async () => {
    // The 401, the refresh and the replay of the identical request all happen inside the shared axios client (see the service tests).
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    expect(h.result.current.messages.every((m) => m.delivery === "sent")).toBe(true);
  });

  it("when the session cannot be refreshed the message is kept and can be retried after signing in again, with the same id", async () => {
    const h = mount();
    await openPanel(h);
    api.sendMessage.mockRejectedValueOnce(apiError("error-unauthenticated"));
    await act(() => h.result.current.sendMessage("Find charging stations for my car."));
    const id = h.result.current.messages.at(-1)!.clientMessageId!;
    api.sendMessage.mockResolvedValue(turn(A.id, 5));
    await act(() => h.result.current.retryMessage(id));
    expect(sentDrafts()[0]!.clientMessageId).toBe(sentDrafts()[1]!.clientMessageId);
    expect(h.result.current.messages.every((m) => m.delivery === "sent")).toBe(true);
  });
});

describe("signing out", () => {
  it("forgets the open chat, so the next sign-in starts a new one", async () => {
    const { store } = await import("../../../redux/store");
    const { userLoggedOut } = await import("../../../redux/authSlice");
    store.dispatch(userLoggedOut());
    expect(openChat()).toBeNull();
  });
});
