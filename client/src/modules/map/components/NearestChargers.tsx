import { LoaderCircle, MapPinOff, X } from "lucide-react";
import { Card } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/ui/status-badge";
import { formatDistance } from "../../../lib/map/geo";
import type { NearestCharger } from "../lib/nearest";
import type { GeoStatus, LatLng, Station } from "../../../lib/map/map.types";
import { NEAREST_RADIUS_METERS } from "../lib/nearest";

interface Props {
  list: NearestCharger[];
  /** The picked start, otherwise the driver's position; null while neither is known. */
  origin: LatLng | null;
  geoStatus: GeoStatus;
  /** True while the chargers around the driver are still being loaded. */
  loading: boolean;
  onPick: (station: Station) => void;
  onClose: () => void;
}

/** The chargers nearest the trip's start, as a list to pick from. */
export function NearestChargers({ list, origin, geoStatus, loading, onPick, onClose }: Props) {
  return (
    <Card className="pointer-events-auto grid w-full gap-3 !p-4 backdrop-blur" role="region" aria-label="Nearest chargers">
      <div className="flex items-center justify-between gap-3">
        <p className="eyebrow">Nearest chargers</p>
        <button type="button" onClick={onClose} aria-label="Close nearest chargers" className="focus-ring grid size-8 place-items-center rounded-full hover:bg-surface-hover">
          <X className="size-4" />
        </button>
      </div>

      {!origin ? (
        <p className="flex items-start gap-2 text-sm text-ink-secondary">
          <MapPinOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          {geoStatus === "denied" ? "Location access is blocked. Allow it in your browser to find chargers near you." : "Finding your location…"}
        </p>
      ) : list.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-ink-secondary">
          {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          {loading ? "Looking for chargers near you…" : `No chargers within ${NEAREST_RADIUS_METERS / 1000} km of you yet.`}
        </p>
      ) : (
        <ul className="grid gap-2">
          {list.map(({ station, meters }) => (
            <li key={station.id}>
              <button
                type="button"
                onClick={() => onPick(station)}
                className="focus-ring flex w-full items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5 text-left hover:bg-surface-hover"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{station.name}</span>
                  {station.address && <span className="block truncate text-xs text-ink-secondary">{station.address}</span>}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold">{formatDistance(meters)}</span>
                  <StatusBadge status={station.status} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
