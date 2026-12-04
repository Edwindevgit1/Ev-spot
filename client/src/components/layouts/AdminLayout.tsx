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
      <header className="nav-pill sticky top-3 z-20 mx-3 mt-3 flex items-center justify-between gap-3 py-1.5 pl-3 pr-1.5 sm:mx-auto sm:max-w-5xl">
        <span className="flex items-center gap-2.5 font-semibold tracking-tight">
          <span className="grid size-8 place-items-center rounded-lg bg-primary text-on-primary" aria-hidden>
            <ShieldCheck className="size-4" />
          </span>
          EV Spot Admin
        </span>
        <div className="flex items-center gap-2">
          {user && <span className="hidden text-sm text-ink-secondary sm:inline">{user.name}</span>}
          <Button variant="ghost" size="sm" leftIcon={<LogOut className="size-4" />} onClick={handleLogout}>
            Log out
          </Button>
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
        <Outlet />
      </main>
    </div>
  );
}
