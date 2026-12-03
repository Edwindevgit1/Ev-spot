import { ThemeToggle } from "../../theme/ThemeToggle";
import { BatteryCharging, Info } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../constants/appRoutes";

/** Page frame around the EasyUI Login and Sign Up cards. */
export default function AuthLayout({ children, notice }: { children: ReactNode; notice?: string | null }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <header className="flex items-center justify-between px-5 py-3">
        <Link to={APP_ROUTES.PUBLIC.HOME} className="focus-ring flex min-h-11 items-center gap-2 rounded-lg font-medium tracking-tight">
          <BatteryCharging className="size-5" aria-hidden /> EV Spot
        </Link>
        <ThemeToggle />
      </header>
      <main id="main" className="grid flex-1 place-items-start px-4 pb-6 pt-2 sm:place-items-center sm:py-4">
        <div className="w-full max-w-md">
          {notice && (
            <p role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-line bg-surface-raised p-3 text-sm text-ink-secondary">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {notice}
            </p>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}
