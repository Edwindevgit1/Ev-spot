import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { CarConnectorType } from "../constants/connectors";

export interface Car {
  id: string;
  /** The name the driver gives the car, e.g. Fortuner. */
  nickname: string;
  registrationNumber?: string;
  /** Usable battery capacity in kWh. */
  batteryKwh?: number;
  connectorType: CarConnectorType;
}

/** What the form sends. */
export interface CarInput {
  nickname: string;
  registrationNumber: string;
  batteryKwh: number;
  connectorType: CarConnectorType;
}

export type NearbyStatus = "available" | "busy" | "offline" | "suspended";

export interface NearbyStation {
  station: {
    id: string;
    code?: string;
    name: string;
    address: string;
    latitude: number;
    longitude: number;
    connectors: { type: CarConnectorType; powerKw?: number }[];
    status: NearbyStatus;
  };
  distanceKm: number;
  /** The most power the matching connector gives, in kW. */
  connectorPowerKw?: number;
}

export const listCars = async (): Promise<Car[]> => {
  const res = await api.get<ApiEnvelope<{ cars: Car[] }>>(API_ROUTES.CARS);
  return res.data.data!.cars;
};

export const addCar = async (input: CarInput): Promise<Car> => {
  const res = await api.post<ApiEnvelope<{ car: Car }>>(API_ROUTES.CARS, input);
  return res.data.data!.car;
};

export const updateCar = async (id: string, input: CarInput): Promise<Car> => {
  const res = await api.patch<ApiEnvelope<{ car: Car }>>(API_ROUTES.carById(id), input);
  return res.data.data!.car;
};

export const removeCar = async (id: string): Promise<void> => {
  await api.delete(API_ROUTES.carById(id));
};

export const findNearbyStations = async (id: string, lat: number, lng: number): Promise<NearbyStation[]> => {
  const res = await api.get<ApiEnvelope<{ stations: NearbyStation[] }>>(API_ROUTES.carNearby(id), { params: { lat, lng } });
  return res.data.data!.stations;
};
