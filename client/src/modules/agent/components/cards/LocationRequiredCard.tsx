import { LocateFixed } from "lucide-react";
import type { LocationRequiredCard as LocationRequiredData } from "../../types";
import { CardShell, type Staleness } from "./CardShell";

/** The assistant needs the driver's location. This card asks for nothing itself: it says what to do, in words. */
export function LocationRequiredCard({ staleness = "current" }: { card: LocationRequiredData; staleness?: Staleness }) {
  return (
    <CardShell icon={LocateFixed} title="Your location is needed" subtitle="To find stations near you" staleness={staleness}>
      <p className="text-xs text-ink-secondary">Allow location access for EV Spot in your browser, or pick a start point on the map (Start, Change, Pick on map), then ask again.</p>
    </CardShell>
  );
}
