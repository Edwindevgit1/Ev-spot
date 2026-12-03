import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AuthUser } from "../types/auth.types";

/*
 * Only the user lives here. Tokens are httpOnly cookies the browser manages,
 * so no script (including this store) can ever read or leak them.
 */
interface AuthState {
  user: AuthUser | null;
  /** False until the first session check finishes, so pages don't flash the wrong screen. */
  initialized: boolean;
  /**
   * True from an explicit "Log out" until the login page has mounted. Route guards use it to avoid
   * remembering the page you just left as the place to return to after the next login.
   */
  loggedOut: boolean;
}

const initialState: AuthState = { user: null, initialized: false, loggedOut: false };

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    /** After a successful sign-up, login or session restore. */
    setCredentials: (state, action: PayloadAction<{ user: AuthUser }>) => {
      state.user = action.payload.user;
      state.initialized = true;
      state.loggedOut = false;
    },
    /** The session ended on its own (refresh failed). Guards remember the page so login can return to it. */
    clearCredentials: (state) => {
      state.user = null;
      state.initialized = true;
    },
    /** The person chose to log out. */
    userLoggedOut: (state) => {
      state.user = null;
      state.initialized = true;
      state.loggedOut = true;
    },
    /** The login page has mounted, so the explicit-logout redirect is over. */
    acknowledgeLogout: (state) => {
      state.loggedOut = false;
    },
    /** The first session check finished without a session. */
    setInitialized: (state) => {
      state.initialized = true;
    },
  },
});

export const { setCredentials, clearCredentials, userLoggedOut, acknowledgeLogout, setInitialized } = authSlice.actions;
export default authSlice.reducer;
