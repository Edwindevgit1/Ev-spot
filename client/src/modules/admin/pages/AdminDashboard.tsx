import { AlertTriangle } from "lucide-react";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { useAdminDashboard } from "../hooks/useAdminDashboard";
import { ActivityCharts } from "../components/dashboard/ActivityCharts";
import { DashboardSkeleton } from "../components/dashboard/DashboardSkeleton";
import { formatWhen } from "../components/dashboard/format";
import { MetricCards } from "../components/dashboard/MetricCards";
import { PendingPanel } from "../components/dashboard/PendingPanel";
import { RecentPanels } from "../components/dashboard/RecentPanels";
import { RevenuePanel } from "../components/dashboard/RevenuePanel";

/** The admin's home: the headline figures, booking and revenue trends, money still owed, and what happened recently. */
export default function AdminDashboard() {
  const { data, loading, failed, stale, reload } = useAdminDashboard();

  return (
    <div className="grid gap-10">
      <PageHeading eyebrow="Admin" title="Admin dashboard" description="The platform at a glance: who is on it, how it is used, the real money it keeps, and what is waiting for you." />

      {failed && (
        <Card className="flex flex-wrap items-center justify-between gap-4 !p-5" role="alert">
          <p className="flex items-center gap-3 text-sm">
            <AlertTriangle className="size-4 shrink-0" aria-hidden /> The dashboard could not be loaded.
          </p>
          <button type="button" onClick={reload} className="focus-ring rounded-full border border-line px-4 py-1.5 text-sm font-semibold hover:bg-surface-hover">
            Try again
          </button>
        </Card>
      )}

      {!data && loading && <DashboardSkeleton />}

      {data && (
        <>
          {stale && (
            <Card className="flex flex-wrap items-center justify-between gap-4 !p-4" role="status">
              <p className="text-sm">Could not refresh. The figures below are from {formatWhen(data.generatedAt)}.</p>
              <button type="button" onClick={reload} className="focus-ring rounded-full border border-line px-4 py-1.5 text-sm font-semibold hover:bg-surface-hover">
                Refresh
              </button>
            </Card>
          )}

          <section aria-label="Headline figures">
            <MetricCards data={data} />
          </section>

          <section aria-label="Analytics" className="grid gap-4">
            <h2 className="text-lg font-semibold">Analytics</h2>
            <ActivityCharts data={data} />
          </section>

          <section aria-label="Money" className="grid gap-4">
            <h2 className="text-lg font-semibold">Money</h2>
            <div className="grid gap-4 xl:grid-cols-2">
              <RevenuePanel data={data} />
              <PendingPanel data={data} />
            </div>
          </section>

          <section aria-label="Recent activity" className="grid gap-4">
            <h2 className="text-lg font-semibold">Recent activity</h2>
            <RecentPanels data={data} />
          </section>

          <p className="text-xs text-ink-muted">Figures as of {formatWhen(data.generatedAt)}. They refresh every minute while this page is open.</p>
        </>
      )}
    </div>
  );
}
