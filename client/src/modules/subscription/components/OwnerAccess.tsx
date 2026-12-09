import { Check, Lock } from "lucide-react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import type { OwnerAccess } from "../services/subscription.service";

export function RestrictedBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-ink-secondary", className)}>
      <Lock className="size-3.5" aria-hidden />
      Restricted
    </span>
  );
}

/** Explains a restriction and points to the plans that lift it. */
export function RestrictedNotice({ message }: { message: string }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <div className="grid gap-1.5">
        <RestrictedBadge className="justify-self-start" />
        <p className="text-sm text-ink-secondary">{message}</p>
      </div>
      <Link to={APP_ROUTES.USER.OWNER_SUBSCRIPTION} className={buttonVariants({ variant: "outline", size: "sm" })}>
        View plans
      </Link>
    </Card>
  );
}

const ROWS: { key: keyof OwnerAccess; label: string }[] = [
  { key: "receiveBookings", label: "Receive charging bookings" },
  { key: "startSessions", label: "Start charging sessions" },
  { key: "receivePayouts", label: "Receive payouts" },
  { key: "showOnMap", label: "Show your stations on the map" },
];

/** The four things a subscription switches on, each shown as allowed or restricted. */
export function OwnerAccessCard({ access }: { access: OwnerAccess | null }) {
  if (!access) return null;
  const restricted = !access.showOnMap;
  return (
    <Card className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-lg font-semibold">Your access</p>
        <p className="text-sm text-ink-secondary">
          {restricted ? "Choose a plan below to switch these on. Until then your stations are hidden from drivers." : "Your subscription is active, so everything below is on."}
        </p>
      </div>
      <ul className="grid divide-y divide-line">
        {ROWS.map(({ key, label }) => (
          <li key={key} className="flex items-center justify-between gap-4 py-2.5">
            <span className="text-sm">{label}</span>
            {access[key] ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-available-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-available)]">
                <Check className="size-3.5" aria-hidden />
                Allowed
              </span>
            ) : (
              <RestrictedBadge />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
