import { ObjectId } from "bson";
import { pool, transaction } from "../config/db";
import { PLAN_MODELS, type PlanModel, type SubscriptionStatus } from "../constants/subscription.constants";
import type { IAppliedPayment, IOwnerSubscription, ISubscriptionPlan } from "../models/subscription.model";
import { appliedTo, assignments, newId, planFrom, type PlanRow, subscriptionFrom, type SubscriptionRow } from "./subscription.rows";

const isId = (id: string) => ObjectId.isValid(id);
type Id = ObjectId | string;

/** Which subscriptions a change may apply to, beyond its id. */
export type PlanState = { status: SubscriptionStatus; expiryDate?: Date };

/** The time of a change, from this process and not the database: it is compared with other times taken here. */
const touched = () => `updated_at = '${new Date().toISOString()}'`;

export class SubscriptionRepository {
  private async many(sql: string, values: unknown[]): Promise<IOwnerSubscription[]> {
    return (await pool().query<SubscriptionRow>(sql, values)).rows.map(subscriptionFrom);
  }

  private async one(sql: string, values: unknown[]): Promise<IOwnerSubscription | null> {
    return (await this.many(sql, values))[0] ?? null;
  }

  // ---- plans
  /** Both plans, created disabled and unpriced the first time they are needed. */
  async ensurePlans(): Promise<ISubscriptionPlan[]> {
    for (const planType of PLAN_MODELS) await pool().query("INSERT INTO subscription_plans (id, plan_type) VALUES ($1, $2) ON CONFLICT (plan_type) DO NOTHING", [newId(), planType]);
    return (await pool().query<PlanRow>(`SELECT * FROM subscription_plans ORDER BY plan_type COLLATE "C"`)).rows.map(planFrom);
  }

  async findPlan(model: PlanModel): Promise<ISubscriptionPlan | null> {
    const { rows } = await pool().query<PlanRow>("SELECT * FROM subscription_plans WHERE plan_type = $1", [model]);
    return rows[0] ? planFrom(rows[0]) : null;
  }

  async savePlan(model: PlanModel, set: Record<string, unknown>, bumpVersion: boolean): Promise<ISubscriptionPlan | null> {
    const values: unknown[] = [model];
    const changes = [...assignments(set, values), ...(bumpVersion ? ["version = version + 1"] : []), touched()];
    const { rows } = await pool().query<PlanRow>(`UPDATE subscription_plans SET ${changes.join(", ")} WHERE plan_type = $1 RETURNING *`, values);
    return rows[0] ? planFrom(rows[0]) : null;
  }

  // ---- subscriptions
  async create(data: Partial<IOwnerSubscription>): Promise<IOwnerSubscription> {
    return (await this.one(
      `INSERT INTO owner_subscriptions (id, owner_id, plan_type, status, pricing, payment_status, renewal_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [newId(), String(data.ownerId), data.planType, data.status ?? "pending", JSON.stringify(data.pricing), data.paymentStatus, data.renewalStatus ?? "not_applicable"],
    ))!;
  }

  async findById(id: string): Promise<IOwnerSubscription | null> {
    return isId(id) ? await this.one("SELECT * FROM owner_subscriptions WHERE id = $1", [id]) : null;
  }

  async findOwned(ownerId: string, id: string): Promise<IOwnerSubscription | null> {
    return isId(id) ? await this.one("SELECT * FROM owner_subscriptions WHERE id = $1 AND owner_id = $2", [id, ownerId]) : null;
  }

  async findByStatus(ownerId: Id, status: SubscriptionStatus): Promise<IOwnerSubscription | null> {
    return await this.one("SELECT * FROM owner_subscriptions WHERE owner_id = $1 AND status = $2 LIMIT 1", [String(ownerId), status]);
  }

  /** Only moves a subscription if it is still in the expected status, so two requests cannot both win. */
  async transition(id: Id, from: SubscriptionStatus, set: Record<string, unknown>): Promise<IOwnerSubscription | null> {
    const values: unknown[] = [String(id), from];
    const changes = [...assignments(set, values), touched()];
    return await this.one(`UPDATE owner_subscriptions SET ${changes.join(", ")} WHERE id = $1 AND status = $2 RETURNING *`, values);
  }

  /**
   * Activates or extends a plan for a payment, noting the payment in the same change, with the row locked. False when the
   * plan is not as `from` says, or has already applied or refused this payment.
   */
  async applyPayment(id: Id, from: PlanState, set: Record<string, unknown>, entry: IAppliedPayment): Promise<boolean> {
    const paymentId = String(entry.paymentId);
    return await transaction(async (client) => {
      const { rows } = await client.query<SubscriptionRow>("SELECT * FROM owner_subscriptions WHERE id = $1 FOR UPDATE", [String(id)]);
      const row = rows[0];
      if (!row || row.status !== from.status) return false;
      if (from.expiryDate && row.expiry_date?.getTime() !== from.expiryDate.getTime()) return false;
      if (row.applied_payments?.some((a) => a.paymentId === paymentId) || row.refused_payments?.includes(paymentId)) return false;
      const values: unknown[] = [row.id, JSON.stringify([...(row.applied_payments ?? []), appliedTo(entry)])];
      const changes = ["applied_payments = $2", ...assignments(set, values), ...(set.status === "active" ? ["ended_at = NULL", "ended_reason = NULL"] : []), touched()];
      await client.query(`UPDATE owner_subscriptions SET ${changes.join(", ")} WHERE id = $1`, values);
      return true;
    });
  }

  /** Notes that the plan will never take this payment. False when it already has. */
  async refusePayment(id: Id, paymentId: Id): Promise<boolean> {
    const { rowCount } = await pool().query(
      `UPDATE owner_subscriptions SET
         refused_payments = CASE WHEN coalesce(refused_payments, '[]') ? $2::text THEN refused_payments ELSE coalesce(refused_payments, '[]') || to_jsonb($2::text) END,
         ${touched()}
       WHERE id = $1 AND NOT coalesce(applied_payments, '[]') @> jsonb_build_array(jsonb_build_object('paymentId', $2::text))`,
      [String(id), String(paymentId)],
    );
    return rowCount === 1;
  }

  /** Undoes an "ended" mark when the plan that was meant to replace it could not be saved. */
  async restoreActive(id: Id): Promise<void> {
    await pool().query("UPDATE owner_subscriptions SET status = 'active', ended_at = NULL, ended_reason = NULL, ended_for_payment = NULL, ${touched()} WHERE id = $1 AND status = 'ended'", [
      String(id),
    ]);
  }

  /** Brings back the plan that was ended to make way for a payment the new plan then refused. Repeatable. */
  async restoreEndedFor(ownerId: Id, paymentId: Id): Promise<void> {
    try {
      await pool().query(
        `UPDATE owner_subscriptions SET status = 'active', ended_at = NULL, ended_reason = NULL, ended_for_payment = NULL, ${touched()}
         WHERE id = (SELECT id FROM owner_subscriptions WHERE owner_id = $1 AND status = 'ended' AND ended_for_payment = $2 LIMIT 1) AND status = 'ended'`,
        [String(ownerId), String(paymentId)],
      );
    } catch (e) {
      // 23505, unique_violation: the owner has another active plan by now, and that one stands.
      if ((e as { code?: string }).code !== "23505") throw e;
    }
  }

  async listByOwner(ownerId: string): Promise<IOwnerSubscription[]> {
    return await this.many("SELECT * FROM owner_subscriptions WHERE owner_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100", [ownerId]);
  }

  /** Fixed subscriptions whose paid month has ended. */
  async expireLapsedFixed(now: Date): Promise<number> {
    const { rowCount } = await pool().query(
      `UPDATE owner_subscriptions SET status = 'expired', renewal_status = 'lapsed', ended_at = $1, ended_reason = 'Paid period ended', ${touched()}
       WHERE plan_type = 'fixed' AND status = 'active' AND expiry_date <= $1`,
      [now],
    );
    return rowCount ?? 0;
  }

  /** Marks fixed subscriptions inside the renewal window as due for renewal. */
  async markRenewalDue(now: Date, windowEnd: Date): Promise<void> {
    await pool().query(
      `UPDATE owner_subscriptions SET renewal_status = 'due', ${touched()}
       WHERE plan_type = 'fixed' AND status = 'active' AND cancelled_at IS NULL AND renewal_status = 'scheduled' AND expiry_date > $1 AND expiry_date <= $2`,
      [now, windowEnd],
    );
  }

  // ---- who may work
  /** A subscription is live when it is active and, for a fixed plan, its paid month has not run out. */
  async live(now: Date, ownerId?: Id): Promise<IOwnerSubscription[]> {
    return await this.many(`SELECT * FROM owner_subscriptions WHERE status = 'active' AND (plan_type = 'commission' OR expiry_date > $1) AND ($2::text IS NULL OR owner_id = $2) ORDER BY id`, [
      now,
      ownerId ? String(ownerId) : null,
    ]);
  }

  // ---- admin views
  private async counts(sql: string): Promise<Record<string, number>> {
    const { rows } = await pool().query<{ k: string; n: number }>(sql);
    return Object.fromEntries(rows.map((r) => [r.k, r.n]));
  }

  async statusCounts(): Promise<Record<string, number>> {
    return await this.counts("SELECT status AS k, count(*) AS n FROM owner_subscriptions GROUP BY status");
  }

  /** Active plans that are not cancelled. A cancelled fixed plan still runs to its month end, but counts as cancelled. */
  async activeByModel(): Promise<Record<string, number>> {
    return await this.counts("SELECT plan_type AS k, count(*) AS n FROM owner_subscriptions WHERE status = 'active' AND cancelled_at IS NULL GROUP BY plan_type");
  }

  /** Active fixed plans the owner cancelled: they run to the end of the paid month and do not renew. */
  async cancelledRunningCount(): Promise<number> {
    return (await pool().query<{ n: number }>("SELECT count(*) AS n FROM owner_subscriptions WHERE status = 'active' AND cancelled_at IS NOT NULL")).rows[0]!.n;
  }

  /** The newest subscription of each of these owners that is active or pending, else their latest one. */
  async currentForOwners(ownerIds: Id[]): Promise<IOwnerSubscription[]> {
    return await this.many(
      `SELECT DISTINCT ON (owner_id) * FROM owner_subscriptions WHERE owner_id = ANY($1)
       ORDER BY owner_id, CASE status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC, id DESC`,
      [ownerIds.map(String)],
    );
  }
}
