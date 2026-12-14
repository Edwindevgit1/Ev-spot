import { Card } from "../../../../components/ui/card";
import { formatRupees } from "../../../wallet/services/wallet.service";
import type { AdminDashboard, DashboardPending } from "../../types/dashboard.types";
import { formatCount } from "./format";

function Obligation({ label, detail, pending }: { label: string; detail: string; pending: DashboardPending }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-ink-muted">{detail}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums">{formatRupees(pending.paise)}</p>
        <p className="text-xs text-ink-muted">{formatCount(pending.count)} open</p>
      </div>
    </div>
  );
}

/** Money still owed, in each direction. Nothing here has been settled yet. */
export function PendingPanel({ data }: { data: AdminDashboard }) {
  const p = data.pending;
  return (
    <Card className="grid gap-2">
      <div>
        <h3 className="font-semibold">Pending financial obligations</h3>
        <p className="text-xs text-ink-muted">Owed and not yet settled.</p>
      </div>
      <div className="divide-y divide-line">
        <Obligation label="Driver energy still due" detail="Charging finished; the driver has not paid yet" pending={p.driverEnergyDue} />
        <Obligation label="Owner payouts to credit" detail="Owed to station owners for completed sessions" pending={p.ownerPayouts} />
        <Obligation label="Refunds owed to drivers" detail="Booking refunds not yet returned to wallets" pending={p.driverRefunds} />
      </div>
    </Card>
  );
}
