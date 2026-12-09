import type { ICar } from "../../models/car.model.js";

export interface ICarRepository {
  listByUser(userId: string): Promise<ICar[]>;
  countByUser(userId: string): Promise<number>;
  /** The car, only when it belongs to this user. Null otherwise. */
  findOwned(userId: string, carId: string): Promise<ICar | null>;
  create(data: Partial<ICar>): Promise<ICar>;
  save(car: ICar): Promise<ICar>;
  remove(car: ICar): Promise<void>;
}
