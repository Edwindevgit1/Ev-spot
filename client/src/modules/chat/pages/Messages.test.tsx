import { configureStore } from "@reduxjs/toolkit";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import authReducer, { setCredentials } from "../../../redux/authSlice";
import { ChatLink } from "../components/ChatLink";
import type { ChatMessage, ConversationPage } from "../types/chat.types";
import Messages from "./Messages";

const service = vi.hoisted(() => ({
  getConversations: vi.fn(),
  getUnreadMessageCount: vi.fn(),
  openConversation: vi.fn(),
  getConversation: vi.fn(),
  sendMessage: vi.fn(),
  markConversationRead: vi.fn(),
}));
vi.mock("../services/chat.service", () => service);

const ME = "64b000000000000000000001";
const conversation = { id: "c1", kind: "booking" as const, sessionId: "b1", role: "driver" as const, title: "Kochi Central", stationName: "Kochi Central", unread: 1 };
const message = (id: string, text: string, senderId = "owner"): ChatMessage => ({ id, conversationId: "c1", senderId, text, clientMessageId: id, createdAt: "2026-12-23T10:00:00.000Z" });
const page = (over: Partial<ConversationPage> = {}): ConversationPage => ({ conversation, messages: [message("m1", "Your charger is ready")], hasMore: false, open: true, ...over });

/** A stand-in for the browser's EventSource, so a test can send what the server would. */
class FakeStream {
  static last: FakeStream;
  static CLOSED = 2;
  readyState = 1;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, (e: { data: string }) => void>();
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeStream.last = this;
  }
  addEventListener(type: string, listener: (e: { data: string }) => void) {
    this.listeners.set(type, listener);
  }
  emit(type: string, data: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(data) });
  }
  close() {
    this.readyState = 2;
  }
}

function show(path: string) {
  const store = configureStore({ reducer: { auth: authReducer } });
  store.dispatch(setCredentials({ user: { id: ME, name: "Asha", email: "asha@example.test", role: "user" } as never }));
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/messages" element={<Messages />} />
          <Route path="/messages/:id" element={<Messages />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeStream);
  service.getConversations.mockResolvedValue({ conversations: [], unread: 0 });
  service.openConversation.mockResolvedValue(conversation);
  service.getConversation.mockResolvedValue(page());
  service.markConversationRead.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Messages", () => {
  it("opens the conversation of the booking it was asked for, and marks it read", async () => {
    show("/messages?kind=booking&session=b1");
    expect(await screen.findByText("Your charger is ready")).toBeTruthy();
    expect(service.openConversation).toHaveBeenCalledWith("booking", "b1");
    await waitFor(() => expect(service.markConversationRead).toHaveBeenCalledWith("c1"));
  });

  it("shows a message that arrives on the live stream", async () => {
    show("/messages/c1");
    await screen.findByText("Your charger is ready");
    expect(FakeStream.last.url).toContain("/chat/stream");
    act(() => FakeStream.last.emit("message", { conversationId: "c1", message: message("m2", "Park by the gate") }));
    expect(await screen.findByText("Park by the gate")).toBeTruthy();
  });

  it("sends with Enter, and sends a failed message again with the same id", async () => {
    service.sendMessage.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(message("m2", "On my way", ME));
    show("/messages/c1");
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "On my way" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(service.sendMessage).toHaveBeenCalledTimes(1));
    expect((box as HTMLTextAreaElement).value).toBe("On my way");
    // The failure has been handled once the button can be used again.
    await waitFor(() => expect((screen.getByRole("button", { name: /send/i }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    const [first, second] = service.sendMessage.mock.calls;
    expect(second).toEqual(first);
    expect(screen.getByText("On my way")).toBeTruthy();
  });

  it("has no box to write in once the booking is over", async () => {
    service.getConversation.mockResolvedValue(page({ open: false }));
    show("/messages/c1");
    expect(await screen.findByText(/This booking is over/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("ChatLink", () => {
  it("links to the conversation while the session goes on, and shows nothing after", () => {
    const { rerender } = render(
      <MemoryRouter>
        <ChatLink kind="walk_in" sessionId="w1" status="charging" label="Message station" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Message station" }).getAttribute("href")).toBe("/messages?kind=walk_in&session=w1");
    rerender(
      <MemoryRouter>
        <ChatLink kind="walk_in" sessionId="w1" status="completed" label="Message station" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});
