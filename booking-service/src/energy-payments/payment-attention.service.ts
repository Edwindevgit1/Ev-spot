import { Inject, Injectable } from "@nestjs/common";
import { CustomerDirectoryService } from "../clients/user/customer-directory.service";
import type { PayableSession } from "./domain/payable-session";
import type { AttentionItemDto, AttentionListDto } from "./dto/payment-attention.dto";
import { toAttentionItem } from "./owner-payment-view";
import { SESSION_ADAPTERS, type SessionAdapter } from "./session-adapters";

/** The most sessions one list holds. More than this are reported as truncated, never silently dropped. */
export const ATTENTION_LIMIT = 100;

/*
 * Phase 7d: the sessions an admin may need to look at: every booking and walk-in still waiting for its energy payment, oldest first,
 * with whether a payment attempt holds it and whether a write-off would be accepted. Read-only. It lists what the engine already
 * records; it decides nothing (the write-off endpoint re-checks everything in its own update).
 */
@Injectable()
export class PaymentAttentionService {
  constructor(
    @Inject(SESSION_ADAPTERS) private readonly adapters: SessionAdapter[],
    private readonly customerDirectoryService: CustomerDirectoryService,
  ) {}

  async list(): Promise<AttentionListDto> {
    const now = new Date();
    let truncated = false;
    const rows: { a: SessionAdapter; s: PayableSession }[] = [];
    for (const a of this.adapters) {
      const found = await a.model
        .find({ status: "awaiting_payment" })
        .sort({ updatedAt: 1 })
        .limit(ATTENTION_LIMIT + 1);
      if (found.length > ATTENTION_LIMIT) truncated = true;
      for (const s of found.slice(0, ATTENTION_LIMIT)) if (a.dueOf(s) > 0) rows.push({ a, s });
    }
    // Names only: nothing else about a driver is used.
    const names = await this.customerDirectoryService.customers([...new Set(rows.map((r) => r.s.userId.toString()))]);
    const items: AttentionItemDto[] = rows.map(({ a, s }) => toAttentionItem(a, s, names.get(s.userId.toString())?.name ?? "Unknown driver", now));
    items.sort((x, y) => Date.parse(x.awaitingSince) - Date.parse(y.awaitingSince));
    if (items.length > ATTENTION_LIMIT) truncated = true;
    return { items: items.slice(0, ATTENTION_LIMIT), truncated };
  }
}
