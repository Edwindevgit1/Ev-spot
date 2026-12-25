/*
 * The launcher and the panel together, driven by the real useAgent hook, with only the network functions replaced (the same
 * approach as the hook tests) and the real captured responses as data. This is what the driver does on the map.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, conv, deferred, messages, networkError, turn } from "../test/data";
import type { AgentContextInput } from "../types";

vi.mock("../services/agent.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/agent.service")>()),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
}));

import * as service from "../services/agent.service";
import { useAgent } from "../hooks/useAgent";
import { AgentLauncher } from "./AgentLauncher";
import { AgentPanel } from "./AgentPanel";
import { rememberOpenChat } from "../lib/openChat";

const api = vi.mocked(service);
const A = conv(1, { title: "Cheapest charger" });
const B = conv(2, { title: "Trip to Kochi" });
const context: AgentContextInput = { selectedCarId: "64b0000000000000000000c1", location: { lat: 9.97, lng: 76.28 }, selectedStationId: null };

/** What MapHome does: the hook once, the launcher and the panel reading it. */
function Harness() {
  const agent = useAgent({ context });
  return (
    <>
      <AgentLauncher open={agent.isOpen} onToggle={agent.toggle} />
      <AgentPanel agent={agent} />
    </>
  );
}

const panel = () => screen.queryByRole("region", { name: "Charging assistant" });
const box = () => screen.getByRole("textbox", { name: "Message the charging assistant" }) as HTMLTextAreaElement;
const sendBtn = () => screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
const launcher = () => screen.getByRole("button", { name: /charging assistant$/ });
const type = (v: string) => fireEvent.change(box(), { target: { value: v } });
const press = (init: KeyboardEventInit) => fireEvent.keyDown(box(), init);
const flush = () => act(async () => {});

async function openPanel() {
  render(<Harness />);
  fireEvent.click(launcher());
  await flush();
}

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  api.listConversations.mockResolvedValue([A, B]);
  api.getConversation.mockImplementation(async (id) => ({ conversation: id === B.id ? B : A, messages: id === B.id ? messages(2, 31) : messages(2), actions: [] }));
  api.createConversation.mockResolvedValue(A);
  api.deleteConversation.mockResolvedValue(undefined);
});

describe("opening and closing", () => {
  it("nothing is loaded or drawn until the driver opens the assistant", () => {
    render(<Harness />);
    expect(panel()).toBeNull();
    expect(api.listConversations).not.toHaveBeenCalled();
    expect(launcher().getAttribute("aria-expanded")).toBe("false");
  });

  it("the launcher opens it, and then closes it; the launcher says which", async () => {
    await openPanel();
    expect(panel()).not.toBeNull();
    expect(launcher().getAttribute("aria-label")).toBe("Close charging assistant");
    expect(launcher().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(launcher());
    expect(panel()).toBeNull(); // hidden: out of the accessibility tree and not shown
    expect(launcher().getAttribute("aria-label")).toBe("Open charging assistant");
  });

  it("the close button in the panel closes it", async () => {
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Close assistant" }));
    expect(panel()).toBeNull();
  });

  it("closing keeps everything: the conversation, the draft and the scroll area; reopening reloads nothing but the list", async () => {
    await openPanel();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    type("Is the second one free?");
    fireEvent.click(launcher());
    expect(document.getElementById("agent-panel")).not.toBeNull(); // still mounted, only hidden
    fireEvent.click(launcher());
    await flush();
    expect(box().value).toBe("Is the second one free?");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(api.getConversation).toHaveBeenCalledTimes(1);
    expect(api.createConversation).not.toHaveBeenCalled();
    expect(api.listConversations).toHaveBeenCalledTimes(2);
  });

  it("a message that is being answered while the panel is closed shows its answer when it is reopened", async () => {
    await openPanel();
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    type("Find chargers for my car");
    fireEvent.click(sendBtn());
    fireEvent.click(launcher()); // close while waiting
    const t = turn(A.id, 9, "turn-conversational");
    await act(async () => answer.resolve(t));
    fireEvent.click(launcher());
    await flush();
    expect(screen.getAllByText(t.assistantMessage.text)).toHaveLength(2); // the earlier greeting and this answer
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe("what the panel shows", () => {
  it("resumes the latest conversation: the driver's and the assistant's messages, told apart", async () => {
    await openPanel();
    const items = screen.getAllByRole("listitem");
    expect(items[0]!.textContent).toBe("You: Hi there!");
    expect(items[1]!.textContent).toBe("Assistant: Hello! How can I help?");
  });

  it("an empty new chat explains what the assistant can and cannot do, and offers things to try", async () => {
    api.listConversations.mockResolvedValue([]);
    await openPanel();
    expect(screen.getByText("Find a charger for your car")).toBeTruthy();
    expect(screen.getByText(/I can't book or pay for you: pick a free slot to prepare a booking request, and only your Approve on that request sends it\./)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Things to try" })).toBeTruthy();
  });

  it("a suggestion sends that message, creating the conversation then", async () => {
    api.listConversations.mockResolvedValue([]);
    api.sendMessage.mockResolvedValue(turn(A.id, 9));
    await openPanel();
    expect(api.createConversation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Find chargers for my car" }));
    await flush();
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0]![1]).toMatchObject({ text: "Find chargers for my car" });
  });

  it("while a conversation loads it says so instead of showing the empty-chat text, and the composer waits", async () => {
    const history = deferred<{ conversation: typeof A; messages: ReturnType<typeof messages>; actions: [] }>();
    api.getConversation.mockReturnValue(history.promise);
    render(<Harness />);
    fireEvent.click(launcher());
    await flush();
    expect(screen.getAllByText("Loading the conversation…").length).toBeGreaterThan(0);
    expect(screen.queryByText("Find a charger for your car")).toBeNull();
    type("hello");
    expect(sendBtn().disabled).toBe(true);
    await act(async () => history.resolve({ conversation: A, messages: messages(2), actions: [] }));
    expect(sendBtn().disabled).toBe(false);
  });

  it("is a bottom sheet below 1024px and a side panel from there (the classes that decide it)", async () => {
    await openPanel();
    const cls = panel()!.className;
    for (const c of ["fixed", "inset-x-0", "md:left-24", "bottom-0", "h-[82dvh]", "lg:absolute", "lg:w-[24rem]", "lg:right-4"]) expect(cls).toContain(c);
  });
});

describe("sending", () => {
  it("Enter sends: the message shows at once as sending, with the typing indicator, and the box is emptied", async () => {
    await openPanel();
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    type("Find chargers for my car");
    press({ key: "Enter" });
    await flush();
    expect(box().value).toBe("");
    expect(screen.getByText("Find chargers for my car")).toBeTruthy();
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(screen.getByText("Thinking…")).toBeTruthy();
    expect(api.sendMessage).toHaveBeenCalledTimes(1);

    const t = turn(A.id, 9, "turn-conversational");
    await act(async () => answer.resolve(t));
    expect(screen.queryByText("Thinking…")).toBeNull();
    expect(screen.queryByText("Sending…")).toBeNull();
    expect(screen.getAllByText(t.assistantMessage.text)).toHaveLength(2); // the earlier greeting and this answer
  });

  it("while a message is on its way a second one cannot be sent, by Enter, button or suggestion", async () => {
    await openPanel();
    const answer = deferred<ReturnType<typeof turn>>();
    api.sendMessage.mockReturnValue(answer.promise);
    type("first message");
    press({ key: "Enter" });
    await flush();
    type("second message");
    expect(sendBtn().disabled).toBe(true);
    press({ key: "Enter" });
    fireEvent.click(sendBtn());
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(box().value).toBe("second message"); // kept, not lost
    await act(async () => answer.resolve(turn(A.id, 9)));
    expect(sendBtn().disabled).toBe(false);
  });

  it("Shift+Enter makes a new line and sends nothing", async () => {
    await openPanel();
    type("line one");
    expect(fireEvent.keyDown(box(), { key: "Enter", shiftKey: true })).toBe(true);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("the context travels with the message (frozen into it by the hook), not through the component", async () => {
    await openPanel();
    api.sendMessage.mockResolvedValue(turn(A.id, 9));
    type("Find chargers for my car");
    press({ key: "Enter" });
    await flush();
    expect(api.sendMessage.mock.calls[0]![1].context).toEqual({ selectedCarId: context.selectedCarId, location: context.location, selectedStationId: null });
  });
});

describe("errors, retry and discard", () => {
  const sendAndFail = async (failure: unknown, text = "Find chargers for my car") => {
    api.sendMessage.mockRejectedValueOnce(failure);
    type(text);
    press({ key: "Enter" });
    await flush();
  };

  it("a failed message stays with Retry and Discard; a toasted error is not repeated inline; the composer says why it waits", async () => {
    await openPanel();
    await sendAndFail(apiError("error-llm-unavailable"));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("This message was not sent.");
    expect(alert.textContent).toContain("The assistant is unavailable.");
    expect(alert.textContent).not.toContain("You can still find stations on the map."); // the toast's own sentence
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();
    expect(screen.getByText("Retry or discard the unsent message to continue.")).toBeTruthy();
    type("another");
    expect(sendBtn().disabled).toBe(true);
  });

  it("an error with no toast (busy) shows the server's own message", async () => {
    await openPanel();
    await sendAndFail(apiError("error-conversation-busy"));
    expect(screen.getByRole("alert").textContent).toContain("Still working on your last message. Please wait a moment.");
  });

  it("Retry sends the same message again with the same id, and on success it becomes a normal message", async () => {
    await openPanel();
    await sendAndFail(networkError());
    api.sendMessage.mockResolvedValue(turn(A.id, 9, "turn-conversational"));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.sendMessage.mock.calls[1]![1]).toBe(api.sendMessage.mock.calls[0]![1]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sendBtn().disabled).toBe(true); // empty box
    expect(screen.getAllByText("Hello! How can I help?", { selector: "p" })).toHaveLength(2);
  });

  it("Discard removes the failed message and frees the composer", async () => {
    await openPanel();
    await sendAndFail(apiError("error-llm-unavailable"), "Find chargers for my car");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByText("Find chargers for my car")).toBeNull();
    type("next one");
    expect(sendBtn().disabled).toBe(false);
  });

  it("a closed conversation: 'Send in a new chat' carries the message over, ready to send there", async () => {
    await openPanel();
    await sendAndFail(apiError("error-conversation-closed"));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send in a new chat" }));
    await flush();
    expect(screen.getByText("Find chargers for my car")).toBeTruthy(); // still shown, as unsent, in the new chat
    api.createConversation.mockResolvedValue(B);
    api.sendMessage.mockResolvedValue(turn(B.id, 9));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(api.sendMessage.mock.calls[1]![0]).toBe(B.id);
  });

  it("a conversation the server reports as closed blocks the composer with the reason and offers a new chat", async () => {
    const full = conv(3, { title: "Old", status: "closed" });
    api.listConversations.mockResolvedValue([A]);
    api.getConversation.mockResolvedValue({ conversation: full, messages: messages(2), actions: [] });
    await openPanel();
    type("hello");
    expect(sendBtn().disabled).toBe(true);
    expect(screen.getByText("This chat is full. Start a new chat to continue.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    type("hello");
    expect(sendBtn().disabled).toBe(false);
  });

  it("history that fails to load shows an error with Reload; Reload loads it; sending waits meanwhile", async () => {
    api.getConversation.mockRejectedValueOnce(apiError("error-internal"));
    await openPanel();
    expect(screen.getByRole("alert").textContent).toContain("Something went wrong."); // the short label: the toast has the text
    expect(screen.getByText("Reload the conversation to continue.")).toBeTruthy();
    expect(screen.queryByText("Find a charger for your car")).toBeNull(); // not mistaken for an empty chat
    type("hello");
    expect(sendBtn().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await flush();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(sendBtn().disabled).toBe(false);
  });

  it("a refused message (empty after trimming is blocked by the box; any other refusal shows a dismissable error)", async () => {
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
    api.deleteConversation.mockRejectedValueOnce(apiError("error-rate-limited"));
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Trip to Kochi" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Too many requests"));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("history, switching, new chat and delete", () => {
  const openHistory = () => fireEvent.click(screen.getByRole("button", { name: "Chat history" }));

  it("the history lists the conversations, and opening one loads and shows it", async () => {
    await openPanel();
    openHistory();
    expect(screen.getByRole("heading", { name: "Your chats" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your chats" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Trip to Kochi/ }));
    await flush();
    expect(api.getConversation).toHaveBeenLastCalledWith(B.id);
    expect(screen.getByRole("heading", { name: "Charging assistant" })).toBeTruthy(); // back in the chat
    expect(screen.getAllByRole("listitem")[0]!.textContent).toBe("You: Hi there!");
  });

  it("the back button returns to the chat without reloading it", async () => {
    await openPanel();
    openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    expect(screen.getByRole("heading", { name: "Charging assistant" })).toBeTruthy();
    expect(api.getConversation).toHaveBeenCalledTimes(1);
  });

  it("a half-written message survives a look at the history", async () => {
    await openPanel();
    type("half written");
    openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    expect(box().value).toBe("half written");
  });

  it("a failed history list shows an error with Reload", async () => {
    api.listConversations.mockRejectedValueOnce(apiError("error-llm-unavailable"));
    await openPanel();
    openHistory();
    expect(within(screen.getByRole("heading", { name: "Your chats" }).closest("section")!).getAllByRole("alert").length).toBeGreaterThan(0);
    api.listConversations.mockResolvedValue([A, B]);
    fireEvent.click(screen.getAllByRole("button", { name: "Reload" })[0]!);
    await flush();
    expect(screen.getByRole("list", { name: "Your chats" })).toBeTruthy();
  });

  it("New chat empties the screen without creating anything on the server", async () => {
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.getByText("Find a charger for your car")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Conversation" })).toBeNull();
    expect(api.createConversation).not.toHaveBeenCalled();
  });

  it("delete asks first: Cancel keeps it, Delete removes it", async () => {
    await openPanel();
    openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Trip to Kochi" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete this chat?");
    expect(dialog.textContent).toContain("Trip to Kochi");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.deleteConversation).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Trip to Kochi" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith(B.id));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Trip to Kochi/ })).toBeNull());
    expect(screen.getByRole("button", { name: /^Cheapest charger/ })).toBeTruthy();
  });

  it("deleting the conversation on screen leaves a new chat", async () => {
    await openPanel();
    openHistory();
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Cheapest charger" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith(A.id));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Cheapest charger/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    expect(screen.getByText("Find a charger for your car")).toBeTruthy();
  });
});

describe("cards in the panel", () => {
  it("draws the reply's cards under its text, and marks the list expired from the conversation's own expiry", async () => {
    const t = turn(A.id, 9, "turn-stations");
    const expired = { ...A, state: { ...A.state, resultsCount: 3, resultsExpiresAt: "2020-01-01T00:00:00.000Z" } };
    api.getConversation.mockResolvedValue({ conversation: expired, messages: [t.userMessage, t.assistantMessage], actions: [] });
    await openPanel();
    const card = screen.getByRole("region", { name: "Suggested stations" });
    expect(card.getAttribute("data-staleness")).toBe("expired");
    expect(screen.getByText(/Here's what I found for your car/)).toBeTruthy();
  });
  it("a station list that arrives in a new turn replaces the older one as the current list", async () => {
    const first = turn(A.id, 8, "turn-stations");
    api.getConversation.mockResolvedValue({ conversation: A, messages: [first.userMessage, first.assistantMessage], actions: [] });
    await openPanel();
    const next = turn(A.id, 9, "turn-stations-cheapest");
    api.sendMessage.mockResolvedValue({ ...next, conversation: { ...next.conversation, state: { ...next.conversation.state, resultsExpiresAt: "2999-01-01T00:00:00.000Z" } } });
    type("Show the cheapest");
    press({ key: "Enter" });
    await flush();
    const cards = screen.getAllByRole("region", { name: "Suggested stations" });
    expect(cards.map((c) => c.getAttribute("data-staleness"))).toEqual(["superseded", "current"]);
  });
});

describe("refresh the open chat", () => {
  it("re-reads the conversation: a message the server added since (such as an owner's decision) shows after Refresh chat", async () => {
    await openPanel();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    api.getConversation.mockResolvedValueOnce({ conversation: A, messages: messages(3), actions: [] });

    fireEvent.click(screen.getByRole("button", { name: "Refresh chat" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));
    expect(api.getConversation).toHaveBeenCalledWith(A.id);
  });

  it("is offered in the chat view only, not in the history list", async () => {
    await openPanel();
    expect(screen.getByRole("button", { name: "Refresh chat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
    expect(screen.queryByRole("button", { name: "Refresh chat" })).toBeNull();
  });
});
