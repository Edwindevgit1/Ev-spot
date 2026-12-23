/*
 * The other services' records, over their APIs: what the report is given when it runs for real. Imports are relative: the
 * booking service's tests load this folder.
 */
import { BOOKING_ROUTES, SUBSCRIPTION_ROUTES, WALLET_ROUTES } from "../../constants/routes";
import { OperationClient } from "../clients/operation.client";
import type { RecordList, RecordSources } from "./records";

const OPERATIONS: Record<RecordList, ["wallet" | "booking" | "subscription", string]> = {
  "wallet.wallets": ["wallet", "records.wallets"],
  "wallet.lines": ["wallet", "records.lines"],
  "booking.bookings": ["booking", "records.bookings"],
  "booking.walkIns": ["booking", "records.walkIns"],
  "subscription.subscriptions": ["subscription", "records.subscriptions"],
};

export function serviceRecords(urls: { wallet: string; booking: string; subscription: string }, serviceKey: string): RecordSources {
  const clients = {
    wallet: new OperationClient((op) => urls.wallet + WALLET_ROUTES.operation(op), serviceKey),
    booking: new OperationClient((op) => urls.booking + BOOKING_ROUTES.operation(op), serviceKey),
    subscription: new OperationClient((op) => urls.subscription + SUBSCRIPTION_ROUTES.operation(op), serviceKey),
  };
  return {
    page: (list, after, limit, userId) => {
      const [service, operation] = OPERATIONS[list];
      // An argument left out stays left out there; one in the middle is sent as null.
      return clients[service].ask<any[]>(operation, after ?? null, limit, ...(userId ? [userId] : []));
    },
    count: (service) => clients[service].ask<number>("records.count"),
  };
}
