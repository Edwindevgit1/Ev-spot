import { ERROR_CODES } from "@/constants/errorCodes";
import { CAR_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICarInputDTO } from "@/dtos/car.dto";
import { AppError } from "@/errors/AppError";
import type { ICarRepository } from "@/interfaces/repository/ICarRepository";
import { type ICar, MAX_CARS_PER_USER } from "@/models/car/car.model";

/** A driver's own cars. Every car is looked up under the driver, so nobody reaches another's. */
export class CarService {
  constructor(private _cars: ICarRepository) {}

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
    const car = await this.get(userId, carId);
    if (data.nickname !== undefined) car.nickname = data.nickname;
    if (data.registrationNumber !== undefined) car.registrationNumber = data.registrationNumber;
    if (data.batteryKwh !== undefined) car.batteryKwh = data.batteryKwh;
    if (data.connectorType !== undefined) car.connectorType = data.connectorType;
    return await this._cars.save(car);
  }

  async remove(userId: string, carId: string): Promise<void> {
    await this._cars.remove(await this.get(userId, carId));
  }

  async get(userId: string, carId: string): Promise<ICar> {
    const car = await this._cars.findOwned(userId, carId);
    if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return car;
  }
}
