/* Between table rows and the wallet's records. Dates and ids inside the JSON columns are kept as text. */
import { ObjectId } from "bson";
import type { IEnergyMarker, IRequestHold, IWallet, IWalletTransaction } from "../../../../domain/wallet";

export const newId = (): string => new ObjectId().toHexString();
export const oid = (value: string): ObjectId => new ObjectId(value);

export interface WalletRow {
  id: string;
  user_id: string;
  balance_paise: number;
  request_holds: any[];
  energy_markers: any[];
  energy_fences: { key: string; gen: number }[];
  marker_seq: number;
  marker_floor: number;
  created_at: Date;
  updated_at: Date;
}

const date = (v: unknown): Date | undefined => (v ? new Date(v as string) : undefined);
/** Leaves out what is not set, so a record says only what it knows. */
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T;

export const holdFrom = (h: any): IRequestHold => defined({ ...h, at: date(h.at), retryAt: date(h.retryAt), bookingId: h.bookingId ? oid(h.bookingId) : undefined });
export const markerFrom = (m: any): IEnergyMarker => ({ ...m, at: new Date(m.at) });

export const walletFrom = (r: WalletRow): IWallet => ({
  _id: oid(r.id),
  userId: oid(r.user_id),
  balancePaise: r.balance_paise,
  requestHolds: r.request_holds.map(holdFrom),
  energyMarkers: r.energy_markers.map(markerFrom),
  energyFences: r.energy_fences,
  markerSeq: r.marker_seq,
  markerFloor: r.marker_floor,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface LineRow {
  id: string;
  user_id: string;
  type: IWalletTransaction["type"];
  direction: IWalletTransaction["direction"];
  amount_paise: number;
  balance_after_paise: number;
  note: string;
  booking_id: string | null;
  request_key: string | null;
  created_at: Date;
  updated_at: Date;
}

export const lineFrom = (r: LineRow): IWalletTransaction => ({
  _id: oid(r.id),
  userId: oid(r.user_id),
  type: r.type,
  direction: r.direction,
  amountPaise: r.amount_paise,
  balanceAfterPaise: r.balance_after_paise,
  note: r.note,
  ...(r.booking_id ? { bookingId: oid(r.booking_id) } : {}),
  ...(r.request_key === null ? {} : { requestKey: r.request_key }),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
