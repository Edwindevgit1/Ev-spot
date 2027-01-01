import { useEffect, useState } from "react";
import { isValidStation, toStation } from "../../../lib/map/stations";
import type { Station, StationsStatus } from "../../../lib/map/map.types";
import { listMyStations, type OwnerStation } from "../../station/services/station.service";

/** Drivers can use a station only once an admin approved it and has not blocked it. Any other one is drawn as offline. */
const toMapStation = ({ status, reviewStatus, blocked, ...station }: OwnerStation): Station =>
  toStation({ ...station, status: reviewStatus === "approved" && !blocked && status !== "suspended" ? status : "offline" });

/** The signed-in owner's stations, for the owner's map. Read once when the map opens; nothing is read while `enabled` is false. */
export function useOwnStations(enabled: boolean) {
  const [stations, setStations] = useState<Station[]>([]);
  const [status, setStatus] = useState<StationsStatus>(enabled ? "loading" : "idle");

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listMyStations()
      .then((list) => {
        if (cancelled) return;
        setStations(list.filter((s) => isValidStation({ ...s, status: undefined })).map(toMapStation));
        setStatus("ready");
      })
      .catch(() => !cancelled && setStatus("unavailable"));
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { stations, status };
}
