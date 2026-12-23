import { useState } from "react";
import { Card } from "../../../components/ui/card";
import { cn } from "../../../lib/utils";
import { buttonVariants } from "../../../components/ui/button-variants";
import { CURRENT_LOCATION_ID } from "../../../lib/map/geo";
import type { GeoStatus, LatLng, Place } from "../../../lib/map/map.types";
import { MapSearch } from "./MapSearch";

interface Props {
  className?: string;
  /** The chosen start, or null for the driver's current location. */
  start: Place | null;
  onChange: (start: Place | null) => void;
  currentPosition: LatLng | null;
  geoStatus: GeoStatus;
  /** True while the next tap on the map sets the start. */
  picking: boolean;
  /** Starts picking the start on the map. */
  onPickOnMap: () => void;
  /** Stops picking without changing the start. */
  onCancelPick: () => void;
}

/** Where the trip starts: the driver's current location by default, a place they type in, or a point they tap on the map. */
export function TripStart({ start, onChange, currentPosition, geoStatus, className, picking, onPickOnMap, onCancelPick }: Props) {
  const [editing, setEditing] = useState(false);

  if (picking) {
    return (
      <Card className={cn("pointer-events-auto grid w-full gap-3 !p-4 backdrop-blur", className)} aria-label="Trip start">
        <p className="eyebrow">Pick the start</p>
        <p className="text-sm">Tap the map where the trip should start.</p>
        <button type="button" onClick={onCancelPick} className={buttonVariants({ variant: "outline", size: "sm" }) + " justify-self-start"}>
          Cancel
        </button>
      </Card>
    );
  }

  return (
    <Card className={cn("pointer-events-auto grid w-full gap-3 !p-4 backdrop-blur", className)} aria-label="Trip start">
      {editing ? (
        <>
          <p className="eyebrow">Start from</p>
          <MapSearch
            className="w-full"
            label="Search for a start point"
            currentPosition={currentPosition}
            geoStatus={geoStatus}
            onSelect={(place) => {
              onChange(place.id === CURRENT_LOCATION_ID ? null : place);
              setEditing(false);
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                onPickOnMap();
              }}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Pick on map
            </button>
            <button type="button" onClick={() => setEditing(false)} className="text-xs font-medium text-ink-secondary underline-offset-4 hover:underline">
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Start</p>
            <p className="truncate text-sm font-medium">{start ? start.label : "Your current location"}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {start && (
              <button type="button" onClick={() => onChange(null)} className="text-xs font-medium text-ink-secondary underline-offset-4 hover:underline">
                Use my location
              </button>
            )}
            <button type="button" onClick={() => setEditing(true)} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Change
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
