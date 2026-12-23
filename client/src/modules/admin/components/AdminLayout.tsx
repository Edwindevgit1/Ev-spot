import { useState } from "react";
import { Outlet, useNavigate } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { useAppDispatch, useAppSelector } from "../../../hooks/reduxHooks";
import { userLoggedOut } from "../../../redux/authSlice";
import { logOut } from "../../auth/services/auth.service";
import { ADMIN_SIDEBAR_WIDTH, AdminSidebar } from "./AdminSidebar";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";

/** Page frame for every admin page (under /admin): a full-height sidebar down the left edge and the page beside it. */
export default function AdminLayout() {
  const user = useAppSelector((s) => s.auth.user);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logOut();
    } finally {
      // Even if the call fails, this browser must stop acting signed in.
      dispatch(userLoggedOut());
      navigate(APP_ROUTES.ADMIN.LOGIN, { replace: true });
    }
  };

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <AdminSidebar name={user?.name ?? ""} email={user?.email ?? ""} onLogout={() => setConfirmOpen(true)} />
      <div className={ADMIN_SIDEBAR_WIDTH}>
        <main id="main" className="mx-auto max-w-5xl px-5 pb-12 pt-20 sm:px-8 md:pt-12 md:pb-16">
          <Outlet />
        </main>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Log out?"
        description="You will need to log in again to use the admin area."
        confirmLabel="Yes, log out"
        busy={loggingOut}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleLogout}
      />
    </div>
  );
}
