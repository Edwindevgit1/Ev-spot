import { Car } from "../../../../domain/car";
import type { CarSchemaClass } from "../entities/car.schema";

export class CarMapper {
  static toDomain(raw: CarSchemaClass): Car {
    const car = new Car();
    car.id = raw._id.toString();
    car.userId = raw.userId.toString();
    car.nickname = raw.nickname;
    car.registrationNumber = raw.registrationNumber;
    car.batteryKwh = raw.batteryKwh;
    car.connectorType = raw.connectorType;
    return car;
  }
}
