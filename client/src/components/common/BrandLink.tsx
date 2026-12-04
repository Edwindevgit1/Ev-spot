import { BatteryCharging } from "lucide-react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../constants/appRoutes";
import { cn } from "../../lib/utils";

/** The EV Spot mark and name: a forest tile with a cream charging icon, linking to the home page. */
export function BrandLink({ className }: { className?: string }) {
  return (
    <Link
      to={APP_ROUTES.PUBLIC.HOME}
      className={cn("focus-ring flex min-h-11 items-center gap-2.5 rounded-lg pr-1 font-semibold tracking-tight", className)}
    >
      <span className="grid size-8 place-items-center rounded-lg bg-primary text-on-primary" aria-hidden>
        <BatteryCharging className="size-4" />
      </span>
      <span>EV Spot</span>
    </Link>
  );
}
