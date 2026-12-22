/*
 * The wallet over HTTP: an account's own balance, the operations the other services call, and the guard that stops
 * anything being served before the older wallets are here. Real routes and a throwaway MongoDB.
 */
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDependencies } from "../config/dependencies";
import { Wallet, WalletTransaction } from "../models/wallet.model";
import { READY_ID, WalletMeta } from "../models/walletMeta.model";
import { ImportGate } from "../services/migration/importGate";
import { objectId, setupIntegration } from "./integration";

const { app, signedIn, internal, server } = await setupIntegration("evspot_wallet_test");
const { ObjectId } = mongoose.Types;
const funded = async (userId: string, balancePaise: number) => await Wallet.create({ userId, balancePaise });
const balanceOf = async (userId: string) => (await Wallet.findOne({ userId }))!.balancePaise;

afterEach(() => vi.restoreAllMocks());

// First: the marker is not there yet, so the gate is what answers.
describe("before the older wallets are here", () => {
  const gate = () => new ImportGate(getDependencies().importGate["_server"]);

  it("serves nothing while the server still holds wallets, or cannot say", async () => {
    server.olderWallets = 3;
    const { agent } = signedIn();
    const res = await agent.get("/wallet");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("NOT_IMPORTED");
    expect((await agent.post("/wallet/topup").send({ amountRupees: 100 })).status).toBe(503);
    expect((await internal("balanceOf", [objectId()])).status).toBe(503);
    expect(await Wallet.countDocuments()).toBe(0);

    server.down = true;
    await expect(gate().assertReady()).rejects.toMatchObject({ statusCode: 503, code: "UPSTREAM_UNAVAILABLE" });
    server.down = false;
  });

  it("serves once the server has none, and does not ask again", async () => {
    server.olderWallets = 0;
    const { agent } = signedIn();
    expect((await agent.get("/wallet")).status).toBe(200);
    expect(await WalletMeta.findById(READY_ID)).toMatchObject({ source: "fresh" });
    const asked = server.asked;
    expect((await agent.get("/wallet")).status).toBe(200);
    await gate().assertReady();
    expect(server.asked).toBe(asked);
  });
});

describe("an account's own wallet", () => {
  it("needs a signed-in account of the right role", async () => {
    expect((await request(app).get("/wallet")).status).toBe(401);
    expect((await signedIn().agent.get("/owner/wallet")).status).toBe(403);
    expect((await signedIn({ role: "owner" }).agent.get("/wallet")).status).toBe(403);
    expect((await signedIn({ blocked: true }).agent.get("/wallet")).status).toBe(403);
  });

  it("starts empty, takes a test top-up and shows it", async () => {
    for (const [role, base] of [
      ["user", "/wallet"],
      ["owner", "/owner/wallet"],
    ] as const) {
      const { agent } = signedIn({ role });
      expect((await agent.get(base)).body.data).toMatchObject({ balancePaise: 0, topUpEnabled: true, transactions: [], refunds: [] });
      expect((await agent.post(`${base}/topup`).send({ amountRupees: 250 }).expect(200)).body.data).toEqual({ balancePaise: 25_000 });
      const wallet = (await agent.get(base).expect(200)).body.data;
      expect(wallet.totals).toMatchObject({ topUpsPaise: 25_000, creditsPaise: 25_000, debitsPaise: 0 });
      expect(wallet.transactions).toEqual([expect.objectContaining({ type: "topup", direction: "credit", amountPaise: 25_000, balanceAfterPaise: 25_000 })]);
    }
  });

  it("refuses an amount outside the limits, and unknown fields", async () => {
    const { agent } = signedIn();
    for (const body of [{ amountRupees: 9 }, { amountRupees: 10_001 }, { amountRupees: 10.5 }, { amountRupees: "100" }, { amountRupees: 100, balancePaise: 1 }, {}]) {
      expect((await agent.post("/wallet/topup").send(body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("the operations for the other services", () => {
  it("need the service key", async () => {
    for (const key of ["", "wrong-key-wrong-key-wrong-key-wrong-key"]) expect(await internal("balanceOf", [objectId()], key)).toMatchObject({ status: 401, code: "SERVICE_KEY_INVALID" });
    // A signed-in browser is not a service.
    expect((await signedIn({ role: "admin" }).agent.post("/internal/wallet/balanceOf").send({ count: 0, args: {} })).status).toBe(401);
  });

  it("are a fixed list: the unkeyed money operations and anything else are not offered", async () => {
    for (const name of ["pay", "refund", "earn", "topUp", "credit", "debit", "constructor", "__proto__", "ensure"]) expect((await internal(name)).status, name).toBe(404);
    expect((await internal("markerSeq", [], undefined, { args: {} })).status).toBe(400);
    expect((await internal("markerSeq", [], undefined, { count: 99, args: {} })).status).toBe(400);
  });

  it("take a keyed fee once, keep ids and times, and answer a refusal as a result", async () => {
    const userId = objectId();
    await funded(userId, 5000);
    const bookingId = new ObjectId();
    const first = await internal("payForRequest", [userId, 3000, bookingId, "link-key-0000000001", 1]);
    const again = await internal("payForRequest", [userId, 3000, bookingId, "link-key-0000000001", 1]);
    expect([first.answer!.result.status, again.answer!.result.status]).toEqual(["paid", "paid"]);
    expect(again.answer!.result.transactionId).toBe(first.answer!.result.transactionId);
    expect(await balanceOf(userId)).toBe(2000);
    expect(await WalletTransaction.countDocuments({ userId, bookingId })).toBe(1);

    const rows = (await internal("listTransactions", [userId, 10])).answer!.result;
    expect(rows[0].createdAt).toBeInstanceOf(Date);
    expect(String(rows[0].userId)).toBe(userId);

    const poor = await internal("payForRequest", [userId, 3000, new ObjectId(), "link-key-0000000002", 1]);
    expect(poor.answer).toMatchObject({ ok: false, error: { status: 400, code: "INSUFFICIENT_BALANCE" } });
    expect(await balanceOf(userId)).toBe(2000);
  });

  it("take a plan payment once, and refund it once", async () => {
    const ownerId = objectId();
    await funded(ownerId, 80_000);
    const key = `plan:${objectId()}`;
    const debit = async () => (await internal("debitPlanOnce", [ownerId, 50_000, key])).answer!.result.status;
    expect([await debit(), await debit()]).toEqual(["debited", "already"]);
    expect(await balanceOf(ownerId)).toBe(30_000);
    await internal("refundOnce", [ownerId, 50_000, `${key}#refund`, undefined, "Returned"]);
    await internal("refundOnce", [ownerId, 50_000, `${key}#refund`, undefined, "Returned"]);
    expect(await balanceOf(ownerId)).toBe(80_000);
    expect((await internal("totalsByType", [ownerId])).answer!.result).toMatchObject({ refund: 50_000 });
  });

  it("lists the fees still held, for the sweep and the operator's report", async () => {
    const userId = objectId();
    await funded(userId, 5000);
    await internal("payForRequest", [userId, 3000, new ObjectId(), "link-key-0000000004", 1]);
    const due = (await internal("dueHolds", [new Date(Date.now() + 60_000), new Date(Date.now() + 60_000)])).answer!.result as { userId: unknown; requestHolds: { key: string }[] }[];
    expect(due.find((w) => String(w.userId) === userId)!.requestHolds.map((h) => h.key)).toEqual(["link-key-0000000004"]);
    const open = (await internal("openHolds")).answer!.result as { userId: unknown }[];
    expect(open.some((w) => String(w.userId) === userId)).toBe(true);
  });

  it("answer a broken operation with its kind, never its data", async () => {
    vi.spyOn(Wallet, "findOne").mockImplementationOnce(() => {
      throw Object.assign(new Error('E11000 dup key: { userId: ObjectId("0123456789abcdef01234567") }'), { name: "MongoServerError", code: 11000, codeName: "DuplicateKey" });
    });
    const { status, answer } = await internal("requestHoldState", [objectId(), "link-key-0000000003"]);
    expect(status).toBe(200);
    expect(answer).toEqual({ ok: false, fault: { name: "MongoServerError", codeName: "DuplicateKey", code: 11000, message: "E11000 dup key: <details>" } });
  });
});
