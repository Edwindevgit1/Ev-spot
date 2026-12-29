import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";

/*
 * A stacked bar chart with a value axis, gridlines, a tooltip (pointer, touch and arrow keys) and a data table for
 * screen readers. Adapted from the EasyUI bar chart (https://github.com/Surajmaurya1/easyui, MIT).
 */

export interface BarSeries {
  name: string;
  color: string;
}

export interface BarPoint {
  key: string;
  /** Full name of the bucket, for the tooltip and the table. */
  label: string;
  /** Short form for under the axis. */
  tick: string;
  /** One value per series, in the same order. */
  values: number[];
}

interface BarChartProps {
  data: BarPoint[];
  series: BarSeries[];
  formatValue: (n: number) => string;
  formatTick: (n: number) => string;
  /** The smallest step the value axis may use, so counts never get half steps. */
  unit?: number;
  ariaLabel: string;
}

const HEIGHT = 240;
const TOP = 8;
const BOTTOM = 24;
const RIGHT = 20;
const INTERVALS = 4;

/** A round number (1, 2, 2.5 or 5 times a power of ten) at or above `raw`, in whole units. */
function axisStep(raw: number, unit: number) {
  if (raw <= unit) return unit;
  const power = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 2.5, 5, 10].find((n) => n * power >= raw) ?? 10;
  return Math.ceil((nice * power) / unit) * unit;
}

/** A bar segment; `radius` rounds its top corners. */
function segment(x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height);
  return `M${x} ${y + height}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + width - r}Q${x + width} ${y} ${x + width} ${y + r}V${y + height}Z`;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 560);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function BarChart({ data, series, formatValue, formatTick, unit = 1, ariaLabel }: BarChartProps) {
  const reduceMotion = useReducedMotion();
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);

  const totals = data.map((point) => point.values.reduce((sum, v) => sum + v, 0));
  const step = axisStep(Math.max(0, ...totals) / INTERVALS, unit);
  const top = step * INTERVALS;
  const ticks = Array.from({ length: INTERVALS + 1 }, (_, i) => i * step);

  const left = Math.ceil(Math.max(...ticks.map((t) => formatTick(t).length)) * 6.5) + 10;
  const plotWidth = Math.max(1, width - left - RIGHT);
  const plotHeight = HEIGHT - TOP - BOTTOM;
  const base = TOP + plotHeight;
  const slot = plotWidth / Math.max(1, data.length);
  const barWidth = Math.max(2, Math.min(32, slot * 0.64));
  const tickEvery = Math.max(1, Math.ceil((Math.max(0, ...data.map((p) => p.tick.length)) * 6.5 + 12) / slot));
  const y = (v: number) => base - (v / top) * plotHeight;
  const centre = (i: number) => left + slot * (i + 0.5);

  const point = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(Math.max(0, Math.min(data.length - 1, Math.floor((e.clientX - box.left) / slot))));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const last = data.length - 1;
    if (e.key === "ArrowRight") setActive((a) => Math.min(last, (a ?? -1) + 1));
    else if (e.key === "ArrowLeft") setActive((a) => Math.max(0, (a ?? data.length) - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (e.key === "Escape") setActive(null);
    else return;
    e.preventDefault();
  };

  // The data can be swapped (another period) while a bar is selected.
  const selected = active === null ? undefined : data[active];

  return (
    <div>
      {/* The drawing is taken out of the layout flow, so its pixel width can never hold the card wider than its column. */}
      <div ref={ref} className="relative w-full" style={{ height: HEIGHT }}>
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
          className="focus-ring absolute left-0 top-0 touch-pan-y rounded-lg"
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={width - RIGHT} y1={y(t)} y2={y(t)} className={t === 0 ? "stroke-line-hover" : "stroke-line"} />
              <text x={left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" className="fill-ink-muted text-[11px] tabular-nums">
                {formatTick(t)}
              </text>
            </g>
          ))}

          {selected && <rect x={left + slot * active!} y={TOP} width={slot} height={plotHeight} rx={4} className="fill-surface-hover" />}

          {data.map((p, i) => {
            let sum = 0;
            const last = p.values.reduce((found, v, s) => (v > 0 ? s : found), -1);
            return p.values.map((v, s) => {
              if (v <= 0) return null;
              const bottom = y(sum);
              sum += v;
              // A 2px gap in the surface colour separates stacked segments.
              const gap = bottom < base ? 2 : 0;
              const height = Math.max(1, bottom - y(sum) - gap);
              const d = segment(centre(i) - barWidth / 2, bottom - gap - height, barWidth, height, s === last ? 4 : 0);
              return (
                <motion.path
                  key={`${p.key}-${series[s].name}`}
                  fill={series[s].color}
                  initial={reduceMotion ? false : { opacity: 0 }}
                  animate={{ d, opacity: 1 }}
                  transition={{ duration: reduceMotion ? 0 : 0.25, ease: "easeOut" }}
                />
              );
            });
          })}

          {data.map((p, i) =>
            // Counted back from the newest bucket, so today is always labelled.
            (data.length - 1 - i) % tickEvery === 0 ? (
              <text key={p.key} x={centre(i)} y={HEIGHT - 6} textAnchor="middle" className="fill-ink-muted text-[11px]">
                {p.tick}
              </text>
            ) : null,
          )}

          <rect
            x={left}
            y={TOP}
            width={plotWidth}
            height={plotHeight}
            fill="transparent"
            onPointerMove={point}
            onPointerDown={point}
            onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
          />
        </svg>

        {selected && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute top-0 z-10 w-max rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-elevated"
            // Beside the selected bar, on whichever side has room.
            style={centre(active!) > width / 2 ? { right: width - centre(active!) + slot / 2 + 4 } : { left: centre(active!) + slot / 2 + 4 }}
          >
            <p className="mb-1 font-semibold">{selected.label}</p>
            <ul className="space-y-1">
              {series.map((s, i) => (
                <li key={s.name} className="flex items-center justify-between gap-4">
                  <span className="flex items-center gap-2 text-ink-secondary">
                    <span className="size-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                    {s.name}
                  </span>
                  <span className="font-semibold tabular-nums">{formatValue(selected.values[i])}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {series.length > 1 && (
        <ul className="mt-3 flex flex-wrap gap-4 text-xs text-ink-secondary">
          {series.map((s) => (
            <li key={s.name} className="flex items-center gap-2">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.name}
            </li>
          ))}
        </ul>
      )}

      {/* The wrapper is what gets hidden: a table ignores the 1px width and would widen the page on phones. */}
      <div className="sr-only">
        <table>
          <caption>{ariaLabel}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              {series.map((s) => (
                <th key={s.name} scope="col">
                  {s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.key}>
                <th scope="row">{p.label}</th>
                {p.values.map((v, s) => (
                  <td key={series[s].name}>{formatValue(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
