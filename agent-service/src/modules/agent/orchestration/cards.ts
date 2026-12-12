import type { AvailabilityData, CompareData, ExecutedTool, FindData, SlotsData, StationRow, VehicleData } from "./results.js";

/**
 * What the app shows with a reply, built only from tool results. Station facts reach the driver through these cards
 * (and the fixed-wording text built from the same data), never through the model's wording.
 */
export type Card =
  | {
      type: "stations";
      sortBy: string;
      onlyLikelyAvailable: boolean;
      stations: (StationRow & { position: number })[];
      unmet: { reasons: string[] } | null;
      searchScope: { networkWide: boolean; note: string };
      availabilityNotice?: string;
      checkedAt?: string;
    }
  | { type: "availability"; stations: AvailabilityData["stations"]; unavailableStationIds: string[]; notice: string; checkedAt: string }
  | { type: "slots"; stationId: string; stationName?: string; date: string; timeZone: string; timeFilter?: string; chargers: SlotsData["chargers"] }
  | { type: "comparison"; stations: StationRow[]; best: CompareData["best"]; bestScope: string }
  | { type: "vehicle"; vehicle: VehicleData["vehicle"]; notRecordedByEvSpot: string[] }
  | { type: "vehicle_required"; cars: { id: string; nickname: string; registrationNumber?: string; connectorType: string }[] }
  | { type: "location_required" };

/** The list shown for a station search: the matches, or the closest alternatives when nothing matched. Numbered from 1. */
export const shownStations = (d: FindData): (StationRow & { position: number })[] => (d.stations.length ? d.stations : (d.unmet?.alternatives ?? [])).map((s, i) => ({ ...s, position: i + 1 }));

export function cardsFor(executed: ExecutedTool[]): Card[] {
  const cards: Card[] = [];
  for (const e of executed) {
    if (!e.ok) {
      const cars = (e.error?.details as { cars?: [] } | undefined)?.cars;
      if ((e.error?.code === "VEHICLE_SELECTION_REQUIRED" || e.error?.code === "VEHICLE_NOT_FOUND") && cars) cards.push({ type: "vehicle_required", cars });
      if (e.error?.code === "LOCATION_REQUIRED") cards.push({ type: "location_required" });
      continue;
    }
    switch (e.tool) {
      case "get_selected_vehicle": {
        const d = e.data as VehicleData;
        cards.push({ type: "vehicle", vehicle: d.vehicle, notRecordedByEvSpot: d.notRecordedByEvSpot });
        break;
      }
      case "find_compatible_stations": {
        const d = e.data as FindData;
        cards.push({
          type: "stations",
          sortBy: d.basis?.sortBy ?? "nearest",
          onlyLikelyAvailable: d.basis?.onlyLikelyAvailable ?? false,
          stations: shownStations(d),
          unmet: d.unmet ? { reasons: d.unmet.reasons } : null,
          searchScope: { networkWide: d.searchScope.networkWide, note: d.searchScope.note },
          ...(d.availability ? { availabilityNotice: d.availability.notice, checkedAt: d.availability.checkedAt } : {}),
        });
        break;
      }
      case "get_charger_availability": {
        const d = e.data as AvailabilityData;
        cards.push({ type: "availability", stations: d.stations, unavailableStationIds: d.unavailableStationIds, notice: d.notice, checkedAt: d.checkedAt });
        break;
      }
      case "get_booking_slots": {
        const d = e.data as SlotsData;
        cards.push({
          type: "slots",
          stationId: d.stationId,
          ...(e.stationNames[d.stationId] ? { stationName: e.stationNames[d.stationId] } : {}),
          date: d.date,
          timeZone: d.timeZone,
          ...(d.timeFilter ? { timeFilter: d.timeFilter } : {}),
          chargers: d.chargers,
        });
        break;
      }
      case "compare_stations": {
        const d = e.data as CompareData;
        cards.push({ type: "comparison", stations: d.stations, best: d.best, bestScope: d.bestScope });
        break;
      }
    }
  }
  return cards;
}
