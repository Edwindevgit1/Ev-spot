import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getMe } = vi.hoisted(() => ({ getMe: vi.fn() }));
vi.mock("../services/auth.service", () => ({ getMe }));

import AuthInitializer from "./AuthInitializer";
import { store } from "../../../redux/store";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AuthInitializer", () => {
  it("waits and asks again while the server cannot answer, instead of treating it as signed out", async () => {
    vi.useFakeTimers();
    const config = {} as InternalAxiosRequestConfig;
    getMe.mockRejectedValueOnce(new AxiosError("down", "ERR", config, undefined, { config, status: 502, statusText: "", headers: {}, data: {} }));
    getMe.mockResolvedValue({ id: "driver-1", role: "user", name: "Asha" });

    render(
      <Provider store={store}>
        <AuthInitializer>
          <p>the app</p>
        </AuthInitializer>
      </Provider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByText("the app")).not.toBeInTheDocument();
    expect(screen.getByText(/Trying again/)).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByText("the app")).toBeInTheDocument();
    expect(store.getState().auth.user?.id).toBe("driver-1");
  });
});
