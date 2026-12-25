import { Injectable } from "@nestjs/common";
import { SubscriptionMetaRepository } from "../../subscription-meta.repository";
import { DatabaseService } from "../../../../../database/database.service";
import { type ISubscriptionMeta, READY_ID } from "../../../../domain/subscription-meta";

@Injectable()
export class SubscriptionMetaRelationalRepository implements SubscriptionMetaRepository {
  constructor(private readonly database: DatabaseService) {}

  async ready(): Promise<ISubscriptionMeta | null> {
    const { rows } = await this.database.query("SELECT id, source, at FROM subscription_meta WHERE id = $1", [READY_ID]);
    return rows[0] ? { _id: rows[0].id, source: rows[0].source, at: rows[0].at } : null;
  }

  async markReady(source: ISubscriptionMeta["source"]): Promise<void> {
    await this.database.query("INSERT INTO subscription_meta (id, source, at) VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING", [READY_ID, source]);
  }
}
