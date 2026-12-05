import { configureStore } from "@reduxjs/toolkit";
import notificationsReducer from "../modules/user/redux/notificationsSlice";
import authReducer from "./authSlice";

import { rememberSessionRole } from "../utils/sessionRole";

export const store = configureStore({
  reducer: {
    auth: authReducer,
    notifications: notificationsReducer,
  },
});

// Whenever someone signs in on this tab, remember their role for the session header.
let lastUserId: string | null = null;
store.subscribe(() => {
  const user = store.getState().auth.user;
  if (user && user.id !== lastUserId) rememberSessionRole(user.role);
  lastUserId = user?.id ?? null;
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
