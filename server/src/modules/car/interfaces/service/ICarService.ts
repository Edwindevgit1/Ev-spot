import type { ICar } from "../../models/car.model.js";
import type { ICarInputDTO } from "../../dtos/car.dto.js";
import type { IStation } from "../../../station/models/station.model.js";

/** A station that matches a car, with its distance from the driver. */
export interface INearbyStation {
  station: IStation;
  distanceKm: number;
  connectorPowerKw?: number;
}

export interface ICarService {
  list(userId: string): Promise<ICar[]>;
  add(userId: string, data: ICarInputDTO): Promise<ICar>;
  update(userId: string, carId: string, data: Partial<ICarInputDTO>): Promise<ICar>;
  remove(userId: string, carId: string): Promise<void>;
  /** Approved stations with the car's connector, nearest first. */
  nearbyStations(userId: string, carId: string, lat: number, lng: number): Promise<INearbyStation[]>;
  /** The same list, with the limit and whether more stations matched than were returned. */
  nearbyStationsWithScope(userId: string, carId: string, lat: number, lng: number): Promise<{ stations: INearbyStation[]; limit: number; truncated: boolean }>;
}
