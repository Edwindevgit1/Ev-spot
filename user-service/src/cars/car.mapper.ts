import type { Car } from "./domain/car";
import type { CarDto } from "./dto/car.dto";

export const toCarDto = (car: Car): CarDto => ({
  id: car.id,
  nickname: car.nickname,
  ...(car.registrationNumber ? { registrationNumber: car.registrationNumber } : {}),
  // A car read from MongoDB can hold null where nothing was entered.
  ...(car.batteryKwh !== undefined && car.batteryKwh !== null ? { batteryKwh: car.batteryKwh } : {}),
  connectorType: car.connectorType,
});
