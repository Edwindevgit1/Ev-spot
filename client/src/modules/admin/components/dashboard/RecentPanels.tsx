import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { Card } from "../../../../components/ui/card";
import { APP_ROUTES } from "../../../../constants/appRoutes";
import { formatRupees } from "../../../wallet/services/wallet.service";
import type { AdminDashboard } from "../../types/dashboard.types";
import { formatWhen } from "./format";

const ROLE_LABEL = { user: "Driver", owner: "Station owner" } as const;
const STATUS_LABEL = (s: string) => s.replace(/_/g, " ");

function Section({ title, viewAll, children }: { title: string; viewAll?: { to: string; label: string }; children: React.ReactNode }) {
  return (
    <Card className="grid content-start gap-3 !p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">{title}</h3>
        {viewAll && (
          <Link to={viewAll.to} className="focus-ring inline-flex items-center gap-1 rounded-md text-xs font-semibold text-ink-secondary hover:text-ink">
            {viewAll.label} <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </div>
      {children}
    </Card>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-6 text-center text-sm text-ink-secondary">{children}</p>;

/** The four recent lists. Each one links to the admin page that manages it, where there is one. */
export function RecentPanels({ data }: { data: AdminDashboard }) {
  const r = data.recent;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Section title="Recent bookings">
        {r.bookings.length === 0 ? (
          <Empty>No bookings yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {r.bookings.map((b) => (
              <li key={b.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{b.stationName}</p>
                  <p className="truncate text-xs text-ink-muted">
                    {b.driverName ?? "Unknown driver"} · {b.carLabel}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm tabular-nums">{formatRupees(b.amountPaise)}</p>
                  <p className="text-xs capitalize text-ink-muted">{STATUS_LABEL(b.status)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Recently registered users" viewAll={{ to: APP_ROUTES.ADMIN.USERS, label: "View all" }}>
        {r.users.length === 0 ? (
          <Empty>No one has registered yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {r.users.map((u) => (
              <li key={u.id}>
                <Link to={APP_ROUTES.ADMIN.USER_DETAIL.replace(":id", u.id)} className="focus-ring flex items-center justify-between gap-3 rounded-md py-3 hover:bg-surface-hover">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{u.name}</span>
                    <span className="block text-xs text-ink-muted">{ROLE_LABEL[u.role]}</span>
                  </span>
                  <span className="shrink-0 text-xs text-ink-muted">{formatWhen(u.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Pending station approvals" viewAll={{ to: APP_ROUTES.ADMIN.STATIONS, label: "View all" }}>
        {r.pendingStations.length === 0 ? (
          <Empty>No stations are waiting for approval.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {r.pendingStations.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className="truncate text-xs text-ink-muted">
                    {s.code} · {s.ownerName ?? "Unknown owner"}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-ink-muted">Since {formatWhen(s.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Recent platform activity" viewAll={{ to: APP_ROUTES.ADMIN.SUBSCRIPTIONS, label: "View all" }}>
        {r.activities.length === 0 ? (
          <Empty>Nothing has happened on the platform yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {r.activities.map((a, i) => (
              <li key={`${a.kind}-${a.at}-${i}`} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{a.title}</p>
                  <p className="truncate text-xs text-ink-muted">
                    {[a.detail, a.mode === "simulated" ? "Simulated" : a.mode === "live" ? "Real" : a.amountPaise !== null ? "Unclassified" : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  {a.amountPaise !== null && <p className="text-sm tabular-nums">{formatRupees(a.amountPaise)}</p>}
                  <p className="text-xs text-ink-muted">{formatWhen(a.at)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
