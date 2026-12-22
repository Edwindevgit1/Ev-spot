/*
 * How the wallet service's answers reach this server. A refusal is final; no answer is not, and must never be taken for
 * one: a plan payment left unfinished is finished later, by the same keyed operations.
 */
import express from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../shared/errors/AppError.js";
import { errorMiddleware } from "../../shared/middlewares/error.middleware.js";
import { WalletClient, WalletUnavailableError } from "./wallet.client.js";

const { EJSON, ObjectId } = mongoose.mongo.BSON;
const wallet = new WalletClient("http://wallet.test", "key");
const answers = (body: unknown, status = 200) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(typeof body === "string" ? body : EJSON.stringify(body as object, { relaxed: true }), { status }));
const failure = () =>
  wallet.balanceOf("u").then(
    () => null,
    (e: unknown) => e as Error,
  );

afterEach(() => vi.restoreAllMocks());

describe("WalletClient", () => {
  it("sends arguments by position with the service key, leaving out what was not given", async () => {
    const fetched = answers({ ok: true, result: null });
    await wallet.refundOnce("u", 100, "plan:1#refund", undefined, "Returned", 3);
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe("http://wallet.test/internal/wallet/refundOnce");
    expect((init!.headers as Record<string, string>)["x-evspot-service-key"]).toBe("key");
    const sent = EJSON.parse(init!.body as string, { relaxed: true }) as { count: number; args: Record<string, unknown> };
    expect(sent.count).toBe(6);
    expect(Object.keys(sent.args)).toEqual(["0", "1", "2", "4", "5"]);
  });

  it("gets ids and times back as ids and times", async () => {
    const row = { _id: new ObjectId(), createdAt: new Date("2030-01-02T03:04:05Z") };
    answers({ ok: true, result: [row] });
    const [got] = await wallet.listTransactions("u", 1);
    expect(got!._id.toString()).toBe(row._id.toString());
    expect(got!.createdAt).toEqual(row.createdAt);
  });

  it("turns a refusal into an AppError with its status and code", async () => {
    answers({ ok: false, error: { status: 400, code: "INSUFFICIENT_BALANCE", message: "Not enough money" } });
    const e = await failure();
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ statusCode: 400, code: "INSUFFICIENT_BALANCE" });
  });

  it.each([
    ["an error status", () => answers("nope", 503)],
    ["an unreadable answer", () => answers("<html>")],
    ["an answer of the wrong shape", () => answers({ ok: false })],
    ["no connection", () => vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"))],
  ])("says the service did not answer for %s, which a browser is told as 503", async (_case, arrange) => {
    arrange();
    const e = await failure();
    expect(e).toBeInstanceOf(WalletUnavailableError);
    expect(e).not.toBeInstanceOf(AppError);

    const app = express();
    app.get("/", () => {
      throw e;
    });
    app.use(errorMiddleware);
    const res = await request(app).get("/");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(JSON.stringify(res.body)).not.toContain("wallet.test");
  });
});
