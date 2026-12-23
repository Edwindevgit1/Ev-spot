/** User module: the signed-in person's own account (profile, passwords, sidebar, avatar, role labels). Sign-in itself is the auth module. */
export { default as Profile } from "./pages/Profile";
export { ChangePasswordCard } from "./components/ChangePasswordCard";
export { SetPasswordCard } from "./components/SetPasswordCard";
export { UserAvatar } from "./components/UserAvatar";
export { UserSidebar } from "./components/UserSidebar";
export { ROLE_LABEL } from "./constants/roles";
