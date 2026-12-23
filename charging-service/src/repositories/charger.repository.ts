import { ObjectId } from "bson";
import { pool } from "@/config/db";
import type { ICharger } from "@/models/charger.model";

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

export class ChargerRepository {
  async findByKeyHash(keyHash: string): Promise<ICharger | null> {
    const { rows } = await pool().query<Row>("SELECT * FROM chargers WHERE key_hash = $1", [keyHash]);
    return rows[0] ? from(rows[0]) : null;
  }

  /** Makes the charger at this place known, or gives the one there a new key. */
  async save(stationId: string, chargerIndex: number, keyHash: string): Promise<void> {
    await pool().query(
      `INSERT INTO chargers (id, station_id, charger_index, key_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (station_id, charger_index) DO UPDATE SET key_hash = EXCLUDED.key_hash, updated_at = now()`,
      [new ObjectId().toHexString(), stationId, chargerIndex, keyHash],
    );
  }

  async remove(stationId: string, chargerIndex: number): Promise<boolean> {
    return (await pool().query("DELETE FROM chargers WHERE station_id = $1 AND charger_index = $2", [stationId, chargerIndex])).rowCount === 1;
  }

  async list(): Promise<ICharger[]> {
    return (await pool().query<Row>("SELECT * FROM chargers ORDER BY station_id, charger_index")).rows.map(from);
  }
}
