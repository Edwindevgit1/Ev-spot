import { pool } from "../config/db";
import { type IWalletMeta, READY_ID } from "../models/walletMeta.model";

export class WalletMetaRepository {
  async ready(): Promise<IWalletMeta | null> {
    const { rows } = await pool().query("SELECT id, source, at FROM wallet_meta WHERE id = $1", [READY_ID]);
    return rows[0] ? { _id: rows[0].id, source: rows[0].source, at: rows[0].at } : null;
  }

  /** Writes the note unless there is one already. */
  async markReady(source: IWalletMeta["source"]): Promise<void> {
    await pool().query("INSERT INTO wallet_meta (id, source, at) VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING", [READY_ID, source]);
  }
}
