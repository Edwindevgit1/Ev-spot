import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { CAR_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { MAX_CARS_PER_USER, type ICar } from "../models/car.model.js";
import type { ICarInputDTO } from "../dtos/car.dto.js";
import type { ICarRepository } from "../interfaces/repository/ICarRepository.js";
import type { ICarService, INearbyStation } from "../interfaces/service/ICarService.js";
import type { ConnectorType, IStation } from "../../station/models/station.model.js";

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

export class CarService implements ICarService {
  constructor(
    private _cars: ICarRepository,
    /** Approved, unblocked stations that have a connector of this type. Supplied by the composition root. */
    private _stationsWithConnector: (type: ConnectorType) => Promise<IStation[]>,
  ) {}

  async list(userId: string): Promise<ICar[]> {
    return await this._cars.listByUser(userId);
  }

  async add(userId: string, data: ICarInputDTO): Promise<ICar> {
    if ((await this._cars.countByUser(userId)) >= MAX_CARS_PER_USER) {
      throw new AppError(CAR_MESSAGES.LIMIT_REACHED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    return await this._cars.create({
      userId: userId as unknown as ICar["userId"],
      nickname: data.nickname,
      registrationNumber: data.registrationNumber,
      batteryKwh: data.batteryKwh,
      connectorType: data.connectorType,
    });
  }

  async update(userId: string, carId: string, data: Partial<ICarInputDTO>): Promise<ICar> {
    const car = await this.getOwned(userId, carId);
    if (data.nickname !== undefined) car.nickname = data.nickname;
    if (data.registrationNumber !== undefined) car.registrationNumber = data.registrationNumber;
    if (data.batteryKwh !== undefined) car.batteryKwh = data.batteryKwh;
    if (data.connectorType !== undefined) car.connectorType = data.connectorType;
    return await this._cars.save(car);
  }

  async remove(userId: string, carId: string): Promise<void> {
    await this._cars.remove(await this.getOwned(userId, carId));
  }

  async nearbyStations(userId: string, carId: string, lat: number, lng: number): Promise<INearbyStation[]> {
    return (await this.nearbyStationsWithScope(userId, carId, lat, lng)).stations;
  }

  /**
   * The nearest matching stations, and whether there were more than the limit. With `truncated`, only the NEARBY_LIMIT
   * nearest were returned: a farther station could still be cheaper, faster or free, and callers must not present a
   * ranking of these as covering the whole network.
   */
  async nearbyStationsWithScope(userId: string, carId: string, lat: number, lng: number): Promise<{ stations: INearbyStation[]; limit: number; truncated: boolean }> {
    const car = await this.getOwned(userId, carId);
    const stations = await this._stationsWithConnector(car.connectorType);
    const sorted = stations
      .map((station) => {
        const powers = station.connectors
          .filter((c) => c.type === car.connectorType)
          .map((c) => c.powerKw)
          .filter((p): p is number => p !== undefined);
        return {
          station,
          distanceKm: distanceKm(lat, lng, station.latitude, station.longitude),
          ...(powers.length ? { connectorPowerKw: Math.max(...powers) } : {}),
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
    return { stations: sorted.slice(0, NEARBY_LIMIT), limit: NEARBY_LIMIT, truncated: sorted.length > NEARBY_LIMIT };
  }

  private async getOwned(userId: string, carId: string): Promise<ICar> {
    const car = await this._cars.findOwned(userId, carId);
    if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return car;
  }
}
