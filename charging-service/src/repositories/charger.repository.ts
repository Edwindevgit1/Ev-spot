import { Charger, type ICharger } from "@/models/charger.model";

export class ChargerRepository {
  async findByKeyHash(keyHash: string): Promise<ICharger | null> {
    return await Charger.findOne({ keyHash });
  }

  /** Makes the charger at this place known, or gives the one there a new key. */
  async save(stationId: string, chargerIndex: number, keyHash: string): Promise<void> {
    await Charger.updateOne({ stationId, chargerIndex }, { $set: { keyHash } }, { upsert: true });
  }

  async remove(stationId: string, chargerIndex: number): Promise<boolean> {
    return (await Charger.deleteOne({ stationId, chargerIndex })).deletedCount === 1;
  }

  async list(): Promise<ICharger[]> {
    return await Charger.find().sort({ stationId: 1, chargerIndex: 1 });
  }
}
