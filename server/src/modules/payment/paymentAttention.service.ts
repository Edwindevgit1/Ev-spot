import type { QueryFilter } from "mongoose";
import type { PayableSession, SessionAdapter } from "./energyPayment.service.js";
import { type IAttentionItemDTO, type IAttentionListDTO, toAttentionItem } from "./ownerPaymentView.js";

/** The most sessions one list holds. More than this are reported as truncated, never silently dropped. */
export const ATTENTION_LIMIT = 100;

/** Looks up display names for driver ids. Names only: nothing else about a driver is read. */
export type DriverNames = (ids: string[]) => Promise<Map<string, string>>;

/*
 * Phase 7d: the sessions an admin may need to look at: every booking and walk-in still waiting for its energy payment, oldest first,
 * with whether a payment attempt holds it and whether a write-off would be accepted. Read-only. It lists what the engine already
 * records; it decides nothing (the write-off endpoint re-checks everything in its own update).
 */
export class PaymentAttentionService {
  constructor(
    private readonly _adapters: SessionAdapter[],
    private readonly _driverNames: DriverNames,
    private readonly _now: () => Date = () => new Date(),
  ) {}

  async list(): Promise<IAttentionListDTO> {
    const now = this._now();
    let truncated = false;
    const rows: { a: SessionAdapter; s: PayableSession }[] = [];
    for (const a of this._adapters) {
      const found = await a.model
        .find({ status: "awaiting_payment" } as unknown as QueryFilter<PayableSession>)
        .sort({ updatedAt: 1 })
        .limit(ATTENTION_LIMIT + 1);
      if (found.length > ATTENTION_LIMIT) truncated = true;
      for (const s of found.slice(0, ATTENTION_LIMIT)) if (a.dueOf(s) > 0) rows.push({ a, s });
    }
    const names = await this._driverNames([...new Set(rows.map((r) => r.s.userId.toString()))]);
    const items: IAttentionItemDTO[] = rows.map(({ a, s }) => toAttentionItem(a, s, names.get(s.userId.toString()) ?? "Unknown driver", now));
    items.sort((x, y) => Date.parse(x.awaitingSince) - Date.parse(y.awaitingSince));
    if (items.length > ATTENTION_LIMIT) truncated = true;
    return { items: items.slice(0, ATTENTION_LIMIT), truncated };
  }
}
