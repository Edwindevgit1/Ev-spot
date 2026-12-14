import { BookOpen, CircleDollarSign, MapPin, Store, Users, Zap, type LucideIcon } from "lucide-react";
import { Card } from "../../../../components/ui/card";
import { formatRupees } from "../../../wallet/services/wallet.service";
import type { AdminDashboard } from "../../types/dashboard.types";
import { formatCount } from "./format";

interface Tile {
  Icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
}

/** The six headline figures. Each is read from the records, and no percentage is shown without a reliable earlier figure. */
export function MetricCards({ data }: { data: AdminDashboard }) {
  const m = data.metrics;
  const tiles: Tile[] = [
    { Icon: Users, label: "Total users", value: formatCount(m.totalUsers), detail: `${formatCount(m.newUsersLast7Days)} joined in the last 7 days` },
    { Icon: Store, label: "Total owners", value: formatCount(m.totalOwners), detail: "Registered station owners" },
    { Icon: MapPin, label: "Total stations", value: formatCount(m.approvedStations), detail: "Approved charging stations" },
    { Icon: BookOpen, label: "Total bookings", value: formatCount(m.totalBookings), detail: "All bookings, every status" },
    { Icon: CircleDollarSign, label: "Platform revenue", value: formatRupees(data.revenue.platformRevenuePaise), detail: "Real subscription and commission only" },
    { Icon: Zap, label: "Active charging sessions", value: formatCount(m.activeChargingSessions), detail: "Bookings and walk-ins charging now" },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {tiles.map(({ Icon, label, value, detail }) => (
        <Card key={label} className="!p-5">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-primary text-on-primary" aria-hidden>
              <Icon className="size-4" />
            </span>
            <span className="text-sm text-ink-secondary">{label}</span>
          </div>
          <p className="mt-4 text-2xl font-semibold tabular-nums">{value}</p>
          <p className="mt-1 text-xs text-ink-muted">{detail}</p>
        </Card>
      ))}
    </div>
  );
}
