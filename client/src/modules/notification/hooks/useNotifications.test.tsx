/* Unit tests for keeping notifications fresh: the live stream (a fake EventSource) and the fallback poll. */
import { configureStore } from "@reduxjs/toolkit";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import authReducer, { setCredentials } from "../../../redux/authSlice";
import type { AuthUser } from "../../../types/auth.types";
import { onLiveNotification } from "../../../utils/liveEvents";
import notificationsReducer from "../redux/notificationsSlice";
import { getNotifications } from "../services/notification.service";
import { API_ROUTES } from "../../../constants/apiRoutes";
import { liveStreamUrl } from "../../../services/liveStream";
import { useNotificationsSync } from "./useNotifications";

vi.mock("../services/notification.service", () => ({ getNotifications: vi.fn(), markAllNotificationsRead: vi.fn(), markNotificationRead: vi.fn() }));

/** Stands in for the browser's EventSource. */
class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  onerror: (() => void) | null = null;
  closed = false;
  private listeners = new Map<string, ((e: MessageEvent<string>) => void)[]>();
  url: string;
  init?: EventSourceInit;
  constructor(url: string, init?: EventSourceInit) {
    this.url = url;
    this.init = init;
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data: unknown = {}) {
    this.readyState = FakeEventSource.OPEN;
    for (const fn of this.listeners.get(type) ?? []) fn(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
  refuse() {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
}

const owner = { id: "owner-1", name: "Owner", email: "o@example.test", role: "owner" } as unknown as AuthUser;
const empty = { notifications: [], unreadCount: 0 };

function setup(user: AuthUser | null = owner) {
  const store = configureStore({ reducer: { auth: authReducer, notifications: notificationsReducer } });
  if (user) store.dispatch(setCredentials({ user }));
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  return { store, ...renderHook(() => useNotificationsSync(), { wrapper }) };
}

beforeEach(() => {
  FakeEventSource.all = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.mocked(getNotifications)
    .mockReset()
    .mockResolvedValue(empty as never);
  sessionStorage.setItem("ev_session_role", "owner-1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe("useNotificationsSync", () => {
  it("opens the stream for this tab's session, with cookies", () => {
    setup();
    expect(FakeEventSource.all).toHaveLength(1);
    expect(FakeEventSource.all[0]!.url).toBe("/api/user/notifications/stream?session=owner-1");
    expect(FakeEventSource.all[0]!.init).toEqual({ withCredentials: true });
    expect(liveStreamUrl(API_ROUTES.USER.NOTIFICATIONS_STREAM)).toBe("/api/user/notifications/stream?session=owner-1");
  });

  it("reloads the list on each notice and tells the rest of the app", async () => {
    const { store } = setup();
    const heard = vi.fn();
    const stop = onLiveNotification(heard);
    FakeEventSource.all[0]!.emit("ready");
    await waitFor(() => expect(getNotifications).toHaveBeenCalledTimes(2));

    vi.mocked(getNotifications).mockResolvedValue({ notifications: [{ id: "n1", title: "New walk-in", body: "b", createdAt: "2026-01-01T00:00:00Z", read: false }], unreadCount: 1 } as never);
    act(() => FakeEventSource.all[0]!.emit("notification", { type: "notification", title: "New walk-in", createdAt: "2026-01-01T00:00:00Z" }));
    await waitFor(() => expect(store.getState().notifications.unreadCount).toBe(1));
    expect(store.getState().notifications.items.map((n) => n.title)).toEqual(["New walk-in"]);
    expect(heard).toHaveBeenCalledWith({ type: "notification", title: "New walk-in", createdAt: "2026-01-01T00:00:00Z" });
    stop();
  });

  it("after a refused stream, loads through the API (which refreshes the session) and opens it again later", async () => {
    vi.useFakeTimers();
    setup();
    await act(async () => FakeEventSource.all[0]!.refuse());
    expect(FakeEventSource.all[0]!.closed).toBe(true);
    expect(getNotifications).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it("polls while the stream is down, and not while it is up", async () => {
    vi.useFakeTimers();
    setup();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(getNotifications).toHaveBeenCalledTimes(2);
    act(() => FakeEventSource.all[0]!.emit("ready"));
    const after = vi.mocked(getNotifications).mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(getNotifications).toHaveBeenCalledTimes(after);
  });

  it("closes the stream on sign-out, and opens none for an admin", () => {
    const { unmount } = setup();
    unmount();
    expect(FakeEventSource.all[0]!.closed).toBe(true);
    setup({ ...owner, role: "admin" } as AuthUser);
    expect(FakeEventSource.all).toHaveLength(1);
  });
});
