/* The database itself keeps one price per plan, and one active and one pending subscription per owner. */
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

await setupIntegration("evspot_plan_indexes_test");
const { createSchema, pool } = await import("../config/db");

const unique = async (table: string) =>
  (await pool().query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexdef LIKE 'CREATE UNIQUE%' AND indexname NOT LIKE '%pkey' ORDER BY 1", [table])).rows.map(
    (r) => r.indexname,
  );

describe("plan indexes", () => {
  it("are there, and making the tables again changes nothing", async () => {
    await createSchema();
    await createSchema();
    expect(await unique("owner_subscriptions")).toEqual(["one_active_per_owner", "one_pending_per_owner"]);
    expect(await unique("subscription_plans")).toEqual(["subscription_plans_plan_type_key"]);
  });

  it("cannot be built over data that already holds duplicates, so the service would not start", async () => {
    await pool().query("DROP INDEX one_active_per_owner");
    const row = "INSERT INTO owner_subscriptions (id, owner_id, plan_type, status, pricing, payment_status) VALUES ($1, 'o', 'fixed', 'active', '{}', 'paid')";
    await pool().query(row, ["a"]);
    await pool().query(row, ["b"]);
    await expect(createSchema()).rejects.toThrow(/could not create unique index/);
    await pool().query("DELETE FROM owner_subscriptions");
    await createSchema();
  });
});
