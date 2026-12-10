import { Check } from "lucide-react";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import { istDateTime } from "../../booking/constants/format";
import type { OwnerWalkInDetail } from "../constants/walkIn.types";

/** A label and a value, stacked. Used inside dialogs. */
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}

/** A card with a title and rows, the label on the left and the value on the right. */
export function InfoCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="grid gap-3">
      <p className="text-lg font-semibold">{title}</p>
      <dl className="divide-y divide-line text-sm">{children}</dl>
    </Card>
  );
}

export function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 py-2.5", strong && "font-semibold")}>
      <dt className="shrink-0 text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{children}</dd>
    </div>
  );
}

/** An ID or reference: small, monospace, and allowed to wrap. */
export const Mono = ({ children }: { children: React.ReactNode }) => <span className="break-all font-mono text-xs">{children}</span>;

const STEP_OF: Partial<Record<OwnerWalkInDetail["status"], number>> = { requested: 0, accepted: 1, charging: 2, awaiting_payment: 3, completed: 3 };

/** The life of a walk-in, in four steps. Cancelled and declined walk-ins leave it. */
export function Progress({ w }: { w: OwnerWalkInDetail }) {
  const current = STEP_OF[w.status];
  if (current === undefined) return null;
  const finished = w.status === "completed";
  const steps = [
    { label: "Asked", at: w.timeline.requestedAt },
    { label: "Reserved", at: w.timeline.acceptedAt },
    { label: "Charging", at: w.timeline.startedAt },
    { label: w.status === "awaiting_payment" ? "Awaiting payment" : "Paid and completed", at: w.timeline.completedAt ?? w.timeline.finishedAt },
  ];
  return (
    <Card className="!p-4">
      <ol className="grid grid-cols-2 gap-4 sm:grid-cols-4" aria-label="Walk-in progress">
        {steps.map((st, i) => {
          const done = i < current || finished;
          const active = i === current && !finished;
          return (
            <li key={st.label} className="flex items-start gap-2.5" aria-current={active ? "step" : undefined}>
              <span
                className={cn(
                  "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                  done ? "bg-[var(--sage)] text-[var(--forest)]" : active ? "border-2 border-[var(--sage)] text-ink" : "border border-line text-ink-muted",
                )}
              >
                {done ? <Check className="size-3.5" aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-sm", done || active ? "font-semibold" : "text-ink-muted")}>{st.label}</span>
                <span className="block text-xs text-ink-muted">{st.at && (done || active) ? istDateTime(st.at) : "—"}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Where the battery starts and where the driver wants it, as a bar. */
export function BatteryPlan({ from, to, energyKwh, batteryKwh }: { from?: number; to?: number; energyKwh?: number; batteryKwh?: number }) {
  if (from === undefined || to === undefined) return null;
  return (
    <div className="grid gap-2 py-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-ink-muted">Battery</span>
        <span className="font-semibold">
          {from}% → {to}%
        </span>
      </div>
      <div className="relative h-3 overflow-hidden rounded-full bg-surface-hover" role="img" aria-label={`Battery from ${from} to ${to} percent`}>
        <div className="absolute inset-y-0 rounded-full bg-[var(--sage)]" style={{ left: `${from}%`, width: `${Math.max(0, to - from)}%` }} />
      </div>
      {energyKwh !== undefined && (
        <p className="text-xs text-ink-muted">
          About {energyKwh} kWh{batteryKwh !== undefined ? ` of a ${batteryKwh} kWh battery` : ""}
        </p>
      )}
    </div>
  );
}
