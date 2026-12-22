/* What this service reads from other services. It owns none of it. */
import type { ICar } from "../../modules/car/car.types";
import type { IStation } from "../../modules/station/station.types";

export interface ICarSource {
  /** The driver's own car, or null. */
  findOwned(userId: string, carId: string): Promise<ICar | null>;
}

export interface IStationSource {
  /** Only a station drivers can book: approved, not blocked or suspended, its owner not blocked and subscribed. */
  findApprovedById(stationId: string): Promise<IStation | null>;
  findApprovedByIds(stationIds: string[]): Promise<IStation[]>;
  /** Every station of one owner, newest first. */
  findByOwner(ownerId: string): Promise<IStation[]>;
}

export interface ICustomer {
  _id: string;
  name: string;
  email: string;
  phone?: string;
}

/** Names and contact details of accounts, from the user service. */
export interface ICustomerDirectory {
  /** The accounts that exist among these ids, by id. */
  customers(userIds: string[]): Promise<Map<string, ICustomer>>;
}
