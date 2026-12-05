/** User module: the signed-in person's own account (profile, notifications, sidebar, avatar, role labels). Sign-in itself lives in the auth pages. */
export { default as Profile } from "./pages/Profile";
export { default as Notifications } from "./pages/Notifications";
export { ChangePasswordCard } from "./components/ChangePasswordCard";
export { SetPasswordCard } from "./components/SetPasswordCard";
export { UserAvatar } from "./components/UserAvatar";
export { UserSidebar } from "./components/UserSidebar";
export { NotificationPanel } from "./components/NotificationPanel";
export { useNotifications, useNotificationsSync } from "./hooks/useNotifications";
export { ROLE_LABEL } from "./constants/roles";
