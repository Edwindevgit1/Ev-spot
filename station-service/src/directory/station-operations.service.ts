import { Injectable } from "@nestjs/common";
import { StationDirectoryService } from "./station-directory.service";
import { toOverviewRecord, toStationRecord } from "./station-record.mapper";

export type StationOperation = (...args: any[]) => Promise<unknown>;

/**
 * What the other services may ask of this one: a fixed list, nothing else. The booking service asks which stations can be
 * booked; the payment service what the admin dashboard shows of stations.
 */
@Injectable()
export class StationOperationsService {
  private readonly operations: ReadonlyMap<string, StationOperation>;

  constructor(directory: StationDirectoryService) {
    this.operations = new Map<string, StationOperation>([
      [
        "stations.findApprovedById",
        async (stationId) => {
          const station = await directory.findApprovedById(String(stationId));
          return station && toStationRecord(station);
        },
      ],
      ["stations.findApprovedByIds", async (ids) => (await directory.findApprovedByIds((ids as unknown[]).map(String))).map(toStationRecord)],
      ["stations.findByOwner", async (ownerId) => (await directory.findByOwner(String(ownerId))).map(toStationRecord)],
      ["stations.overview", async (limit) => toOverviewRecord(await directory.overview(Number(limit)))],
    ]);
  }

  find(name: string): StationOperation | undefined {
    return this.operations.get(name);
  }
}
