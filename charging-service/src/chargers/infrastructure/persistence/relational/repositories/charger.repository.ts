import { Injectable } from "@nestjs/common";
import { ChargerRepository } from "../../charger.repository";
import { ObjectId } from "bson";
import { DatabaseService } from "../../../../../database/database.service";
import type { ICharger } from "../../../../domain/charger";

interface Row {
  id: string;
  station_id: string;
  charger_index: number;
  key_hash: string;
  created_at: Date;
  updated_at: Date;
}

const from = (r: Row): ICharger => ({
  _id: new ObjectId(r.id),
  stationId: new ObjectId(r.station_id),
  chargerIndex: r.charger_index,
  keyHash: r.key_hash,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

@Injectable()
export class ChargerRelationalRepository implements ChargerRepository {
  constructor(private readonly database: DatabaseService) {}

  async findByKeyHash(keyHash: string): Promise<ICharger | null> {
    const { rows } = await this.database.query<Row>("SELECT * FROM chargers WHERE key_hash = $1", [keyHash]);
    return rows[0] ? from(rows[0]) : null;
  }

  async save(stationId: string, chargerIndex: number, keyHash: string): Promise<void> {
    await this.database.query(
      `INSERT INTO chargers (id, station_id, charger_index, key_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (station_id, charger_index) DO UPDATE SET key_hash = EXCLUDED.key_hash, updated_at = now()`,
      [new ObjectId().toHexString(), stationId, chargerIndex, keyHash],
    );
  }

  async remove(stationId: string, chargerIndex: number): Promise<boolean> {
    return (await this.database.query("DELETE FROM chargers WHERE station_id = $1 AND charger_index = $2", [stationId, chargerIndex])).rowCount === 1;
  }

  async list(): Promise<ICharger[]> {
    return (await this.database.query<Row>("SELECT * FROM chargers ORDER BY station_id, charger_index")).rows.map(from);
  }
}
