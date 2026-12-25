import type { ICharger } from "../../domain/charger";

/** The chargers that may report. */
export abstract class ChargerRepository {
  abstract findByKeyHash(keyHash: string): Promise<ICharger | null>;

  /** Makes the charger at this place known, or gives the one there a new key. */
  abstract save(stationId: string, chargerIndex: number, keyHash: string): Promise<void>;

  abstract remove(stationId: string, chargerIndex: number): Promise<boolean>;

  abstract list(): Promise<ICharger[]>;
}
