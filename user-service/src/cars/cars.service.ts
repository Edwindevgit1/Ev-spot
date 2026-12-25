import { HttpStatus, Injectable } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { CAR_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { type Car, type CarInput, MAX_CARS_PER_USER } from "./domain/car";
import { CarRepository } from "./infrastructure/persistence/car.repository";

const notFound = () => new AppError(CAR_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);

/** A driver's own cars. Every car is looked up under the driver, so nobody reaches another's. */
@Injectable()
export class CarsService {
  constructor(private readonly carRepository: CarRepository) {}

  async list(userId: string): Promise<Car[]> {
    return await this.carRepository.listByUser(userId);
  }

  async add(userId: string, data: CarInput): Promise<Car> {
    if ((await this.carRepository.countByUser(userId)) >= MAX_CARS_PER_USER) {
      throw new AppError(CAR_MESSAGES.LIMIT_REACHED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    return await this.carRepository.create(userId, data);
  }

  async update(userId: string, carId: string, data: Partial<CarInput>): Promise<Car> {
    const car = await this.carRepository.update(userId, carId, data);
    if (!car) throw notFound();
    return car;
  }

  async remove(userId: string, carId: string): Promise<void> {
    if (!(await this.carRepository.remove(userId, carId))) throw notFound();
  }

  async get(userId: string, carId: string): Promise<Car> {
    const car = await this.carRepository.findOwned(userId, carId);
    if (!car) throw notFound();
    return car;
  }
}
