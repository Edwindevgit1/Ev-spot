/*
 * Integration tests for the admin payments ledger: every wallet transaction on the platform, newest first, with filters,
 * cursor paging and platform totals. The real app over HTTP (Supertest) against a throwaway MongoDB.
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "../../test/integration.js";

const { app, createAccount, signedIn } = await setupIntegration("evspot_admin_ledger_test");
const { WalletRepository } = await import("../wallet/repositories/wallet.repository.js");
const { WalletService } = await import("../wallet/services/wallet.service.js");

const wallet = new WalletService(new WalletRepository(), true);

describe("admin payments ledger", () => {
  it("is for admins only: a driver and an owner get 403, a visitor 401", async () => {
    expect((await request(app).get("/admin/payments/ledger")).status).toBe(401);
    const { agent: driver } = await signedIn();
    const { agent: owner } = await signedIn({ role: "owner" });
    expect((await driver.get("/admin/payments/ledger")).status).toBe(403);
    expect((await owner.get("/admin/payments/ledger")).status).toBe(403);
  });

  it("lists every transaction on the platform, newest first, with the account and the platform totals", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const driverA = await createAccount();
    const driverB = await createAccount();
    const owner = await createAccount({ role: "owner" });
    await wallet.topUp(driverA.id, 500);
    await wallet.topUp(driverB.id, 100);
    await wallet.earn(owner.id, 25_000, undefined);

    const body = (await admin.get("/admin/payments/ledger").expect(200)).body.data;
    expect(body.transactions).toHaveLength(3);
    expect(body.transactions[0].type).toBe("earning");
    expect(body.transactions[0].user).toEqual({ id: owner.id, name: expect.any(String), role: "owner" });
    expect(body.transactions[1].user.id).toBe(driverB.id);
    expect(body.transactions[2].user.id).toBe(driverA.id);
    expect(body.totals).toEqual(expect.objectContaining({ topUpsPaise: 60_000, earningsPaise: 25_000, creditsPaise: 85_000, debitsPaise: 0 }));
    expect(body.nextCursor).toBeNull();
  });

  it("filters by type and by direction", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const topups = (await admin.get("/admin/payments/ledger?type=topup").expect(200)).body.data.transactions;
    expect(topups.length).toBeGreaterThan(0);
    expect(topups.every((t: { type: string }) => t.type === "topup")).toBe(true);
    const credits = (await admin.get("/admin/payments/ledger?direction=credit").expect(200)).body.data.transactions;
    expect(credits.every((t: { direction: string }) => t.direction === "credit")).toBe(true);
  });

  it("pages by cursor without repeating or skipping rows", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/admin/payments/ledger?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page: { transactions: Array<{ id: string }>; nextCursor: string | null } = (await admin.get(url).expect(200)).body.data;
      seen.push(...page.transactions.map((t) => t.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 20);
    const all = (await admin.get("/admin/payments/ledger?limit=100").expect(200)).body.data.transactions.map((t: { id: string }) => t.id);
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("pages by number: any page can be asked for directly, the pages join up to the whole list, and the total is given", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const all = (await admin.get("/admin/payments/ledger?limit=100").expect(200)).body.data.transactions.map((t: { id: string }) => t.id);
    const total = all.length;
    const pageCount = Math.ceil(total / 2);
    const joined: string[] = [];
    for (let n = 1; n <= pageCount; n++) {
      const body = (await admin.get(`/admin/payments/ledger?limit=2&page=${n}`).expect(200)).body.data;
      expect(body.totalCount).toBe(total);
      expect(body.nextCursor).toBeNull();
      joined.push(...body.transactions.map((t: { id: string }) => t.id));
    }
    expect(joined).toEqual(all);
    // The last page can be asked for straight away, and a page past the end is empty, not an error.
    const last = (await admin.get(`/admin/payments/ledger?limit=2&page=${pageCount}`).expect(200)).body.data;
    expect(last.transactions.map((t: { id: string }) => t.id)).toEqual(all.slice((pageCount - 1) * 2));
    const beyond = (await admin.get(`/admin/payments/ledger?limit=2&page=${pageCount + 5}`).expect(200)).body.data;
    expect(beyond.transactions).toEqual([]);
    expect(beyond.totalCount).toBe(total);
  });

  it("the count follows the filter", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    const topups = (await admin.get("/admin/payments/ledger?type=topup&limit=1").expect(200)).body.data;
    const everything = (await admin.get("/admin/payments/ledger?limit=100").expect(200)).body.data.transactions;
    expect(topups.totalCount).toBe(everything.filter((t: { type: string }) => t.type === "topup").length);
  });

  it("refuses a bad type, page size or cursor", async () => {
    const { agent: admin } = await signedIn({ role: "admin" });
    expect((await admin.get("/admin/payments/ledger?type=bogus")).status).toBe(400);
    expect((await admin.get("/admin/payments/ledger?limit=0")).status).toBe(400);
    expect((await admin.get("/admin/payments/ledger?limit=101")).status).toBe(400);
    expect((await admin.get("/admin/payments/ledger?cursor=not-a-cursor")).status).toBe(400);
    expect((await admin.get("/admin/payments/ledger?page=0")).status).toBe(400);
    expect((await admin.get("/admin/payments/ledger?page=abc")).status).toBe(400);
  });
});
