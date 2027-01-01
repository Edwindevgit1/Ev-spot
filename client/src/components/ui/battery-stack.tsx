import { cn } from "../../lib/utils";

export type BatteryStage = "booked" | "charging" | "charged";

interface Props {
  stage: BatteryStage;
  /** The battery level on arrival, in percent. Unknown until someone enters it. */
  from?: number;
  /** The level the driver wants, in percent. */
  to?: number;
  /** While charging: the level the charger reports. After charging: the level reached. */
  level?: number;
}

const CELLS = 4;
const PER_CELL = 100 / CELLS;
// One cell seen from a corner: half its width, half the depth of its lid, its height, and the step to the next cell.
const W = 56;
const D = 18;
const H = 24;
const STEP = H + 5;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** The two front faces of a cell, from `top` down to its base. */
const faces = (y: number, top: number) => ({
  left: `0,${y + D + top} ${W},${y + 2 * D + top} ${W},${y + 2 * D + H} 0,${y + D + H}`,
  right: `${W},${y + 2 * D + top} ${2 * W},${y + D + top} ${2 * W},${y + D + H} ${W},${y + 2 * D + H}`,
});
const lid = (y: number) => `${W},${y} ${2 * W},${y + D} ${W},${y + 2 * D} 0,${y + D}`;

/** A battery as a stack of four cells, filled from the bottom. While charging, the cells still to be filled pulse. */
export function BatteryStack({ stage, from, to, level }: Props) {
  const now = level ?? (stage === "charged" ? to : from);
  const shown = now === undefined ? undefined : Math.round(clamp(now / 100) * 100);
  const goal = stage === "charging" ? (to ?? 100) : 0;
  const status =
    stage === "charged"
      ? "Charged"
      : stage === "charging"
        ? to === undefined
          ? "Charging"
          : `Charging to ${to}%`
        : from === undefined
          ? "Level is entered when charging starts"
          : to === undefined
            ? "Booked"
            : `Booked to charge to ${to}%`;

  return (
    <div className="grid justify-items-center gap-2" role="img" aria-label={`Battery ${shown === undefined ? "level not entered" : `at ${shown} percent`}. ${status}.`}>
      <svg viewBox={`-2 -2 ${2 * W + 4} ${2 * D + H + (CELLS - 1) * STEP + 4}`} className="w-32" aria-hidden>
        {/* Bottom cell first, so each one above is drawn over the lid below it. */}
        {Array.from({ length: CELLS }, (_, i) => {
          const y = (CELLS - 1 - i) * STEP;
          const fill = clamp(((shown ?? 0) - i * PER_CELL) / PER_CELL);
          const pulsing = fill < 1 && i * PER_CELL < goal;
          const empty = faces(y, 0);
          const full = faces(y, H * (1 - fill));
          return (
            <g key={i} className="stroke-line-hover" strokeWidth="1.5" strokeLinejoin="round">
              <polygon points={empty.left} className="fill-surface-hover" />
              <polygon points={empty.right} className="fill-surface-hover" />
              <polygon points={lid(y)} className={fill === 1 ? "fill-primary" : "fill-surface"} />
              {fill > 0 && (
                <g className="fill-primary" stroke="none">
                  <polygon points={full.left} />
                  <polygon points={full.right} opacity="0.75" />
                </g>
              )}
              {pulsing && (
                <g className="animate-pulse fill-primary motion-reduce:animate-none" stroke="none" style={{ animationDelay: `${i * 250}ms` }}>
                  <polygon points={empty.left} opacity="0.35" />
                  <polygon points={empty.right} opacity="0.25" />
                </g>
              )}
            </g>
          );
        })}
      </svg>
      <p className="text-3xl font-semibold tabular-nums">{shown === undefined ? "—" : `${shown}%`}</p>
      <p className={cn("text-sm", stage === "booked" ? "text-ink-muted" : "font-semibold text-ink")}>{status}</p>
      {from !== undefined && to !== undefined && (
        <p className="text-xs text-ink-muted">
          Arrival {from}% · target {to}%
        </p>
      )}
    </div>
  );
}
