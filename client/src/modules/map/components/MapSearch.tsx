import { LoaderCircle, LocateFixed, MapPin, Search, Zap, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { cn } from "../../../lib/utils";
import { CURRENT_LOCATION_ID, isCurrentLocationQuery, parseCoordinates } from "../../../lib/map/geo";
import { searchPlaces } from "../../../lib/map/geocode.service";
import type { GeoStatus, LatLng, Place, Station } from "../../../lib/map/map.types";

type Result = { kind: "results"; stations: Station[]; places: Place[] } | { kind: "error"; message: string } | { kind: "current" };

const CURRENT_LOCATION_LABEL = "Current location";
const MAX_STATIONS = 5;

/** Loaded chargers whose name, code or address contains the typed text. */
function matchStations(text: string, stations: Station[]): Station[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  return stations.filter((s) => [s.name, s.code, s.address].some((v) => v?.toLowerCase().includes(q))).slice(0, MAX_STATIONS);
}

interface MapSearchProps {
  onSelect: (p: Place) => void;
  className?: string;
  /** The driver's live position, when the browser has one. Lets the search offer "Current location". */
  currentPosition?: LatLng | null;
  /** Why there may be no position yet, so the search can say what to do about it. */
  geoStatus?: GeoStatus;
  /** Chargers the map has loaded. Typing a charger's name, code or address lists them too. */
  stations?: Station[];
  onSelectStation?: (s: Station) => void;
  /** Accessible name of the input. */
  label?: string;
}

/** Search box for any place in the world, a charger on the map, or a pasted "lat, lng". Searches on submit, as the geocoder's usage policy asks. */
export function MapSearch({ onSelect, className, currentPosition = null, geoStatus, stations = [], onSelectStation, label = "Search for a place" }: MapSearchProps) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const pick = (place: Place) => {
    setQuery(place.label);
    setResult(null);
    onSelect(place);
  };

  const pickCurrent = (position: LatLng) => pick({ id: CURRENT_LOCATION_ID, label: CURRENT_LOCATION_LABEL, position, zoom: 15 });

  const pickStation = (station: Station) => {
    setQuery(station.name);
    setResult(null);
    onSelectStation?.(station);
  };

  const changeQuery = (text: string) => {
    setQuery(text);
    // Typing "current location" offers it straight away; typing anything else drops that offer.
    if (isCurrentLocationQuery(text)) setResult({ kind: "current" });
    else setResult((r) => (r?.kind === "current" ? null : r));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = query.trim();
    if (!text) return;
    const coords = parseCoordinates(text);
    if (coords) return pick({ id: text, label: `${coords[0]}, ${coords[1]}`, position: coords });
    if (isCurrentLocationQuery(text)) {
      if (currentPosition) return pickCurrent(currentPosition);
      return setResult({ kind: "current" });
    }

    const matched = onSelectStation ? matchStations(text, stations) : [];
    ctrl.current?.abort();
    const c = (ctrl.current = new AbortController());
    setLoading(true);
    try {
      const places = await searchPlaces(text, c.signal);
      if (c.signal.aborted) return;
      if (places.length === 1 && matched.length === 0) pick(places[0]!);
      else setResult({ kind: "results", stations: matched, places });
    } catch (err) {
      if (!c.signal.aborted) setResult({ kind: "error", message: err instanceof Error ? err.message : "Search failed." });
    } finally {
      if (!c.signal.aborted) setLoading(false);
    }
  };

  const clear = () => {
    ctrl.current?.abort();
    setQuery("");
    setResult(null);
    setLoading(false);
  };

  return (
    <div
      ref={root}
      className={cn("relative", className)}
      onBlur={(e) => !root.current?.contains(e.relatedTarget as Node | null) && setResult(null)}
      onKeyDown={(e) => e.key === "Escape" && setResult(null)}
    >
      <form
        onSubmit={submit}
        role="search"
        className="flex h-11 items-center gap-2 rounded-full border border-line bg-surface/90 pl-4 pr-1.5 shadow-[var(--shadow-elevated)] backdrop-blur focus-within:border-line-hover"
      >
        {loading ? <LoaderCircle className="size-4 shrink-0 animate-spin text-ink-secondary" aria-hidden /> : <Search className="size-4 shrink-0 text-ink-secondary" aria-hidden />}
        <input
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search any city, address or charger"
          aria-label={label}
          className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-muted"
        />
        {query && (
          <button type="button" onClick={clear} aria-label="Clear search" className="focus-ring grid size-8 shrink-0 place-items-center rounded-full hover:bg-surface-hover">
            <X className="size-4" />
          </button>
        )}
      </form>

      {result && (
        <div className="absolute inset-x-0 top-full z-10 mt-2 overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-elevated)]" role="status">
          {result.kind === "error" && <p className="px-4 py-3 text-sm text-ink-secondary">{result.message}</p>}
          {result.kind === "current" &&
            (currentPosition ? (
              <ul>
                <li className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => pickCurrent(currentPosition)} className="focus-ring flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-surface-hover">
                    <LocateFixed className="mt-0.5 size-4 shrink-0 text-ink-secondary" aria-hidden />
                    <span>{CURRENT_LOCATION_LABEL}</span>
                  </button>
                </li>
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-ink-secondary">
                {geoStatus === "denied"
                  ? "Location access is blocked. Allow it in your browser settings to use your current location."
                  : geoStatus === "unsupported"
                    ? "This browser cannot find your location."
                    : geoStatus === "unavailable"
                      ? "Your location is not available right now. Try again in a moment."
                      : "Finding your location…"}
              </p>
            ))}
          {result.kind === "results" && result.stations.length === 0 && result.places.length === 0 && (
            <p className="px-4 py-3 text-sm text-ink-secondary">No places or chargers found. Try a different spelling.</p>
          )}
          {result.kind === "results" && result.stations.length > 0 && (
            <ul className="border-b border-line">
              {result.stations.map((s) => (
                <li key={`station-${s.id}`} className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => pickStation(s)} className="focus-ring flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-surface-hover">
                    <Zap className="mt-0.5 size-4 shrink-0 text-ink-secondary" aria-hidden />
                    <span className="min-w-0">
                      <span className="line-clamp-1 font-medium">{s.name}</span>
                      {s.address && <span className="line-clamp-1 block text-xs text-ink-secondary">{s.address}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {result.kind === "results" && result.places.length > 0 && (
            <ul>
              {result.places.map((p) => (
                <li key={p.id} className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => pick(p)} className="focus-ring flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-surface-hover">
                    <MapPin className="mt-0.5 size-4 shrink-0 text-ink-secondary" aria-hidden />
                    <span className="line-clamp-2">{p.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
