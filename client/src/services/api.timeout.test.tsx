import "@testing-library/jest-dom/vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/notify", () => ({ notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import api, { REQUEST_TIMEOUT_MS } from "./api";
import { AUTH_MESSAGES } from "../constants/messages";
import { notify } from "../lib/notify";
import { MESSAGE_TIMEOUT_MS, sendMessage as askAssistant } from "../modules/agent/services/agent.service";
import AuthInitializer from "../modules/auth/components/AuthInitializer";
import { MessageThread } from "../modules/chat/components/MessageThread";
import { setCredentials, userLoggedOut } from "../redux/authSlice";
import { store } from "../redux/store";
import { rememberSessionAccount, saveAccount } from "../utils/sessionRole";
import type { AuthUser } from "../types/auth.types";

const driver = { id: "driver-1", role: "user", name: "Asha" } as unknown as AuthUser;

/** Every request made, in order. */
let asked: InternalAxiosRequestConfig[] = [];
const answer = (config: InternalAxiosRequestConfig, status: number, data: unknown = {}) => {
  const response = { config, status, statusText: "", headers: {}, data };
  return status < 400 ? Promise.resolve(response) : Promise.reject(new AxiosError("failed", "ERR", config, undefined, response));
};
/** A server that never answers: the request ends when its own time limit does, as in the browser, and never without one. */
const silence = (config: InternalAxiosRequestConfig) =>
  new Promise<never>((_, reject) => {
    if (config.timeout) setTimeout(() => reject(new AxiosError(`timeout of ${config.timeout}ms exceeded`, "ECONNABORTED", config)), config.timeout);
  });
const serve = (handle: (config: InternalAxiosRequestConfig) => Promise<unknown>) => {
  api.defaults.adapter = ((config) => {
    asked.push(config);
    return handle(config);
  }) as AxiosAdapter;
};
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** What became of a request, without waiting for it. */
const watch = (request: Promise<unknown>) => {
  const seen: { error?: AxiosError; done: boolean } = { done: false };
  request.then(
    () => (seen.done = true),
    (error: AxiosError) => Object.assign(seen, { error, done: true }),
  );
  return seen;
};
const original = api.defaults.adapter;

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  vi.mocked(notify.error).mockClear();
  if (store.getState().auth.initialized) store.dispatch(userLoggedOut());
  sessionStorage.clear();
  localStorage.clear();
  window.history.pushState({}, "", "/profile");
});
afterEach(() => {
  cleanup();
  api.defaults.adapter = original;
  vi.useRealTimers();
});

describe("the request time limit", () => {
  // First in the file: the store counts as not started only until something has used it.
  it("shows the app at startup with the saved account when the server never answers", async () => {
    rememberSessionAccount(driver);
    saveAccount(driver);
    serve(silence);
    render(
      <Provider store={store}>
        <AuthInitializer>
          <p>the app</p>
        </AuthInitializer>
      </Provider>,
    );
    expect(screen.queryByText("the app")).not.toBeInTheDocument();

    await pass(REQUEST_TIMEOUT_MS);

    expect(screen.getByText("the app")).toBeInTheDocument();
    expect(store.getState().auth.user?.id).toBe("driver-1");
  });

  it("ends a call after 35 seconds, says the server could not be reached, and keeps the person signed in", async () => {
    store.dispatch(setCredentials({ user: driver }));
    serve(silence);
    const call = watch(api.get("/bookings"));

    await pass(REQUEST_TIMEOUT_MS - 1);
    expect(call.done).toBe(false);
    await pass(1);

    expect(REQUEST_TIMEOUT_MS).toBe(35_000);
    expect(call.error?.code).toBe("ECONNABORTED");
    expect(notify.error).toHaveBeenCalledWith(AUTH_MESSAGES.NETWORK);
    expect(store.getState().auth.user?.id).toBe("driver-1");
  });

  it("can be set for one call", async () => {
    serve(silence);
    const call = watch(api.post("/upload", {}, { timeout: 120_000 }));
    await pass(119_999);
    expect(call.done).toBe(false);
    await pass(1);
    expect(call.done).toBe(true);
  });

  it("stays at 130 seconds for a message to the assistant, also after the session is renewed", async () => {
    serve((config) => {
      if (config.url?.endsWith("/refresh")) return answer(config, 200, { data: { user: driver } });
      return asked.length === 1 ? answer(config, 401) : silence(config);
    });
    const call = watch(askAssistant("c1", { clientMessageId: "m-1", text: "hello", inputMode: "text", context: { selectedStationId: null } }));

    await pass(MESSAGE_TIMEOUT_MS - 1);
    expect(call.done).toBe(false);
    await pass(1);

    expect(call.done).toBe(true);
    expect(asked.map((c) => c.timeout)).toEqual([130_000, REQUEST_TIMEOUT_MS, 130_000]);
  });

  it("ends a session refresh that gets no answer, for everyone waiting on it, without signing out", async () => {
    store.dispatch(setCredentials({ user: driver }));
    serve((config) => (config.url?.endsWith("/refresh") ? silence(config) : answer(config, 401)));
    const first = watch(api.get("/bookings"));
    const second = watch(api.get("/wallet"));

    await pass(REQUEST_TIMEOUT_MS);

    expect([first.error?.code, second.error?.code]).toEqual(["ECONNABORTED", "ECONNABORTED"]);
    expect(asked.filter((c) => c.url?.endsWith("/refresh"))).toHaveLength(1);
    expect(store.getState().auth.user?.id).toBe("driver-1");

    // The one that gave up is not waited on again.
    watch(api.get("/bookings"));
    await pass(0);
    expect(asked.filter((c) => c.url?.endsWith("/refresh"))).toHaveLength(2);
  });

  it("frees the chat box when a send gets no answer, and sends the same message id again", async () => {
    store.dispatch(setCredentials({ user: driver }));
    const conversation = { id: "c1", kind: "booking", sessionId: "b1", role: "driver", title: "Kochi Central", stationName: "Kochi Central", unread: 0 };
    serve((config) => {
      if (config.method === "post") return silence(config);
      return answer(config, 200, { data: { conversation, messages: [], hasMore: false, open: true } });
    });
    render(
      <Provider store={store}>
        <MessageThread id="c1" onChange={() => {}} />
      </Provider>,
    );
    await pass(0);
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "On my way" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await pass(0);
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();

    await pass(REQUEST_TIMEOUT_MS);
    expect(screen.getByRole("button", { name: /send/i })).toBeEnabled();
    expect(box).toHaveValue("On my way");
    expect(store.getState().auth.user?.id).toBe("driver-1");

    fireEvent.keyDown(box, { key: "Enter" });
    await pass(0);
    const sent = asked.filter((c) => c.method === "post").map((c) => JSON.parse(c.data as string).clientMessageId);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
  });

  it("is applied by the real request, against a server that accepts and stays silent", async () => {
    vi.useRealTimers();
    const server = createServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      await expect(api.get(url, { timeout: 200, quiet: true })).rejects.toMatchObject({ code: "ECONNABORTED" });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
