import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../../../../../database/database.service";
import { WalletRecordsRepository } from "../../wallet-records.repository";
import { holdFrom, lineFrom, type LineRow, markerFrom, oid, type WalletRow } from "../mappers/wallet.mapper";

/** The most records one call answers. */
const REPORT_PAGE = 2000;

const pick = <T extends object, K extends keyof T>(o: T, keys: readonly K[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

@Injectable()
export class WalletRecordsRelationalRepository implements WalletRecordsRepository {
  constructor(private readonly database: DatabaseService) {}

  async wallets(after: unknown, limit: unknown, userId: unknown): Promise<object[]> {
    return (await this.page<WalletRow>("wallets", after, limit, userId)).map((r) => ({
      _id: oid(r.id),
      userId: oid(r.user_id),
      balancePaise: r.balance_paise,
      updatedAt: r.updated_at,
      requestHolds: r.request_holds.map((h) => pick(holdFrom(h), ["key", "state", "cycle", "at", "bookingId", "owesLines"])),
      energyMarkers: r.energy_markers.map((m) => pick(markerFrom(m), ["key", "amountPaise", "at", "settled"])),
    }));
  }

  async lines(after: unknown, limit: unknown, userId: unknown): Promise<object[]> {
    return (await this.page<LineRow>("wallet_transactions", after, limit, userId)).map((r) =>
      pick(lineFrom(r), ["_id", "userId", "type", "direction", "amountPaise", "bookingId", "requestKey", "note", "createdAt"]),
    );
  }

  async count(): Promise<number> {
    const { rows } = await this.database.query<{ n: number }>("SELECT (SELECT count(*) FROM wallets) + (SELECT count(*) FROM wallet_transactions) AS n");
    return rows[0]!.n;
  }

  private async page<Row extends object>(table: "wallets" | "wallet_transactions", after: unknown, limit: unknown, userId: unknown): Promise<Row[]> {
    const size = Math.min(Math.max(Number(limit) || REPORT_PAGE, 1), REPORT_PAGE);
    const { rows } = await this.database.query<Row>(`SELECT * FROM ${table} WHERE ($1::text IS NULL OR user_id = $1) AND id > $2 ORDER BY id LIMIT $3`, [
      userId ? String(userId) : null,
      after ? String(after) : "",
      size,
    ]);
    return rows;
  }
}
