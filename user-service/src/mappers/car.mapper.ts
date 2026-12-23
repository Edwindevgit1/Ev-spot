import type { ICarResponseDTO } from "@/dtos/car.dto";
import type { ICar } from "@/models/car/car.model";

export const toCarDTO = (car: ICar): ICarResponseDTO => ({
  id: car._id.toString(),
  nickname: car.nickname,
  ...(car.registrationNumber ? { registrationNumber: car.registrationNumber } : {}),
  // A car read from MongoDB can hold null where nothing was entered.
  ...(car.batteryKwh !== undefined && car.batteryKwh !== null ? { batteryKwh: car.batteryKwh } : {}),
  connectorType: car.connectorType,
});
