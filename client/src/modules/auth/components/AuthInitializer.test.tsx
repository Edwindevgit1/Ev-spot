import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getMe } = vi.hoisted(() => ({ getMe: vi.fn() }));
vi.mock("../services/auth.service", () => ({ getMe }));

import AuthInitializer from "./AuthInitializer";
import { userLoggedOut } from "../../../redux/authSlice";
import { store } from "../../../redux/store";
import type { AuthUser } from "../../../types/auth.types";
import { rememberSessionAccount, saveAccount } from "../../../utils/sessionRole";

const unavailable = () => {
  const config = {} as InternalAxiosRequestConfig;
  return new AxiosError("down", "ERR", config, undefined, { config, status: 502, statusText: "", headers: {}, data: {} });
};
const driver = { id: "driver-1", role: "user", name: "Asha" } as unknown as AuthUser;
const show = () =>
  render(
    <Provider store={store}>
      <AuthInitializer>
        <p>the app</p>
      </AuthInitializer>
    </Provider>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  getMe.mockReset();
  store.dispatch(userLoggedOut());
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AuthInitializer while the server cannot answer", () => {
  it("shows the app with the saved account at once, and keeps asking", async () => {
    rememberSessionAccount(driver);
    saveAccount(driver);
    getMe.mockRejectedValueOnce(unavailable());
    getMe.mockResolvedValue({ ...driver, name: "Asha K" });

    show();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("the app")).toBeInTheDocument();
    expect(store.getState().auth.user?.name).toBe("Asha");

    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(store.getState().auth.user?.name).toBe("Asha K");
  });

  it("does not sign the person back in after they log out while it is waiting", async () => {
    rememberSessionAccount(driver);
    saveAccount(driver);
    getMe.mockRejectedValueOnce(unavailable());
    getMe.mockResolvedValue(driver);

    show();
    await act(() => vi.advanceTimersByTimeAsync(0));
    act(() => void store.dispatch(userLoggedOut()));
    await act(() => vi.advanceTimersByTimeAsync(3_000));

    expect(store.getState().auth.user).toBeNull();
    expect(getMe).toHaveBeenCalledTimes(1);
  });
});
