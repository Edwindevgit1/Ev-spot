/* The database itself keeps one price per plan, and one active and one pending subscription per owner. */
import { describe, expect, it } from "vitest";
import { DatabaseService } from "../src/database/database.service";
import { setupIntegration } from "./utils/integration";

const { nest } = await setupIntegration("evspot_plan_indexes_test");
const database = nest.get(DatabaseService);

const unique = async (table: string) =>
  (await database.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexdef LIKE 'CREATE UNIQUE%' AND indexname NOT LIKE '%pkey' ORDER BY 1", [table])).rows.map(
    (r) => r.indexname,
  );

describe("plan indexes", () => {
  it("are there, and making the tables again changes nothing", async () => {
    await database.createSchema();
    await database.createSchema();
    expect(await unique("owner_subscriptions")).toEqual(["one_active_per_owner", "one_pending_per_owner"]);
    expect(await unique("subscription_plans")).toEqual(["subscription_plans_plan_type_key"]);
  });

  it("cannot be built over data that already holds duplicates, so the service would not start", async () => {
    await database.query("DROP INDEX one_active_per_owner");
    const row = "INSERT INTO owner_subscriptions (id, owner_id, plan_type, status, pricing, payment_status) VALUES ($1, 'o', 'fixed', 'active', '{}', 'paid')";
    await database.query(row, ["a"]);
    await database.query(row, ["b"]);
    await expect(database.createSchema()).rejects.toThrow(/could not create unique index/);
    await database.query("DELETE FROM owner_subscriptions");
    await database.createSchema();
  });
});
