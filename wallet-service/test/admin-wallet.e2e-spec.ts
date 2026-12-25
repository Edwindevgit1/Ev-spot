/*
 * The admin's views of the money (every wallet transaction on the platform, and one account's) and what the
 * reconciliation report reads. The real app over HTTP against a throwaway PostgreSQL database.
 */
import { ObjectId } from "bson";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { READY_ID } from "../src/wallets/domain/wallet-meta";
import { WalletService } from "../src/wallets/wallet.service";
import { objectId, setupIntegration } from "./utils/integration";
import { WalletMeta } from "./utils/wallet-models";

const { app, nest, signedIn, internal } = await setupIntegration("evspot_wallet_admin_test");
const driverA = signedIn().account;
const driverB = signedIn().account;
const owner = signedIn({ role: "owner" }).account;
const admin = signedIn({ role: "admin" }).agent;

beforeAll(async () => {
  await WalletMeta.create({ _id: READY_ID, source: "fresh", at: new Date() });
  const wallet = nest.get(WalletService);
  await wallet.topUp(driverA.id, 500);
  await wallet.topUp(driverB.id, 100);
  await wallet.earn(owner.id, 25_000, undefined);
});

const ledger = async (query = "") => (await admin.get(`/admin/payments/ledger${query}`).expect(200)).body.data;
const ids = (body: { transactions: { id: string }[] }) => body.transactions.map((t) => t.id);

describe("admin payments ledger", () => {
  it("is for admins only: a driver and an owner get 403, a visitor 401", async () => {
    expect((await request(app).get("/admin/payments/ledger")).status).toBe(401);
    expect((await signedIn().agent.get("/admin/payments/ledger")).status).toBe(403);
    expect((await signedIn({ role: "owner" }).agent.get("/admin/payments/ledger")).status).toBe(403);
  });

  it("lists every transaction on the platform, newest first, with the account and the platform totals", async () => {
    const body = await ledger();
    expect(body.transactions).toHaveLength(3);
    expect(body.transactions[0].type).toBe("earning");
    expect(body.transactions[0].user).toEqual({ id: owner.id, name: owner.name, role: "owner" });
    expect(body.transactions[1].user.id).toBe(driverB.id);
    expect(body.transactions[2].user.id).toBe(driverA.id);
    expect(body.totals).toEqual(expect.objectContaining({ topUpsPaise: 60_000, earningsPaise: 25_000, creditsPaise: 85_000, debitsPaise: 0 }));
    expect(body.totalCount).toBe(3);
    expect(body.nextCursor).toBeNull();
  });

  it("filters by type and by direction, and the count follows the filter", async () => {
    const topups = await ledger("?type=topup&limit=1");
    expect(topups.transactions.map((t: { type: string }) => t.type)).toEqual(["topup"]);
    expect(topups.totalCount).toBe(2);
    expect((await ledger("?direction=debit")).transactions).toEqual([]);
  });

  it("pages by cursor without repeating or skipping rows", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: { transactions: { id: string }[]; nextCursor: string | null } = await ledger(`?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      seen.push(...ids(page));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 20);
    expect(seen).toEqual(ids(await ledger("?limit=100")));
    expect(new Set(seen).size).toBe(3);
  });

  it("pages by number: any page can be asked for directly, and the pages join up to the whole list", async () => {
    const all = ids(await ledger("?limit=100"));
    const first = await ledger("?limit=2&page=1");
    const second = await ledger("?limit=2&page=2");
    expect([first.nextCursor, second.nextCursor, first.totalCount]).toEqual([null, null, 3]);
    expect([...ids(first), ...ids(second)]).toEqual(all);
    // A page past the end is empty, not an error.
    expect(ids(await ledger("?limit=2&page=7"))).toEqual([]);
  });

  it("refuses a bad type, page size, cursor or page", async () => {
    for (const query of ["type=bogus", "limit=0", "limit=101", "cursor=not-a-cursor", "page=0", "page=abc"]) {
      expect((await admin.get(`/admin/payments/ledger?${query}`)).status, query).toBe(400);
    }
  });
});

describe("one account's money", () => {
  it("shows its balance, totals and history", async () => {
    const data = (await admin.get(`/admin/users/${driverA.id}/transactions`).expect(200)).body.data;
    expect(data).toMatchObject({ balancePaise: 50_000, totals: { topUpsPaise: 50_000 } });
    expect(data.transactions).toHaveLength(1);
  });

  it("is admins only, and 404s for an account that does not exist", async () => {
    expect((await signedIn().agent.get(`/admin/users/${driverA.id}/transactions`)).status).toBe(403);
    expect((await admin.get(`/admin/users/${objectId()}/transactions`)).status).toBe(404);
    expect((await admin.get("/admin/users/nope/transactions")).status).toBe(404);
  });
});

describe("what the reconciliation report reads", () => {
  const rows = async (operation: string, args: unknown[]) => (await internal(operation, args)).answer!.result as Record<string, any>[];

  it("hands over wallets and lines in id order, a page at a time, or one account's", async () => {
    const first = await rows("records.wallets", [null, 2]);
    const rest = await rows("records.wallets", [first[1]!._id, 2]);
    expect([...first, ...rest].map((w) => String(w.userId)).sort()).toEqual([driverA.id, driverB.id, owner.id].sort());
    expect(first[0]!._id).toBeInstanceOf(ObjectId);

    const mine = await rows("records.lines", [null, 10, new ObjectId(driverA.id)]);
    expect(mine).toEqual([expect.objectContaining({ type: "topup", direction: "credit", amountPaise: 50_000, note: "Money added" })]);
    expect(mine[0]).not.toHaveProperty("balanceAfterPaise");
    expect((await internal("records.count")).answer!.result).toBe(6);
  });
});
