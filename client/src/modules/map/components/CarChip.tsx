import { BatteryCharging, ChevronDown, Plus, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { cn } from "../../../lib/utils";
import type { Car } from "../../car/services/car.service";

interface Props {
  cars: Car[] | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onlyMatching: boolean;
  onOnlyMatching: (value: boolean) => void;
  className?: string;
}

/**
 * Shows the driver's car on the map and lets them switch it. "Only chargers that fit" limits the map to stations
 * with the car's connector. With no cars saved, it becomes a link to add one.
 */
export function CarChip({ cars, selectedId, onSelect, onlyMatching, onOnlyMatching, className }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const selected = cars?.find((c) => c.id === selectedId) ?? null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (cars && cars.length === 0) {
    return (
      <Link
        to={APP_ROUTES.USER.CARS}
        className={cn("inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 text-xs font-semibold shadow-[var(--shadow-subtle)] backdrop-blur hover:bg-surface-hover", className)}
      >
        <Plus className="size-3.5" aria-hidden /> Add your car
      </Link>
    );
  }

  return (
    <div ref={wrapRef} className={cn("relative", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        disabled={!cars}
        className="inline-flex h-9 max-w-[16rem] items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 text-xs font-semibold shadow-[var(--shadow-subtle)] backdrop-blur hover:bg-surface-hover disabled:opacity-60"
      >
        <BatteryCharging className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{selected ? `${selected.nickname} · ${selected.connectorType}` : "Loading your car…"}</span>
        <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open && cars && (
        <div role="menu" className="absolute left-0 top-11 z-30 grid w-72 gap-3 rounded-2xl border border-line bg-surface p-3 shadow-[var(--shadow-subtle)]">
          <ul className="grid gap-1" aria-label="Your cars">
            {cars.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={c.id === selectedId}
                  onClick={() => {
                    onSelect(c.id);
                    setOpen(false);
                  }}
                  className={cn("flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-surface-hover", c.id === selectedId && "bg-accent-tint font-semibold")}
                >
                  <span className="truncate">{c.nickname}</span>
                  <span className="shrink-0 text-xs text-ink-muted">{c.connectorType}</span>
                </button>
              </li>
            ))}
          </ul>
          <label className="flex items-center justify-between gap-3 px-1 text-sm">
            Only chargers that fit this car
            <input
              type="checkbox"
              className="size-4 accent-[var(--sage)]"
              checked={onlyMatching}
              onChange={(e) => onOnlyMatching(e.target.checked)}
            />
          </label>
          <Link to={APP_ROUTES.USER.CARS} className="inline-flex items-center gap-2 rounded-xl px-1 py-1 text-sm font-semibold hover:underline" onClick={() => setOpen(false)}>
            <Settings2 className="size-4" aria-hidden /> Manage my cars
          </Link>
        </div>
      )}
    </div>
  );
}
