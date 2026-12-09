import type { ICar } from "../models/car.model.js";
import type { ICarResponseDTO } from "../dtos/car.dto.js";

export const toCarDTO = (car: ICar): ICarResponseDTO => ({
  id: car._id.toString(),
  nickname: car.nickname,
  ...(car.registrationNumber ? { registrationNumber: car.registrationNumber } : {}),
  ...(car.batteryKwh !== undefined ? { batteryKwh: car.batteryKwh } : {}),
  connectorType: car.connectorType,
});
