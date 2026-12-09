import mongoose from "mongoose";
import { Car, type ICar } from "../models/car.model.js";
import type { ICarRepository } from "../interfaces/repository/ICarRepository.js";

export class CarRepository implements ICarRepository {
  async listByUser(userId: string): Promise<ICar[]> {
    return await Car.find({ userId }).sort({ createdAt: 1 });
  }

  async countByUser(userId: string): Promise<number> {
    return await Car.countDocuments({ userId });
  }

  async findOwned(userId: string, carId: string): Promise<ICar | null> {
    if (!mongoose.isValidObjectId(carId)) return null;
    return await Car.findOne({ _id: carId, userId });
  }

  async create(data: Partial<ICar>): Promise<ICar> {
    return await Car.create(data);
  }

  async save(car: ICar): Promise<ICar> {
    return await car.save();
  }

  async remove(car: ICar): Promise<void> {
    await car.deleteOne();
  }
}
