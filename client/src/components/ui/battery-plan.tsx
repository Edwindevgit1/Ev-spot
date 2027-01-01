import { Zap } from "lucide-react";

interface Props {
  /** The battery level on arrival, in percent. */
  from?: number;
  /** The level the driver wants, in percent. */
  to?: number;
  energyKwh?: number;
  batteryKwh?: number;
}

const percent = (n: number) => Math.min(100, Math.max(0, n));
/** Stripes mark the part still to be charged, so it does not rely on colour alone. */
const STRIPES = "repeating-linear-gradient(135deg, color-mix(in oklab, var(--primary) 45%, transparent) 0 5px, color-mix(in oklab, var(--primary) 20%, transparent) 5px 10px)";

/** Where the battery starts and where the driver wants it, drawn as a battery. Nothing is shown until both are known. */
export function BatteryPlan({ from, to, energyKwh, batteryKwh }: Props) {
  if (from === undefined || to === undefined) return null;
  const start = percent(from);
  const added = Math.max(0, percent(to) - start);
  return (
    <div className="grid gap-3 py-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-ink-muted">Battery</span>
        <span className="font-semibold">
          {from}% → {to}%
        </span>
      </div>

      <div className="flex items-center gap-1" role="img" aria-label={`Battery from ${from} to ${to} percent`}>
        <div className="h-16 flex-1 rounded-2xl border-2 border-line-hover p-1">
          <div className="relative h-full overflow-hidden rounded-xl bg-surface-hover">
            <div className="absolute inset-y-0 left-0 bg-primary" style={{ width: `${start}%` }} />
            <div className="absolute inset-y-0 grid place-items-center" style={{ left: `${start}%`, width: `${added}%`, backgroundImage: STRIPES }}>
              {added >= 12 && (
                <span className="grid size-7 place-items-center rounded-full bg-surface text-ink">
                  <Zap className="size-4 fill-current" aria-hidden />
                </span>
              )}
            </div>
            {/* Cell dividers, one every 20%. */}
            {[20, 40, 60, 80].map((at) => (
              <span key={at} className="absolute inset-y-0 w-0.5 bg-surface/70" style={{ left: `${at}%` }} />
            ))}
          </div>
        </div>
        <span className="h-6 w-1.5 rounded-r-md bg-line-hover" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary" aria-hidden /> On arrival {from}%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ backgroundImage: STRIPES }} aria-hidden /> To charge +{added}%
        </span>
      </div>

      {energyKwh !== undefined && (
        <p className="text-xs text-ink-muted">
          About {energyKwh} kWh{batteryKwh !== undefined ? ` of a ${batteryKwh} kWh battery` : ""}
        </p>
      )}
    </div>
  );
}
