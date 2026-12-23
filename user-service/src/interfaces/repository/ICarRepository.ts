import type { ICar } from "@/models/car/car.model";

export interface ICarRepository {
  /** Oldest first. */
  listByUser(userId: string): Promise<ICar[]>;
  countByUser(userId: string): Promise<number>;
  /** The car, only if it is this driver's. */
  findOwned(userId: string, carId: string): Promise<ICar | null>;
  create(data: Partial<ICar>): Promise<ICar>;
  save(car: ICar): Promise<ICar>;
  remove(car: ICar): Promise<void>;
}
