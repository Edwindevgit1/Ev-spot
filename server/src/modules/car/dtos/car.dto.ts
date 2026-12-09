import type { ConnectorType } from "../../station/models/station.model.js";
import type { IPublicStationDTO } from "../../station/dtos/station.dto.js";

export interface ICarInputDTO {
  nickname: string;
  registrationNumber: string;
  batteryKwh: number;
  connectorType: ConnectorType;
}

export interface ICarResponseDTO {
  id: string;
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: ConnectorType;
}

export interface ICarListResponseDTO {
  cars: ICarResponseDTO[];
}

export interface ICarResponseWrapperDTO {
  car: ICarResponseDTO;
}

export interface INearbyStationDTO {
  station: IPublicStationDTO;
  distanceKm: number;
  /** The most power this station's connector of the car's type gives, in kW. Absent when the station does not say. */
  connectorPowerKw?: number;
}

export interface INearbyStationsResponseDTO {
  stations: INearbyStationDTO[];
}
