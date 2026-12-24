import { configureStore } from "@reduxjs/toolkit";
import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it } from "vitest";
import authReducer, { setCredentials, userLoggedOut } from "../redux/authSlice";
import type { AuthUser, Role } from "../types/auth.types";
import AdminRoute from "./AdminRoute";
import OwnerRoute from "./OwnerRoute";
import ProtectedRoute from "./ProtectedRoute";
import PublicRoute from "./PublicRoute";

/** Shows which page we ended up on, and where it would send us back to after signing in. */
function Landing({ name }: { name: string }) {
  const state = useLocation().state as { from?: string } | null;
  return <p>{`${name}${state?.from ? ` (return to ${state.from})` : ""}`}</p>;
}

/** The app's guard layout in miniature: protected driver/owner pages, owner-only pages, and the admin area. */
function renderAt(path: string, role?: Role, options: { loggedOut?: boolean } = {}) {
  const store = configureStore({ reducer: { auth: authReducer } });
  if (role) {
    const user: AuthUser = { id: "64b7f0c2a1b2c3d4e5f6a7b8", name: "Test", email: "t@example.test", role, hasPassword: true };
    store.dispatch(setCredentials({ user }));
  }
  if (options.loggedOut) store.dispatch(userLoggedOut());
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<Landing name="Home" />} />
          <Route path="/login" element={<Landing name="Login" />} />
          <Route element={<PublicRoute />}>
            <Route path="/signup" element={<Landing name="Sign up" />} />
            <Route path="/verify-email" element={<Landing name="Enter the code" />} />
            <Route path="/reset-password" element={<Landing name="New password" />} />
          </Route>
          <Route path="/admin/login" element={<Landing name="Admin login" />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/profile/bookings" element={<Landing name="My bookings" />} />
            <Route element={<OwnerRoute />}>
              <Route path="/owner/wallet" element={<Landing name="Owner wallet" />} />
            </Route>
          </Route>
          <Route element={<AdminRoute />}>
            <Route path="/admin/users" element={<Landing name="Admin users" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

describe("route guards: who sees which page", () => {
  it("sends a signed-out visitor to login, remembering the page to come back to", () => {
    renderAt("/profile/bookings?tab=past");
    expect(screen.getByText("Login (return to /profile/bookings?tab=past)")).toBeInTheDocument();
  });

  it("does not remember the page after an explicit log out", () => {
    renderAt("/profile/bookings", undefined, { loggedOut: true });
    expect(screen.getByText("Login")).toBeInTheDocument();
  });

  it.each([
    ["/signup", "Sign up"],
    ["/verify-email", "Enter the code"],
    ["/reset-password", "New password"],
  ])("keeps %s open to someone already signed in, so they can finish with another account", (path, name) => {
    renderAt(path, "user");
    expect(screen.getByText(name)).toBeInTheDocument();
  });

  it("lets a signed-in driver into their own pages", () => {
    renderAt("/profile/bookings", "user");
    expect(screen.getByText("My bookings")).toBeInTheDocument();
  });

  it("lets only station owners into owner pages; a driver is sent home", () => {
    renderAt("/owner/wallet", "owner");
    expect(screen.getByText("Owner wallet")).toBeInTheDocument();
  });

  it.each(["user", "admin"] as const)("sends a %s away from owner pages", (role) => {
    renderAt("/owner/wallet", role);
    expect(screen.getByText("Home")).toBeInTheDocument();
    expect(screen.queryByText("Owner wallet")).not.toBeInTheDocument();
  });

  it("lets an admin into the admin area", () => {
    renderAt("/admin/users", "admin");
    expect(screen.getByText("Admin users")).toBeInTheDocument();
  });

  it.each(["user", "owner"] as const)("sends a %s to the admin sign-in page instead of the admin area", (role) => {
    renderAt("/admin/users", role);
    expect(screen.getByText("Admin login (return to /admin/users)")).toBeInTheDocument();
    expect(screen.queryByText("Admin users")).not.toBeInTheDocument();
  });
});
