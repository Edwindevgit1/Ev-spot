/* The small pieces on their own: launcher, typing indicator, error banner, composer, message bubble and list, conversation list. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../hooks/agentReducer";
import { agentError, conv } from "../test/data";
import { AgentLauncher, AGENT_PANEL_ID } from "./AgentLauncher";
import { Composer } from "./Composer";
import { ConversationList } from "./ConversationList";
import { BannerAction, ErrorBanner } from "./ErrorBanner";
import { errorText } from "./errorText";
import { MessageBubble } from "./MessageBubble";
import { MessageList } from "./MessageList";
import { SLOW_AFTER_MS, TypingIndicator } from "./TypingIndicator";

const noop = () => {};
const actions = { onRetry: noop, onDiscard: noop, onMoveToNewChat: noop };
const chat = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "m1",
  role: "assistant",
  text: "Hello! How can I help?",
  createdAt: "2026-12-10T06:00:00.000Z",
  cards: [],
  cardIssues: [],
  delivery: "sent",
  ...over,
});

describe("AgentLauncher", () => {
  it("is a labelled toggle button that says what it will do and whether the panel is open", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<AgentLauncher open={false} onToggle={onToggle} />);
    const closed = screen.getByRole("button", { name: "Open charging assistant" });
    expect([closed.getAttribute("aria-expanded"), closed.getAttribute("aria-controls")]).toEqual(["false", AGENT_PANEL_ID]);
    fireEvent.click(closed);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(<AgentLauncher open onToggle={onToggle} />);
    const open = screen.getByRole("button", { name: "Close charging assistant" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(open.className).toContain("bg-primary"); // the active state
  });
  it("is a real button, so Enter and Space work and it is in the tab order", () => {
    render(<AgentLauncher open={false} onToggle={noop} />);
    const b = screen.getByRole("button");
    expect([b.tagName, (b as HTMLButtonElement).type, b.tabIndex]).toEqual(["BUTTON", "button", 0]);
  });
});

describe("TypingIndicator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("says the assistant is thinking, and after ten seconds that it is still working", () => {
    render(<TypingIndicator />);
    expect(screen.getByRole("status").textContent).toContain("Thinking…");
    act(() => void vi.advanceTimersByTime(SLOW_AFTER_MS + 1));
    expect(screen.getByRole("status").textContent).toContain("Still working on it…");
  });
});

describe("ErrorBanner: no duplicate of a toast", () => {
  it("shows the server's own message when no toast was shown (409, 429, 404, 400)", () => {
    const error = agentError("error-conversation-busy");
    render(<ErrorBanner error={error} />);
    expect(screen.getByRole("alert").textContent).toContain("Still working on your last message. Please wait a moment.");
  });
  it("shows only a short label when the shared client already toasted it (network, 5xx), not the toast's sentence", () => {
    const error = agentError("error-llm-unavailable");
    expect(error.toastShown).toBe(true);
    render(<ErrorBanner error={error} />);
    const text = screen.getByRole("alert").textContent!;
    expect(text).toContain("The assistant is unavailable.");
    expect(text).not.toContain(error.message);
  });
  it.each(["error-internal", "error-llm-unavailable"])("%s: the toast's text is not repeated", (name) => {
    const e = agentError(name);
    expect(errorText(e)).not.toBe(e.message);
  });
  it("offers its actions and a dismiss button when asked", () => {
    const onDismiss = vi.fn();
    const onAct = vi.fn();
    render(
      <ErrorBanner error={agentError("error-rate-limited")} onDismiss={onDismiss}>
        <BannerAction onClick={onAct}>Try again</BannerAction>
      </ErrorBanner>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect([onAct.mock.calls.length, onDismiss.mock.calls.length]).toEqual([1, 1]);
  });
});

describe("Composer", () => {
  const setup = (props: Partial<React.ComponentProps<typeof Composer>> = {}) => {
    const onSend = vi.fn();
    render(<Composer canSend sending={false} onSend={onSend} {...props} />);
    const box = screen.getByRole("textbox", { name: "Message the charging assistant" }) as HTMLTextAreaElement;
    const send = screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
    const type = (v: string) => fireEvent.change(box, { target: { value: v } });
    return { onSend, box, send, type };
  };

  it("sends the text when the button is pressed, and clears the box", () => {
    const { onSend, box, send, type } = setup();
    expect(send.disabled).toBe(true); // nothing to send yet
    type("  Find chargers for my car  ");
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledExactlyOnceWith("  Find chargers for my car  "); // trimming is the service's job, in one place
    expect(box.value).toBe("");
  });

  it("Enter sends; Shift+Enter does not (it is a new line)", () => {
    const { onSend, box, type } = setup();
    type("Hello there!");
    expect(fireEvent.keyDown(box, { key: "Enter", shiftKey: true })).toBe(true); // not prevented: the browser adds the new line
    expect(onSend).not.toHaveBeenCalled();
    expect(box.value).toBe("Hello there!");
    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(false); // prevented: no new line
    expect(onSend).toHaveBeenCalledWith("Hello there!");
    expect(box.value).toBe("");
  });

  it("Enter that confirms an input-method composition is not a send", () => {
    const { onSend, box, type } = setup();
    type("नमस्ते");
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("an empty or blank message cannot be sent, by button or Enter", () => {
    const { onSend, box, send, type } = setup();
    type("   \n  ");
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("allows exactly 1000 characters after trimming, and refuses 1001 with a message and a counter", () => {
    const { onSend, box, send, type } = setup();
    type(`  ${"x".repeat(1000)}  `);
    expect(send.disabled).toBe(false);
    expect(screen.getByText("1000/1000")).toBeTruthy();
    type("x".repeat(1001));
    expect(send.disabled).toBe(true);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Keep it under 1000 characters.")).toBeTruthy();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box.value).toHaveLength(1001); // nothing was cut off or cleared
  });

  it("shows no counter for an ordinary message", () => {
    const { type } = setup();
    type("short");
    expect(screen.queryByText(/\/1000/)).toBeNull();
  });

  it.each([
    ["canSend is false", { canSend: false }],
    ["a message is being sent", { sending: true }],
  ])("is disabled when %s: neither button nor Enter sends, and the typed text stays", (_l, props) => {
    const { onSend, box, send, type } = setup(props);
    type("Hello there!");
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box.value).toBe("Hello there!"); // the driver can keep writing
  });

  it("shows the reason sending is off", () => {
    setup({ canSend: false, hint: "Retry or discard the unsent message to continue." });
    expect(screen.getByText("Retry or discard the unsent message to continue.")).toBeTruthy();
  });

  it("shows a spinner on the send button while sending", () => {
    setup({ sending: true });
    expect(screen.getByRole("button", { name: "Send message" }).querySelector("svg.animate-spin")).toBeTruthy();
  });
});

describe("MessageBubble", () => {
  it("tells the driver's message from the assistant's, in words as well as looks", () => {
    const { rerender } = render(
      <ul>
        <MessageBubble message={chat({ role: "user", text: "Find chargers" })} {...actions} />
      </ul>,
    );
    expect(screen.getByRole("listitem").textContent).toContain("You: ");
    rerender(
      <ul>
        <MessageBubble message={chat({ role: "assistant", text: "Here you go." })} {...actions} />
      </ul>,
    );
    expect(screen.getByRole("listitem").textContent).toContain("Assistant: ");
  });

  it("shows text as text: HTML is not interpreted", () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script><b>bold</b>';
    const { container } = render(
      <ul>
        <MessageBubble message={chat({ text: evil })} {...actions} />
      </ul>,
    );
    expect(container.querySelector("img, script, b")).toBeNull();
    expect(screen.getByText(evil)).toBeTruthy();
  });

  it("keeps line breaks and wraps long unbroken text inside the panel", () => {
    const long = `Line one\nLine two\n\n${"x".repeat(2000)}`;
    render(
      <ul>
        <MessageBubble message={chat({ text: long })} {...actions} />
      </ul>,
    );
    const p = screen.getByText((_, el) => el?.tagName === "P" && el.textContent === long);
    expect(p.textContent).toBe(long);
    expect(p.className).toContain("whitespace-pre-wrap");
    expect(p.className).toContain("break-words");
    expect(p.className).toContain("[overflow-wrap:anywhere]");
    expect(p.parentElement!.className).toContain("max-w-[88%]");
    expect(p.parentElement!.className).toContain("min-w-0");
  });

  it("marks a message that is being sent", () => {
    render(
      <ul>
        <MessageBubble message={chat({ role: "user", delivery: "sending", clientMessageId: "c1" })} {...actions} />
      </ul>,
    );
    expect(screen.getByText("Sending…")).toBeTruthy();
  });

  it("a failed message has Retry and Discard, wired to its clientMessageId", () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    render(
      <ul>
        <MessageBubble message={chat({ role: "user", delivery: "failed", clientMessageId: "c-1", error: agentError("error-llm-unavailable") })} {...actions} onRetry={onRetry} onDiscard={onDiscard} />
      </ul>,
    );
    expect(screen.getByRole("alert").textContent).toContain("This message was not sent.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect([onRetry.mock.calls, onDiscard.mock.calls]).toEqual([[["c-1"]], [["c-1"]]]);
  });

  it("a message that cannot be retried offers no Retry; a closed or missing conversation offers 'Send in a new chat'", () => {
    const onMove = vi.fn();
    const { rerender } = render(
      <ul>
        <MessageBubble message={chat({ role: "user", delivery: "failed", clientMessageId: "c-1", error: agentError("error-validation-empty") })} {...actions} />
      </ul>,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();
    for (const name of ["error-conversation-closed", "error-not-found"]) {
      rerender(
        <ul>
          <MessageBubble message={chat({ role: "user", delivery: "failed", clientMessageId: "c-1", error: agentError(name) })} {...actions} onMoveToNewChat={onMove} />
        </ul>,
      );
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Send in a new chat" }));
    }
    expect(onMove).toHaveBeenCalledTimes(2);
  });

  describe("a rate limit with a wait", () => {
    beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 11, 10, 6, 0, 0) }));
    afterEach(() => vi.useRealTimers());
    it("Retry is off and counts down until the server's time, then works", () => {
      const onRetry = vi.fn();
      const error = agentError("error-rate-limited", { "retry-after": "3" });
      render(
        <ul>
          <MessageBubble message={chat({ role: "user", delivery: "failed", clientMessageId: "c-1", error, retryNotBefore: Date.now() + 3000 })} {...actions} onRetry={onRetry} />
        </ul>,
      );
      const wait = screen.getByRole("button", { name: "Retry in 3s" }) as HTMLButtonElement;
      expect(wait.disabled).toBe(true);
      act(() => void vi.advanceTimersByTime(1000));
      expect(screen.getByRole("button", { name: "Retry in 2s" })).toBeTruthy();
      act(() => void vi.advanceTimersByTime(2100));
      const ready = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
      expect(ready.disabled).toBe(false);
      fireEvent.click(ready);
      expect(onRetry).toHaveBeenCalledWith("c-1");
    });
  });

  it("leaves a place for cards: an assistant message's cards go through renderCards, and the text still shows", () => {
    const card = { type: "location_required" as const };
    render(
      <ul>
        <MessageBubble message={chat({ cards: [card] })} renderCards={(cards) => <div data-testid="cards">{cards.length} card</div>} {...actions} />
      </ul>,
    );
    expect(screen.getByTestId("cards").textContent).toBe("1 card");
    expect(screen.getByText("Hello! How can I help?")).toBeTruthy();
  });
  it("without renderCards, cards are simply not drawn (the text states the same facts)", () => {
    render(
      <ul>
        <MessageBubble message={chat({ cards: [{ type: "location_required" }] })} {...actions} />
      </ul>,
    );
    expect(screen.getByText("Hello! How can I help?")).toBeTruthy();
  });
});

describe("MessageList", () => {
  const base = { sending: false, hasMoreHistory: false, loadingOlder: false, onLoadOlder: noop, ...actions };

  it("shows the empty content for no messages, and the messages in order otherwise", () => {
    const { rerender } = render(<MessageList {...base} messages={[]} empty={<p>Nothing yet</p>} />);
    expect(screen.getByText("Nothing yet")).toBeTruthy();
    rerender(<MessageList {...base} messages={[chat({ id: "a", role: "user", text: "first" }), chat({ id: "b", text: "second" })]} empty={<p>Nothing yet</p>} />);
    expect(screen.queryByText("Nothing yet")).toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Conversation" }))
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["You: first", "Assistant: second"]);
  });

  it("shows the typing indicator after the messages while the assistant answers", () => {
    render(<MessageList {...base} sending messages={[chat({ id: "a", role: "user", delivery: "sending", clientMessageId: "c" })]} />);
    expect(screen.getByRole("status").textContent).toContain("Thinking…");
  });

  it("announces new messages politely", () => {
    render(<MessageList {...base} messages={[chat()]} />);
    expect(screen.getByRole("list", { name: "Conversation" }).getAttribute("aria-live")).toBe("polite");
  });

  it("offers earlier messages only when there may be more, and asks once while loading", () => {
    const onLoadOlder = vi.fn();
    const { rerender } = render(<MessageList {...base} messages={[chat()]} onLoadOlder={onLoadOlder} />);
    expect(screen.queryByRole("button", { name: "Show earlier messages" })).toBeNull();
    rerender(<MessageList {...base} messages={[chat()]} hasMoreHistory onLoadOlder={onLoadOlder} />);
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    rerender(<MessageList {...base} messages={[chat()]} hasMoreHistory loadingOlder onLoadOlder={onLoadOlder} />);
    expect((screen.getByRole("button", { name: "Loading…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("ConversationList", () => {
  const A = conv(1, { title: "Cheapest charger" });
  const B = conv(2, { title: "Trip to Kochi", status: "closed" });
  const props = { conversations: [A, B], activeId: A.id, status: "ready" as const, error: null, onOpen: noop, onNewChat: noop, onDelete: noop, onReload: noop };

  it("lists the server's conversations by their own titles and dates; the open one is marked; a full one says so", () => {
    render(<ConversationList {...props} />);
    const items = within(screen.getByRole("list", { name: "Your chats" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("Cheapest charger");
    expect(items[1]!.textContent).toContain("Trip to Kochi");
    expect(items[1]!.textContent).toContain("Full");
    expect(items[0]!.querySelector("time")!.getAttribute("datetime")).toBe(A.lastMessageAt);
    expect(screen.getByRole("button", { name: /^Cheapest charger/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: /^Trip to Kochi/ }).getAttribute("aria-current")).toBeNull();
  });
  it("opens, starts a new chat, and asks to delete (it does not delete by itself)", () => {
    const onOpen = vi.fn();
    const onNewChat = vi.fn();
    const onDelete = vi.fn();
    render(<ConversationList {...props} onOpen={onOpen} onNewChat={onNewChat} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: /^Trip to Kochi/ }));
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Trip to Kochi" }));
    expect([onOpen.mock.calls, onNewChat.mock.calls.length, onDelete.mock.calls]).toEqual([[[B.id]], 1, [[B]]]);
  });
  it("loading, empty and error states", () => {
    const { rerender } = render(<ConversationList {...props} conversations={[]} status="loading" />);
    expect(screen.getByRole("status").textContent).toContain("Loading your chats");
    rerender(<ConversationList {...props} conversations={[]} status="ready" />);
    expect(screen.getByText(/No earlier chats yet/)).toBeTruthy();
    const onReload = vi.fn();
    rerender(<ConversationList {...props} conversations={[]} status="error" error={agentError("error-llm-unavailable")} onReload={onReload} />);
    expect(screen.getByRole("alert").textContent).toContain("The assistant is unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalled();
    expect(screen.queryByText(/No earlier chats yet/)).toBeNull();
  });
});
