import { configureStore } from "@reduxjs/toolkit";
import notificationsReducer from "../modules/notification/redux/notificationsSlice";
import authReducer from "./authSlice";
import type { AuthUser } from "../types/auth.types";
import { rememberOpenChat } from "../modules/agent/lib/openChat";

import { forgetAccount, forgetSessionAccount, rememberSessionAccount, saveAccount } from "../utils/sessionRole";

export const store = configureStore({
  reducer: {
    auth: authReducer,
    notifications: notificationsReducer,
  },
});

// Whenever someone signs in on this tab, remember which account it is for the session header. Whenever nobody is (logged
// out, blocked, or the session ran out), forget the open assistant chat: the next sign-in starts a new one.
let lastUser: AuthUser | null = null;
store.subscribe(() => {
  const { user, initialized } = store.getState().auth;
  if (initialized && !user) rememberOpenChat(null);
  if (user && user.id !== lastUser?.id) rememberSessionAccount(user);
  if (user && user !== lastUser) saveAccount(user);
  if (!user && lastUser) {
    forgetSessionAccount(lastUser.id);
    forgetAccount(lastUser);
  }
  lastUser = user;
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
