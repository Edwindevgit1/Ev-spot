import type { Car, CarInput } from "../../domain/car";

/** Drivers' cars. A car is always looked up under its driver, so nobody reaches another's. */
export abstract class CarRepository {
  /** Oldest first. */
  abstract listByUser(userId: string): Promise<Car[]>;

  abstract countByUser(userId: string): Promise<number>;

  /** The car, only if it is this driver's. */
  abstract findOwned(userId: string, carId: string): Promise<Car | null>;

  abstract create(userId: string, data: CarInput): Promise<Car>;

  /** Changes the fields that are given. Null when this driver has no such car. */
  abstract update(userId: string, carId: string, data: Partial<CarInput>): Promise<Car | null>;

  /** False when this driver has no such car. */
  abstract remove(userId: string, carId: string): Promise<boolean>;
}
