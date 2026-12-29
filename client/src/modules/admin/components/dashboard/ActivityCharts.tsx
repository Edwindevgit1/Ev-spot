import { useState } from "react";
import { BarChart } from "../../../../components/ui/bar-chart";
import { Card } from "../../../../components/ui/card";
import { cn } from "../../../../lib/utils";
import { formatRupees } from "../../../../utils/money";
import type { AdminDashboard, DashboardPeriod, DashboardSeriesPoint } from "../../types/dashboard.types";
import { bucketLabel, formatCount, PERIOD_NAME } from "./format";

const PERIODS: { value: DashboardPeriod; label: string }[] = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
];

const BOOKING_SERIES = [{ name: "Bookings", color: "var(--chart-1)" }];
const REVENUE_SERIES = [
  { name: "Subscription revenue", color: "var(--chart-1)" },
  { name: "Commission revenue", color: "var(--chart-2)" },
];

const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const rupeeTick = (paise: number) => `₹${compact.format(paise / 100)}`;

const toPoint = (p: DashboardSeriesPoint, period: DashboardPeriod, values: number[]) => ({
  key: p.start,
  label: bucketLabel(p.start, period),
  tick: bucketLabel(p.start, period).replace("Week of ", ""),
  values,
});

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
        <BarChart
          data={series.map((p) => toPoint(p, period, [p.bookings]))}
          series={BOOKING_SERIES}
          formatValue={formatCount}
          formatTick={formatCount}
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
        <BarChart
          data={series.map((p) => toPoint(p, period, [p.subscriptionRevenuePaise, p.commissionRevenuePaise]))}
          series={REVENUE_SERIES}
          formatValue={formatRupees}
          formatTick={rupeeTick}
          unit={100}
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
