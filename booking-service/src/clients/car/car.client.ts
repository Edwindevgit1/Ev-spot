import type { ICar } from "./car";

/** Drivers' cars, which the user service holds. */
export abstract class CarClient {
  /** The driver's own car, or null. */
  abstract findOwned(userId: string, carId: string): Promise<ICar | null>;
}
