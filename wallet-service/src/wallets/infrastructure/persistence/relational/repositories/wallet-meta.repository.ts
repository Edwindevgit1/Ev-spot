import { Injectable } from "@nestjs/common";
import { WalletMetaRepository } from "../../wallet-meta.repository";
import { DatabaseService } from "../../../../../database/database.service";
import { type IWalletMeta, READY_ID } from "../../../../domain/wallet-meta";

@Injectable()
export class WalletMetaRelationalRepository implements WalletMetaRepository {
  constructor(private readonly database: DatabaseService) {}

  async ready(): Promise<IWalletMeta | null> {
    const { rows } = await this.database.query("SELECT id, source, at FROM wallet_meta WHERE id = $1", [READY_ID]);
    return rows[0] ? { _id: rows[0].id, source: rows[0].source, at: rows[0].at } : null;
  }

  async markReady(source: IWalletMeta["source"]): Promise<void> {
    await this.database.query("INSERT INTO wallet_meta (id, source, at) VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING", [READY_ID, source]);
  }
}
