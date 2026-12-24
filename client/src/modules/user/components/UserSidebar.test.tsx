import { configureStore } from "@reduxjs/toolkit";
import { act, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import authReducer, { setCredentials } from "../../../redux/authSlice";
import type { Role } from "../../../types/auth.types";
import { announcePlanChanged } from "../../subscription/planEvents";
import { UserSidebar } from "./UserSidebar";

const current = vi.hoisted(() => vi.fn());
vi.mock("../../subscription/services/subscription.service", () => ({ getCurrentSubscription: current }));
vi.mock("../../notification/hooks/useNotifications", () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
vi.mock("../../booking/hooks/usePendingBookingCount", () => ({ usePendingBookingCount: () => 0 }));
vi.mock("../../walkin/hooks/usePendingWalkInCount", () => ({ usePendingWalkInCount: () => 0 }));
vi.mock("../../chat/hooks/useUnreadMessageCount", () => ({ useUnreadMessageCount: () => 0 }));
vi.mock("../../../theme/ThemeContext", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));

const plan = (live: boolean) => ({ access: { showOnMap: live } });

function renderAs(role: Role) {
  const store = configureStore({ reducer: { auth: authReducer } });
  store.dispatch(setCredentials({ user: { id: "64b7f0c2a1b2c3d4e5f6a7b8", name: "Test", email: "t@example.test", role, hasPassword: true } }));
  render(
    <Provider store={store}>
      <MemoryRouter>
        <UserSidebar />
      </MemoryRouter>
    </Provider>,
  );
}

describe("the dot on Subscription", () => {
  beforeEach(() => current.mockReset());

  it("is shown to an owner without a plan, and goes when one is bought", async () => {
    current.mockResolvedValue(plan(false));
    renderAs("owner");
    expect(await screen.findByRole("link", { name: "Subscription, no active plan" })).toBeInTheDocument();
    expect(screen.getByTestId("plan-dot")).toBeInTheDocument();

    current.mockResolvedValue(plan(true));
    act(() => announcePlanChanged());
    await waitFor(() => expect(screen.queryByTestId("plan-dot")).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Subscription" })).toBeInTheDocument();
  });

  it("is not shown to an owner with a plan", async () => {
    current.mockResolvedValue(plan(true));
    renderAs("owner");
    await waitFor(() => expect(current).toHaveBeenCalled());
    expect(screen.queryByTestId("plan-dot")).not.toBeInTheDocument();
  });

  it("is not asked about for a driver", () => {
    renderAs("user");
    expect(current).not.toHaveBeenCalled();
  });
});
