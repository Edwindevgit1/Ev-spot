import { Button } from "../ui/button";
import { ThemeToggle } from "../../theme/ThemeToggle";
import { LogOut, ShieldCheck } from "lucide-react";
import { Outlet, useNavigate } from "react-router";
import { APP_ROUTES } from "../../constants/appRoutes";
import { useAppDispatch, useAppSelector } from "../../hooks/reduxHooks";
import { userLoggedOut } from "../../redux/authSlice";
import { logOut } from "../../services/auth.service";

/** Header and page frame for every admin page (under /admin). A sidebar will join it when there are pages to list. */
export default function AdminLayout() {
  const user = useAppSelector((s) => s.auth.user);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  const handleLogout = async () => {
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
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4">
        <span className="flex items-center gap-2 font-medium tracking-tight">
          <ShieldCheck className="size-5" aria-hidden /> EV Spot Admin
        </span>
        <div className="flex items-center gap-2">
          {user && <span className="hidden text-sm text-ink-secondary sm:inline">{user.name}</span>}
          <Button variant="ghost" size="sm" leftIcon={<LogOut className="size-4" />} onClick={handleLogout}>
            Log out
          </Button>
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl px-5 py-10">
        <Outlet />
      </main>
    </div>
  );
}
