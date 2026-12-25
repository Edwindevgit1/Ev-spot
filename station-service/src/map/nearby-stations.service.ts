import { HttpStatus, Injectable } from "@nestjs/common";
import { UserClient } from "../clients/user/user.client";
import { ERROR_CODES } from "../constants/error-codes";
import { NEARBY_MESSAGES } from "../constants/messages";
import { StationDirectoryService } from "../directory/station-directory.service";
import type { Station } from "../stations/domain/station";
import { AppError } from "../utils/app-error";

/** Nearest matches sent to the app. A driver needs the closest few, not the whole network. */
const NEARBY_LIMIT = 20;

/** Straight-line distance between two points on Earth, in km. */
export const distanceKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
};

export interface NearbyStation {
  station: Station;
  distanceKm: number;
  /** The most power this station's connector of the car's type gives, in kW. Absent when the station does not say. */
  connectorPowerKw?: number;
}

@Injectable()
export class NearbyStationsService {
  constructor(
    /** The user service owns drivers' cars. */
    private readonly userClient: UserClient,
    private readonly stationDirectoryService: StationDirectoryService,
  ) {}

  /**
   * The nearest stations with the car's connector, and whether there were more than the limit. With `truncated`, only the
   * nearest were returned: a farther station could still be cheaper, faster or free, and callers must not present a ranking
   * of these as covering the whole network.
   */
  async forCar(userId: string, carId: string, lat: number, lng: number): Promise<{ stations: NearbyStation[]; limit: number; truncated: boolean }> {
    const car = await this.userClient.car(userId, carId);
    if (!car) throw new AppError(NEARBY_MESSAGES.CAR_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const stations = await this.stationDirectoryService.findApprovedWithConnector(car.connectorType);
    const sorted = stations
      .map((station) => {
        const powers = station.connectors
          .filter((c) => c.type === car.connectorType)
          .map((c) => c.powerKw)
          .filter((p): p is number => p !== undefined && p !== null);
        return {
          station,
          distanceKm: distanceKm(lat, lng, station.latitude, station.longitude),
          ...(powers.length ? { connectorPowerKw: Math.max(...powers) } : {}),
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
    return { stations: sorted.slice(0, NEARBY_LIMIT), limit: NEARBY_LIMIT, truncated: sorted.length > NEARBY_LIMIT };
  }
}
