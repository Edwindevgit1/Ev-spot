import { pool } from "../config/db";
import { type ISubscriptionMeta, READY_ID } from "../models/subscriptionMeta.model";

export class SubscriptionMetaRepository {
  async ready(): Promise<ISubscriptionMeta | null> {
    const { rows } = await pool().query("SELECT id, source, at FROM subscription_meta WHERE id = $1", [READY_ID]);
    return rows[0] ? { _id: rows[0].id, source: rows[0].source, at: rows[0].at } : null;
  }

  /** Writes the note unless there is one already. */
  async markReady(source: ISubscriptionMeta["source"]): Promise<void> {
    await pool().query("INSERT INTO subscription_meta (id, source, at) VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING", [READY_ID, source]);
  }
}
