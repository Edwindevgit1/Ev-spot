import { Injectable } from "@nestjs/common";
import { ObjectId } from "bson";
import { isId } from "../../utils/object-id";
import { CoreUnavailableError } from "../operation.client";
import { UserClient } from "../user/user.client";
import type { ICar } from "./car";
import { CarClient } from "./car.client";

@Injectable()
export class HttpCarClient extends CarClient {
  constructor(private readonly userClient: UserClient) {
    super();
  }

  async findOwned(userId: string, carId: string): Promise<ICar | null> {
    if (!isId(userId) || !isId(carId)) return null;
    let car;
    try {
      car = await this.userClient.car(userId, carId);
    } catch (e) {
      // No answer is not a refusal: the request is repeated, as for any other service.
      throw new CoreUnavailableError((e as Error).message, "user service");
    }
    if (!car) return null;
    return { ...car, _id: new ObjectId(car.id), userId: new ObjectId(userId) };
  }
}
