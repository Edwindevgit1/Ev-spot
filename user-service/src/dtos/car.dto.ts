import type { ConnectorType } from "@/models/car/car.model";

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
