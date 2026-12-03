import { Button } from "../ui/button";
import { ThemeToggle } from "../../theme/ThemeToggle";
import { BatteryCharging, LogOut } from "lucide-react";
import { Link, Outlet, useNavigate } from "react-router";
import { APP_ROUTES } from "../../constants/appRoutes";
import { useAppDispatch, useAppSelector } from "../../hooks/reduxHooks";
import { userLoggedOut } from "../../redux/authSlice";
import { logOut } from "../../services/auth.service";

/** Header and page frame for the signed-in and public pages. */
export default function MainLayout() {
  const user = useAppSelector((s) => s.auth.user);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      await logOut();
    } finally {
      // Even if the call fails, this browser must stop acting signed in.
      dispatch(userLoggedOut());
      navigate(APP_ROUTES.PUBLIC.LOGIN, { replace: true });
    }
  };

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4">
        <Link to={APP_ROUTES.PUBLIC.HOME} className="focus-ring flex min-h-11 items-center gap-2 rounded-lg font-medium tracking-tight">
          <BatteryCharging className="size-5" aria-hidden /> EV Spot
        </Link>
        <div className="flex items-center gap-2">
          {user ? (
            <Button variant="ghost" size="sm" leftIcon={<LogOut className="size-4" />} onClick={handleLogout}>
              Log out
            </Button>
          ) : (
            <Link
              to={APP_ROUTES.PUBLIC.LOGIN}
              className="focus-ring inline-flex min-h-9 items-center rounded-full bg-ink px-3.5 text-sm font-medium text-bg hover:opacity-90"
            >
              Log in
            </Link>
          )}
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl px-5 py-10">
        <Outlet />
      </main>
    </div>
  );
}
