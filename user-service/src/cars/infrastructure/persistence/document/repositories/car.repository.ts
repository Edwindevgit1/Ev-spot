import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId, type Model } from "mongoose";
import type { Car, CarInput } from "../../../../domain/car";
import type { CarRepository } from "../../car.repository";
import { type CarSchemaDocument, CarSchemaClass } from "../entities/car.schema";
import { CarMapper } from "../mappers/car.mapper";

@Injectable()
export class CarDocumentRepository implements CarRepository {
  constructor(@InjectModel(CarSchemaClass.name) private readonly carModel: Model<CarSchemaClass>) {}

  async listByUser(userId: string): Promise<Car[]> {
    return (await this.carModel.find({ userId }).sort({ createdAt: 1 })).map(CarMapper.toDomain);
  }

  async countByUser(userId: string): Promise<number> {
    return await this.carModel.countDocuments({ userId });
  }

  async findOwned(userId: string, carId: string): Promise<Car | null> {
    const car = await this.owned(userId, carId);
    return car ? CarMapper.toDomain(car) : null;
  }

  async create(userId: string, { nickname, registrationNumber, batteryKwh, connectorType }: CarInput): Promise<Car> {
    return CarMapper.toDomain(await this.carModel.create({ userId, nickname, registrationNumber, batteryKwh, connectorType }));
  }

  async update(userId: string, carId: string, data: Partial<CarInput>): Promise<Car | null> {
    const car = await this.owned(userId, carId);
    if (!car) return null;
    if (data.nickname !== undefined) car.nickname = data.nickname;
    if (data.registrationNumber !== undefined) car.registrationNumber = data.registrationNumber;
    if (data.batteryKwh !== undefined) car.batteryKwh = data.batteryKwh;
    if (data.connectorType !== undefined) car.connectorType = data.connectorType;
    return CarMapper.toDomain(await car.save());
  }

  async remove(userId: string, carId: string): Promise<boolean> {
    const car = await this.owned(userId, carId);
    if (!car) return false;
    await car.deleteOne();
    return true;
  }

  private async owned(userId: string, carId: string): Promise<CarSchemaDocument | null> {
    if (!isValidObjectId(carId) || !isValidObjectId(userId)) return null;
    return await this.carModel.findOne({ _id: carId, userId });
  }
}
