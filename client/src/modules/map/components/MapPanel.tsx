import type { ReactNode } from "react";
import { ExternalLink, Footprints, Car, Layers, LoaderCircle, LocateFixed, MapPinOff, Navigation, X, Zap } from "lucide-react";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import { GOOGLE_MAPS_API_KEY } from "../../../config/env";
import { googleMapsDirectionsUrl } from "../services/googleTiles.service";
import { formatDistance, formatDuration } from "../../../lib/map/geo";
import type { Basemap, DrivingRoute, GeoStatus, LatLng, TravelMode } from "../../../lib/map/map.types";

const GEO_NOTE: Partial<Record<GeoStatus, string>> = {
  locating: "Finding your location…",
  denied: "Location is blocked. Allow it in your browser to see where you are.",
  unavailable: "Could not get your location. You can still pick a spot on the map.",
  unsupported: "This browser cannot share your location.",
};

const TRAVEL_MODES: { mode: TravelMode; label: string; Icon: typeof Car }[] = [
  { mode: "driving", label: "Drive", Icon: Car },
  { mode: "walking", label: "Walk", Icon: Footprints },
];

interface Props {
  geoStatus: GeoStatus;
  origin: LatLng | null;
  destination: LatLng | null;
  route: DrivingRoute | null;
  routeLoading: boolean;
  routeError: string | null;
  basemap: Basemap;
  googleReady: boolean;
  travelMode: TravelMode;
  onTravelMode: (m: TravelMode) => void;
  onBasemap: (b: Basemap) => void;
  onLocate: () => void;
  onClear: () => void;
  /** Shown above the trip summary (the trip's start and the selected station). */
  above?: ReactNode;
  /** An extra round button at the top of the right-hand stack (the charging assistant's launcher). */
  trailing?: ReactNode;
  /** Shows the chargers nearest the driver. Leaves out the button when absent. */
  onNearest?: () => void;
  nearestActive?: boolean;
  /** The assistant's side panel is open: keep clear of it (large screens only; on smaller ones it is a sheet over the map). From 1024 to 1199px the cards also sit 12px higher, leaving the map credits a gap below them. */
  agentOpen?: boolean;
}

/** Floating controls over the map: trip summary at the bottom, locate and basemap buttons beside it. */
export function MapPanel({
  geoStatus,
  origin,
  destination,
  route,
  routeLoading,
  routeError,
  basemap,
  googleReady,
  travelMode,
  onTravelMode,
  onBasemap,
  onLocate,
  onClear,
  above,
  trailing,
  onNearest,
  nearestActive,
  agentOpen,
}: Props) {
  const note = GEO_NOTE[geoStatus];
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-3 p-4 pb-6 transition-[padding] motion-reduce:transition-none sm:p-6 md:pl-24",
        agentOpen && "lg:pr-[25.5rem] lg:max-[1199px]:pb-9",
      )}
    >
      {/* Scrolls when the cards are taller than the space under the search, car and trip start controls at the top. */}
      <div className="grid max-h-[calc(100dvh-13.5rem)] w-full max-w-sm content-start gap-3 overflow-y-auto">
        {above}
        <Card className="pointer-events-auto grid w-full gap-3 !p-4 backdrop-blur" aria-live="polite">
          {!destination ? (
            <p className="flex items-center gap-2 text-sm text-ink-secondary">
              <Navigation className="size-4 shrink-0" /> Tap the map to plan a drive there.
            </p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div role="group" aria-label="How to travel" className="mb-1 inline-flex gap-1 rounded-full border border-line p-0.5">
                    {TRAVEL_MODES.map(({ mode, label, Icon }) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={travelMode === mode}
                        onClick={() => onTravelMode(mode)}
                        className={cn(
                          "focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors",
                          travelMode === mode ? "bg-primary text-on-primary" : "text-ink-secondary hover:bg-surface-hover",
                        )}
                      >
                        <Icon className="size-3.5" aria-hidden />
                        {label}
                      </button>
                    ))}
                  </div>
                  {routeLoading && (
                    <p className="flex items-center gap-2 text-sm">
                      <LoaderCircle className="size-4 animate-spin" /> Finding route…
                    </p>
                  )}
                  {route && (
                    <p className="text-lg font-semibold">
                      {formatDuration(route.durationSeconds)} <span className="text-sm font-normal text-ink-secondary">· {formatDistance(route.distanceMeters)}</span>
                    </p>
                  )}
                  {routeError && <p className="text-sm text-ink-secondary">{routeError}</p>}
                  {!origin && !routeLoading && <p className="text-sm text-ink-secondary">Share your location to get directions.</p>}
                </div>
                <button type="button" onClick={onClear} aria-label="Clear destination" className="focus-ring grid size-9 shrink-0 place-items-center rounded-full hover:bg-surface-hover">
                  <X className="size-4" />
                </button>
              </div>
              {origin && (
                <a
                  href={googleMapsDirectionsUrl(origin, destination, travelMode)}
                  target="_blank"
                  rel="noreferrer"
                  className="focus-ring inline-flex items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
                >
                  Open in Google Maps <ExternalLink className="size-3.5" />
                </a>
              )}
            </>
          )}
          {note && (
            <p role="status" className="flex items-center gap-2 border-t border-line pt-3 text-xs text-ink-secondary">
              {geoStatus === "locating" ? <LoaderCircle className="size-3.5 animate-spin" /> : <MapPinOff className="size-3.5" />}
              {note}
            </p>
          )}
        </Card>
      </div>

      <div className="pointer-events-auto mb-24 grid gap-2 sm:mb-20">
        {trailing}
        {onNearest && (
          <RoundButton label="Nearest chargers" onClick={onNearest} active={nearestActive}>
            <Zap className="size-5" />
          </RoundButton>
        )}
        {GOOGLE_MAPS_API_KEY && (
          <RoundButton
            label={basemap === "default" ? "Switch to Google map" : "Switch to the standard map"}
            onClick={() => onBasemap(basemap === "default" ? "google" : "default")}
            active={basemap === "google" && googleReady}
          >
            <Layers className="size-5" />
          </RoundButton>
        )}
        <RoundButton label="Centre on my location" onClick={onLocate}>
          <LocateFixed className="size-5" />
        </RoundButton>
      </div>
    </div>
  );
}

function RoundButton({ label, onClick, active, children }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "focus-ring grid size-11 place-items-center rounded-full border border-line shadow-[var(--shadow-elevated)] backdrop-blur transition-colors",
        active ? "bg-primary text-on-primary" : "bg-surface/90 text-ink hover:bg-surface-hover",
      )}
    >
      {children}
    </button>
  );
}
