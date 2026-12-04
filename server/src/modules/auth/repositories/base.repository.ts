import type { Model, UpdateQuery } from "mongoose";
import type { IBaseRepository } from "../interfaces/repository/IBaseRepository.js";

export class BaseRepository<T> implements IBaseRepository<T> {
  constructor(protected _model: Model<T>) {}

  async create(data: Partial<T>): Promise<T> {
    return (await this._model.create(data)) as T;
  }

  async findById(id: string): Promise<T | null> {
    return (await this._model.findById(id)) as T | null;
  }

  async findAll(): Promise<T[]> {
    return (await this._model.find()) as T[];
  }

  async updateById(id: string, data: UpdateQuery<T>): Promise<T | null> {
    return (await this._model.findByIdAndUpdate(id, data, { new: true })) as T | null;
  }

  async deleteById(id: string): Promise<T | null> {
    return (await this._model.findByIdAndDelete(id)) as T | null;
  }
}
