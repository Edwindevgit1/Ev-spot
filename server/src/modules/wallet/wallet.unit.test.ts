/*
 * Unit tests for wallet balance rules and top-up validation. The repository is a mock: the atomic "debit only if the
 * balance covers it" lives in the database query and is tested against a real database in booking.test.ts.
 */
import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "../../shared/constants/errorCodes.js";
import { WALLET_MESSAGES } from "../../shared/constants/messages.js";
import { AppError } from "../../shared/errors/AppError.js";
import { MAX_TOPUP_RUPEES, MIN_TOPUP_RUPEES } from "../booking/constants/booking.constants.js";
import { totalsFrom, WalletService } from "./services/wallet.service.js";
import { topUpSchema } from "./validations/wallet.validations.js";

function makeWallet(topUpEnabled = true) {
  const repo = {
    credit: vi.fn(async (_userId: string, amount: number) => ({ balancePaise: 10_000 + amount })),
    debit: vi.fn(),
    record: vi.fn().mockResolvedValue("tx-1"),
  };
  return { repo, service: new WalletService(repo as never, topUpEnabled) };
}

describe("totalsFrom: wallet totals", () => {
  it("counts top-ups, refunds and earnings as credits, and booking and plan payments as debits", () => {
    expect(totalsFrom({ topup: 50_000, refund: 3_000, earning: 2_000, booking: 25_200, subscription: 4_000 })).toEqual({
      topUpsPaise: 50_000,
      refundsPaise: 3_000,
      earningsPaise: 2_000,
      creditsPaise: 55_000,
      debitsPaise: 29_200,
    });
  });

  it("is all zeros for a new wallet", () => {
    expect(totalsFrom({ topup: 0, refund: 0, earning: 0, booking: 0, subscription: 0 })).toEqual({ topUpsPaise: 0, refundsPaise: 0, earningsPaise: 0, creditsPaise: 0, debitsPaise: 0 });
  });
});

describe("WalletService", () => {
  it("tops up in rupees, stores paise, and records the new balance", async () => {
    const { service, repo } = makeWallet();
    const wallet = await service.topUp("u1", 250);
    expect(repo.credit).toHaveBeenCalledWith("u1", 25_000);
    expect(wallet.balancePaise).toBe(35_000);
    expect(repo.record).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", type: "topup", direction: "credit", amountPaise: 25_000, balanceAfterPaise: 35_000 }));
  });

  it("refuses a top-up where test top-ups are switched off (production), and moves no money", async () => {
    const { service, repo } = makeWallet(false);
    const error = await service.topUp("u1", 250).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(503);
    expect((error as AppError).message).toBe(WALLET_MESSAGES.TOPUP_UNAVAILABLE);
    expect(repo.credit).not.toHaveBeenCalled();
  });

  it("pays from the wallet and records a debit with the balance after", async () => {
    const { service, repo } = makeWallet();
    repo.debit.mockResolvedValue({ balancePaise: 7_000 });
    const bookingId = new mongoose.Types.ObjectId();

    const txId = await service.pay("u1", 3_000, bookingId);

    expect(txId).toBe("tx-1");
    expect(repo.record).toHaveBeenCalledWith(
      expect.objectContaining({ type: "booking", direction: "debit", amountPaise: 3_000, balanceAfterPaise: 7_000, bookingId, note: WALLET_MESSAGES.BOOKING_PAID_NOTE }),
    );
  });

  it("refuses a payment the balance does not cover, and records nothing", async () => {
    const { service, repo } = makeWallet();
    // The repository's conditional debit matched nothing: the balance was too low.
    repo.debit.mockResolvedValue(null);

    const error = await service.pay("u1", 999_999, new mongoose.Types.ObjectId()).catch((e: unknown) => e);
    expect((error as AppError).code).toBe(ERROR_CODES.INSUFFICIENT_BALANCE);
    expect((error as AppError).statusCode).toBe(400);
    expect(repo.record).not.toHaveBeenCalled();
  });

  it("records a refund to the driver and an earning to the owner as credits", async () => {
    const { service, repo } = makeWallet();
    const bookingId = new mongoose.Types.ObjectId();
    await service.refund("driver", 3_000, bookingId);
    await service.earn("owner", 25_200, bookingId);
    expect(repo.record).toHaveBeenNthCalledWith(1, expect.objectContaining({ userId: "driver", type: "refund", direction: "credit", amountPaise: 3_000 }));
    expect(repo.record).toHaveBeenNthCalledWith(2, expect.objectContaining({ userId: "owner", type: "earning", direction: "credit", amountPaise: 25_200 }));
  });
});

describe("topUpSchema: payment amount validation", () => {
  const parse = (body: unknown) => topUpSchema.safeParse({ body });

  it("accepts whole rupees from the minimum to the maximum", () => {
    expect(parse({ amountRupees: MIN_TOPUP_RUPEES }).success).toBe(true);
    expect(parse({ amountRupees: 500 }).success).toBe(true);
    expect(parse({ amountRupees: MAX_TOPUP_RUPEES }).success).toBe(true);
  });

  it.each([
    ["below the minimum", MIN_TOPUP_RUPEES - 1],
    ["above the maximum", MAX_TOPUP_RUPEES + 1],
    ["zero", 0],
    ["negative", -100],
    ["a fraction of a rupee", 10.5],
    ["a string", "100"],
    ["missing", undefined],
    ["not a finite number", Number.POSITIVE_INFINITY],
  ])("rejects an amount that is %s", (_label, amountRupees) => {
    const result = parse({ amountRupees });
    expect(result.success).toBe(false);
  });

  it("rejects unknown fields, so a client cannot slip in its own balance", () => {
    expect(parse({ amountRupees: 100, balancePaise: 1_000_000 }).success).toBe(false);
  });
});
