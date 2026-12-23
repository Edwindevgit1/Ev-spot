/*
 * What the money reconciliation report (the payment service's) reads of owners' subscriptions: records in id order, a page
 * at a time, only the fields it compares. Nothing is written.
 */
import { pool } from "../../config/db";
import { subscriptionFrom, type SubscriptionRow } from "../../repositories/subscription.rows";
import type { SubscriptionOperation } from "./subscriptionOperations";

/** The most records one call answers. */
export const RECORDS_PAGE = 2000;

const FIELDS = ["_id", "ownerId", "planType", "status", "pricing", "startDate", "expiryDate", "endedAt", "agreementAcceptedAt", "updatedAt"] as const;

export const recordOperations: [string, SubscriptionOperation][] = [
  [
    "records.subscriptions",
    async (after, limit) => {
      const size = Math.min(Math.max(Number(limit) || RECORDS_PAGE, 1), RECORDS_PAGE);
      const { rows } = await pool().query<SubscriptionRow>("SELECT * FROM owner_subscriptions WHERE id > $1 ORDER BY id LIMIT $2", [after ? String(after) : "", size]);
      return rows.map(subscriptionFrom).map((s) => Object.fromEntries(FIELDS.filter((f) => s[f] !== undefined).map((f) => [f, s[f]])));
    },
  ],
  ["records.count", async () => (await pool().query<{ n: number }>("SELECT count(*) AS n FROM owner_subscriptions")).rows[0]!.n],
];
