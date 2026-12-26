import { configureStore } from "@reduxjs/toolkit";
import notificationsReducer from "../modules/notification/redux/notificationsSlice";
import authReducer from "./authSlice";
import { rememberOpenChat } from "../modules/agent/lib/openChat";

import { forgetSessionAccount, rememberSessionAccount } from "../utils/sessionRole";

export const store = configureStore({
  reducer: {
    auth: authReducer,
    notifications: notificationsReducer,
  },
});

// Whenever someone signs in on this tab, remember which account it is for the session header. Whenever nobody is (logged
// out, blocked, or the session ran out), forget the open assistant chat: the next sign-in starts a new one.
let lastUserId: string | null = null;
store.subscribe(() => {
  const { user, initialized } = store.getState().auth;
  if (initialized && !user) rememberOpenChat(null);
  if (user && user.id !== lastUserId) rememberSessionAccount(user);
  if (!user && lastUserId) forgetSessionAccount(lastUserId);
  lastUserId = user?.id ?? null;
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
