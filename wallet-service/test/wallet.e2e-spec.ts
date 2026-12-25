/*
 * The wallet over HTTP: an account's own balance, the operations the other services call, and the guard that stops
 * anything being served before the older wallets are here. The real app and a throwaway PostgreSQL database.
 */
import { ObjectId } from "bson";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigService } from "@nestjs/config";
import { ImportGateService } from "../src/legacy-import/import-gate.service";
import { READY_ID } from "../src/wallets/domain/wallet-meta";
import { WalletRelationalRepository } from "../src/wallets/infrastructure/persistence/relational/repositories/wallet.repository";
import { WalletMetaRelationalRepository } from "../src/wallets/infrastructure/persistence/relational/repositories/wallet-meta.repository";
import { WalletMetaRepository } from "../src/wallets/infrastructure/persistence/wallet-meta.repository";
import { objectId, setupIntegration } from "./utils/integration";
import { Wallet, WalletMeta, WalletTransaction } from "./utils/wallet-models";

const { app, nest, signedIn, internal } = await setupIntegration("evspot_wallet_test");
const funded = async (userId: string, balancePaise: number) => await Wallet.create({ userId, balancePaise });
const balanceOf = async (userId: string) => (await Wallet.findOne({ userId }))!.balancePaise;

afterEach(() => vi.restoreAllMocks());

// First: the marker is not there yet, so the gate is what answers.
describe("before the older wallets are here", () => {
  it("serves nothing until the import has said so, and then does not ask again", async () => {
    const { agent } = signedIn();
    const res = await agent.get("/wallet");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("NOT_IMPORTED");
    expect((await agent.post("/wallet/topup").send({ amountRupees: 100 })).status).toBe(503);
    expect((await internal("balanceOf", [objectId()])).status).toBe(503);
    expect(await Wallet.countDocuments()).toBe(0);

    await WalletMeta.create({ _id: READY_ID, source: "import", at: new Date() });
    expect((await agent.get("/wallet")).status).toBe(200);
    const asked = vi.spyOn(WalletMetaRelationalRepository.prototype, "ready");
    expect((await agent.get("/wallet")).status).toBe(200);
    expect(asked).not.toHaveBeenCalled();
  });

  it("takes the operator's word that there was never an older database", async () => {
    await WalletMeta.deleteMany({});
    const gate = (noLegacyData: boolean) => new ImportGateService(nest.get(WalletMetaRepository), new ConfigService({ legacy: { noLegacyData } }));
    await expect(gate(false).assertReady()).rejects.toMatchObject({ statusCode: 503, code: "NOT_IMPORTED" });
    await gate(true).assertReady();
    expect(await WalletMeta.findById(READY_ID)).toMatchObject({ source: "fresh" });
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

describe("money added through the payment provider", () => {
  const lines = async (userId: string) => await WalletTransaction.countDocuments({ userId, type: "topup" });

  it("is added once per payment, with its history line, however many ask at once", async () => {
    const userId = objectId();
    const answers = await Promise.all(Array.from({ length: 12 }, () => internal("topUpOnce", [userId, 50_000, "topup:a"])));
    expect(answers.map((a) => a.answer!.result.added).filter(Boolean)).toHaveLength(1);
    for (const a of answers) expect(a.answer).toMatchObject({ ok: true, result: { balancePaise: 50_000 } });
    expect((await internal("topUpOnce", [userId, 10_000, "topup:b"])).answer).toMatchObject({ result: { added: true, balancePaise: 60_000 } });
    expect(await balanceOf(userId)).toBe(60_000);
    expect(await lines(userId)).toBe(2);
  });

  it("refuses the same payment with another amount, and an amount that is none", async () => {
    const userId = objectId();
    await internal("topUpOnce", [userId, 50_000, "topup:a"]);
    expect((await internal("topUpOnce", [userId, 60_000, "topup:a"])).answer).toMatchObject({ ok: false, error: { status: 409 } });
    for (const args of [
      [userId, 0, "k"],
      [userId, -5, "k"],
      [userId, 1.5, "k"],
      [userId, "100", "k"],
      [userId, 100, ""],
    ])
      expect((await internal("topUpOnce", args)).answer, JSON.stringify(args)).toMatchObject({ ok: false, error: { status: 400 } });
    expect(await balanceOf(userId)).toBe(50_000);
    expect(await lines(userId)).toBe(1);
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
    vi.spyOn(WalletRelationalRepository.prototype, "holdEntry").mockImplementationOnce(async () => {
      throw Object.assign(new Error("duplicate key value: Key (user_id)=(0123456789abcdef01234567) already exists"), { name: "error", code: "23505" });
    });
    const { status, answer } = await internal("requestHoldState", [objectId(), "link-key-0000000003"]);
    expect(status).toBe(200);
    expect(answer).toEqual({ ok: false, fault: { name: "error", message: "duplicate key value: Key (user_id)=(<id>) already exists" } });
  });
});
