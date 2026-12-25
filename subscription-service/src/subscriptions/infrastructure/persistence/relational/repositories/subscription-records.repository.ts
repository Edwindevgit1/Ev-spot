import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../../../../../database/database.service";
import { SubscriptionRecordsRepository } from "../../subscription-records.repository";
import { subscriptionFrom, type SubscriptionRow } from "../mappers/subscription.mapper";

/** The most records one call answers. */
const RECORDS_PAGE = 2000;

const FIELDS = ["_id", "ownerId", "planType", "status", "pricing", "startDate", "expiryDate", "endedAt", "agreementAcceptedAt", "updatedAt"] as const;

@Injectable()
export class SubscriptionRecordsRelationalRepository implements SubscriptionRecordsRepository {
  constructor(private readonly database: DatabaseService) {}

  async subscriptions(after: unknown, limit: unknown): Promise<object[]> {
    const size = Math.min(Math.max(Number(limit) || RECORDS_PAGE, 1), RECORDS_PAGE);
    const { rows } = await this.database.query<SubscriptionRow>("SELECT * FROM owner_subscriptions WHERE id > $1 ORDER BY id LIMIT $2", [after ? String(after) : "", size]);
    return rows.map(subscriptionFrom).map((s) => Object.fromEntries(FIELDS.filter((f) => s[f] !== undefined).map((f) => [f, s[f]])));
  }

  async count(): Promise<number> {
    return (await this.database.query<{ n: number }>("SELECT count(*) AS n FROM owner_subscriptions")).rows[0]!.n;
  }
}
