import type { Map as MapLibreMap } from "maplibre-gl";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { ChevronsDown, ChevronsUp, Minus, Plus, RotateCcw, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";
import { MAX_PITCH_3D } from "../../../lib/map/map.config";
import { useCamera } from "../hooks/useCamera";
import type { MapMode } from "../../../lib/map/map.types";

const group = "overflow-hidden rounded-full border border-line bg-surface/90 shadow-[var(--shadow-elevated)] backdrop-blur";
const btn = "focus-ring grid size-11 place-items-center text-ink transition-colors hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent";

function Control({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled} className={btn}>
      {children}
    </button>
  );
}

/** The 2D / 3D switch. A sliding marker shows which view is on. */
export function MapModeToggle({ mode, onChange }: { mode: MapMode; onChange: (m: MapMode) => void }) {
  return (
    <MotionConfig reducedMotion="user">
      <div role="group" aria-label="Map view" className={cn(group, "flex p-1")}>
        {(["2d", "3d"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => onChange(m)}
            className={cn(
              "focus-ring relative h-9 min-w-14 rounded-full px-4 text-xs font-bold uppercase tracking-[0.14em] transition-colors",
              mode === m ? "text-on-primary" : "text-ink-secondary hover:text-ink",
            )}
          >
            {mode === m && <motion.span layoutId="map-mode-marker" className="absolute inset-0 rounded-full bg-primary" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            <span className="relative">{m.toUpperCase()}</span>
          </button>
        ))}
      </div>
    </MotionConfig>
  );
}

/** Zoom, compass and (in 3D) tilt and rotate buttons. Gestures and keyboard shortcuts still work as well. */
export function MapControls({ map, mode }: { map: MapLibreMap | null; mode: MapMode }) {
  const { bearing, pitch } = useCamera(map);
  const is3d = mode === "3d";
  const ease = (o: { bearing?: number; pitch?: number }) => map?.easeTo({ ...o, duration: 450 });

  return (
    <div className="grid justify-items-center gap-2">
      <div className={group}>
        <Control label="Zoom in" onClick={() => map?.zoomIn({ duration: 350 })} disabled={!map}>
          <Plus className="size-5" />
        </Control>
        <div className="border-t border-line">
          <Control label="Zoom out" onClick={() => map?.zoomOut({ duration: 350 })} disabled={!map}>
            <Minus className="size-5" />
          </Control>
        </div>
        <div className="border-t border-line">
          <Control label={bearing === 0 ? "Facing north" : "Reset to north"} onClick={() => ease({ bearing: 0 })} disabled={!map}>
            {/* A needle: the solid half points north and turns against the map's rotation. */}
            <svg viewBox="0 0 24 24" className="size-5 transition-transform duration-150" style={{ transform: `rotate(${-bearing}deg)` }} aria-hidden>
              <path d="M12 2.5 17 13H7z" fill="currentColor" />
              <path d="M12 21.5 7 11h10z" fill="currentColor" opacity="0.28" />
            </svg>
          </Control>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {is3d && (
          <motion.div
            key="camera"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25 }}
            className="overflow-hidden"
          >
            <div className={group}>
              <Control label="Tilt up" onClick={() => ease({ pitch: Math.min(MAX_PITCH_3D, pitch + 10) })} disabled={!map || pitch >= MAX_PITCH_3D - 0.5}>
                <ChevronsUp className="size-5" />
              </Control>
              <div className="border-t border-line">
                <Control label="Tilt down" onClick={() => ease({ pitch: Math.max(0, pitch - 10) })} disabled={!map || pitch <= 0.5}>
                  <ChevronsDown className="size-5" />
                </Control>
              </div>
              <div className="border-t border-line">
                <Control label="Rotate left" onClick={() => ease({ bearing: bearing - 30 })} disabled={!map}>
                  <RotateCcw className="size-5" />
                </Control>
              </div>
              <div className="border-t border-line">
                <Control label="Rotate right" onClick={() => ease({ bearing: bearing + 30 })} disabled={!map}>
                  <RotateCw className="size-5" />
                </Control>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
