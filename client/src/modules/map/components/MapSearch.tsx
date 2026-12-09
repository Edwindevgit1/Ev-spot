import { LoaderCircle, MapPin, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { cn } from "../../../lib/utils";
import { parseCoordinates } from "../lib/geo";
import { searchPlaces } from "../services/geocode.service";
import type { Place } from "../types/map.types";

type Result = { kind: "places"; places: Place[] } | { kind: "error"; message: string };

/** Search box for any place in the world, or a pasted "lat, lng". Searches on submit, as the geocoder's usage policy asks. */
export function MapSearch({ onSelect, className }: { onSelect: (p: Place) => void; className?: string }) {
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

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = query.trim();
    if (!text) return;
    const coords = parseCoordinates(text);
    if (coords) return pick({ id: text, label: `${coords[0]}, ${coords[1]}`, position: coords });

    ctrl.current?.abort();
    const c = (ctrl.current = new AbortController());
    setLoading(true);
    try {
      const places = await searchPlaces(text, c.signal);
      if (c.signal.aborted) return;
      if (places.length === 1) pick(places[0]!);
      else setResult({ kind: "places", places });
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
          onChange={(e) => setQuery(e.target.value)}
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search any city, address or place"
          aria-label="Search for a place"
          className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-muted"
        />
        {query && (
          <button type="button" onClick={clear} aria-label="Clear search" className="focus-ring grid size-8 shrink-0 place-items-center rounded-full hover:bg-surface-hover">
            <X className="size-4" />
          </button>
        )}
      </form>

      {result && (
        <div className="absolute inset-x-0 top-full mt-2 overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-elevated)]" role="status">
          {result.kind === "error" && <p className="px-4 py-3 text-sm text-ink-secondary">{result.message}</p>}
          {result.kind === "places" && result.places.length === 0 && <p className="px-4 py-3 text-sm text-ink-secondary">No places found. Try a different spelling.</p>}
          {result.kind === "places" && result.places.length > 0 && (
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
