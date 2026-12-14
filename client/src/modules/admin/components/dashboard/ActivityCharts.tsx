import { useState } from "react";
import { Card } from "../../../../components/ui/card";
import { cn } from "../../../../lib/utils";
import { formatRupees } from "../../../wallet/services/wallet.service";
import type { AdminDashboard, DashboardPeriod, DashboardSeriesPoint } from "../../types/dashboard.types";
import { bucketLabel, formatCount, PERIOD_NAME } from "./format";

const PERIODS: { value: DashboardPeriod; label: string }[] = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
];

interface Part {
  name: string;
  value: number;
  color: string;
}

/** Bars side by side, each split into its parts, with a label under every few bars so they stay readable. */
function StackedBars({
  points,
  period,
  legend,
  format,
  ariaLabel,
}: {
  points: { start: string; parts: Part[] }[];
  period: DashboardPeriod;
  legend: { name: string; color: string }[];
  format: (n: number) => string;
  ariaLabel: string;
}) {
  const totals = points.map((p) => p.parts.reduce((t, x) => t + x.value, 0));
  const max = Math.max(1, ...totals);
  const every = Math.ceil(points.length / 6);
  return (
    <div>
      <svg viewBox={`0 0 ${points.length * 10} 100`} preserveAspectRatio="none" className="h-48 w-full" role="img" aria-label={ariaLabel}>
        {points.map((p, i) => {
          let y = 100;
          return p.parts.map((part) => {
            const h = (part.value / max) * 96;
            y -= h;
            return (
              <rect key={`${p.start}-${part.name}`} x={i * 10 + 1.5} y={y} width={7} height={h} style={{ fill: part.color }}>
                <title>{`${bucketLabel(p.start, period)}: ${part.name} ${format(part.value)}`}</title>
              </rect>
            );
          });
        })}
      </svg>
      <div className="mt-2 grid text-[10px] text-ink-muted" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
        {points.map((p, i) => (
          <span key={p.start} className="truncate text-center">
            {i % every === 0 ? bucketLabel(p.start, period) : ""}
          </span>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-4 text-xs text-ink-secondary">
        {legend.map((part) => (
          <li key={part.name} className="flex items-center gap-2">
            <span className="size-2.5 rounded-sm" style={{ background: part.color }} aria-hidden />
            {part.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PeriodSwitch({ value, onChange }: { value: DashboardPeriod; onChange: (p: DashboardPeriod) => void }) {
  return (
    <div role="group" aria-label="Period" className="inline-flex gap-1 rounded-full border border-line p-0.5">
      {PERIODS.map((p) => (
        <button
          key={p.value}
          type="button"
          aria-pressed={value === p.value}
          onClick={() => onChange(p.value)}
          className={cn("focus-ring rounded-full px-3 py-1 text-xs font-semibold transition-colors", value === p.value ? "bg-primary text-on-primary" : "text-ink-secondary hover:bg-surface-hover")}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

const sum = (points: DashboardSeriesPoint[], pick: (p: DashboardSeriesPoint) => number) => points.reduce((t, p) => t + pick(p), 0);

/** Booking trends. Its own period switch: changing it does not change the revenue chart. */
function BookingActivityCard({ data }: { data: AdminDashboard }) {
  const [period, setPeriod] = useState<DashboardPeriod>("day");
  const series = data.activity[period];
  const bookingsTotal = sum(series, (p) => p.bookings);
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Booking activity</h3>
          <p className="text-xs text-ink-muted">
            {formatCount(bookingsTotal)} bookings in {PERIOD_NAME[period]}
          </p>
        </div>
        <PeriodSwitch value={period} onChange={setPeriod} />
      </div>
      {bookingsTotal === 0 ? (
        <p className="py-16 text-center text-sm text-ink-secondary">No bookings in {PERIOD_NAME[period]} yet.</p>
      ) : (
        <StackedBars
          points={series.map((p) => ({ start: p.start, parts: [{ name: "Bookings", value: p.bookings, color: "var(--sage)" }] }))}
          period={period}
          legend={[{ name: "Bookings", color: "var(--sage)" }]}
          format={formatCount}
          ariaLabel={`Bookings per ${period}, ${PERIOD_NAME[period]}`}
        />
      )}
    </Card>
  );
}

/** Real platform revenue trends, split by source. Its own period switch, independent of the booking chart. */
function PlatformRevenueCard({ data }: { data: AdminDashboard }) {
  const [period, setPeriod] = useState<DashboardPeriod>("day");
  const series = data.activity[period];
  const subscriptionTotal = sum(series, (p) => p.subscriptionRevenuePaise);
  const commissionTotal = sum(series, (p) => p.commissionRevenuePaise);
  const total = subscriptionTotal + commissionTotal;
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Platform revenue</h3>
          <p className="text-xs text-ink-muted">
            {formatRupees(total)} real revenue in {PERIOD_NAME[period]}
          </p>
        </div>
        <PeriodSwitch value={period} onChange={setPeriod} />
      </div>
      {total === 0 ? (
        <p className="py-16 text-center text-sm text-ink-secondary">No real platform revenue in {PERIOD_NAME[period]} yet.</p>
      ) : (
        <StackedBars
          points={series.map((p) => ({
            start: p.start,
            parts: [
              { name: "Subscription revenue", value: p.subscriptionRevenuePaise, color: "var(--forest)" },
              { name: "Commission revenue", value: p.commissionRevenuePaise, color: "var(--status-busy)" },
            ],
          }))}
          period={period}
          legend={[
            { name: "Subscription revenue", color: "var(--forest)" },
            { name: "Commission revenue", color: "var(--status-busy)" },
          ]}
          format={formatRupees}
          ariaLabel={`Real platform revenue per ${period}, ${PERIOD_NAME[period]}`}
        />
      )}
      <p className="text-xs text-ink-muted">Only real money is charted. Simulated and unclassified amounts are not revenue and are not shown here.</p>
    </Card>
  );
}

/** The two analytics charts. Each has its own Daily / Weekly / Monthly switch. */
export function ActivityCharts({ data }: { data: AdminDashboard }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <BookingActivityCard data={data} />
      <PlatformRevenueCard data={data} />
    </div>
  );
}
