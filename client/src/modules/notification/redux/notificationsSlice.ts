import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { UserNotification } from "../services/notification.service";

interface NotificationsState {
  items: UserNotification[];
  unreadCount: number;
  /** False until the first fetch finishes, so the UI can tell "loading" from "none". */
  loaded: boolean;
}

const initialState: NotificationsState = { items: [], unreadCount: 0, loaded: false };

const slice = createSlice({
  name: "notifications",
  initialState,
  reducers: {
    setNotifications: (state, a: PayloadAction<{ notifications: UserNotification[]; unreadCount: number }>) => {
      state.items = a.payload.notifications;
      state.unreadCount = a.payload.unreadCount;
      state.loaded = true;
    },
    /** Applied at once when the user taps; the server call follows. */
    markReadLocal: (state, a: PayloadAction<string>) => {
      const n = state.items.find((i) => i.id === a.payload);
      if (n && !n.read) {
        n.read = true;
        state.unreadCount = Math.max(0, state.unreadCount - 1);
      }
    },
    markAllReadLocal: (state) => {
      state.items.forEach((i) => (i.read = true));
      state.unreadCount = 0;
    },
    resetNotifications: () => initialState,
  },
});

export const { setNotifications, markReadLocal, markAllReadLocal, resetNotifications } = slice.actions;
export default slice.reducer;
