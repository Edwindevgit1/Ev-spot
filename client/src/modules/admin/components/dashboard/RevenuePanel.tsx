import { Card } from "../../../../components/ui/card";
import { formatRupees } from "../../../wallet/services/wallet.service";
import type { AdminDashboard } from "../../types/dashboard.types";
import { formatCount } from "./format";

function Row({ label, detail, value, tag }: { label: string; detail?: string; value: string; tag: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          {label} <span className="ml-1 rounded-full border border-line px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">{tag}</span>
        </p>
        {detail && <p className="text-xs text-ink-muted">{detail}</p>}
      </div>
      <p className="shrink-0 text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/**
 * What the platform earns, kept apart from what passes through it. Customer charging payments go to station owners, so they
 * are not revenue. Simulated amounts come from pretend payments and are never added in.
 */
export function RevenuePanel({ data }: { data: AdminDashboard }) {
  const r = data.revenue;
  const sim = r.simulated.subscriptionRevenuePaise + r.simulated.commissionRevenuePaise;
  const unclassified = r.unclassified.subscriptionRevenuePaise + r.unclassified.commissionRevenuePaise;
  return (
    <Card className="grid gap-2">
      <div>
        <h3 className="font-semibold">Platform revenue</h3>
        <p className="text-xs text-ink-muted">Real money the platform keeps. Each source is listed separately.</p>
      </div>
      <div className="divide-y divide-line">
        <Row label="Subscription revenue" tag="Real" detail={`${formatCount(r.subscriptionPaymentCount)} paid subscription payments`} value={formatRupees(r.subscriptionRevenuePaise)} />
        <Row label="Commission" tag="Real" detail={`${formatCount(r.commissionCount)} commission records, after refunds`} value={formatRupees(r.commissionRevenuePaise)} />
        <Row label="Platform revenue" tag="Total" value={formatRupees(r.platformRevenuePaise)} />
      </div>
      <div className="mt-2 rounded-xl bg-surface-hover p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Not counted as revenue</p>
        <div className="divide-y divide-line">
          <Row label="Simulated" tag="Test money" detail="Development and test payments. Never real." value={formatRupees(sim)} />
          <Row label="Unclassified" tag="No mode" detail="Records with no payment mode. Never taken as real." value={formatRupees(unclassified)} />
          <Row label="Refunds to drivers" tag="Not revenue" detail="Returned from bookings." value={formatRupees(r.refundsToDriversPaise)} />
          <Row label="Completed charging sessions" tag="Not revenue" detail="Their payments go to station owners." value={formatCount(r.completedChargingSessions)} />
        </div>
      </div>
    </Card>
  );
}
