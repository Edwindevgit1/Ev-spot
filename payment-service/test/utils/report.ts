/*
 * The reconciliation report over this service's, the subscription service's and the wallet's records, each read through its
 * own API: what a payment leaves must agree in it. There are no bookings and no walk-ins here.
 */
import mongoose from "mongoose";
import type { ClientsConfig } from "../../src/clients/config/clients-config.type";
import clientsConfig from "../../src/clients/config/clients.config";
import { usePaymentDatabase, useRecordSources } from "../../src/reconciliation/records";
import { reconcile } from "../../src/reconciliation/report";
import { serviceRecords } from "../../src/reconciliation/sources";
import type { TestSubscriptions } from "./subscription-service";
import type { TestWallet } from "./wallet-service";

export interface Finding {
  code: string;
  severity: string;
  amountPaise?: number;
  refs: { userId?: string; captureIds?: string[] };
}
type Reconcile = (now: Date, graceMs: number) => Promise<{ findings: Finding[] }>;

export async function reportOver(wallet: TestWallet, subscriptions: TestSubscriptions): Promise<Reconcile> {
  const services = serviceRecords({ wallet: wallet.url, booking: "http://127.0.0.1:1", subscription: subscriptions.url }, (clientsConfig() as ClientsConfig).internalServiceKey);
  useRecordSources({
    page: async (list, after, limit, userId) => (list.startsWith("booking.") ? [] : await services.page(list, after, limit, userId)),
    count: async (service) => (service === "booking" ? 0 : await services.count(service)),
  });
  return async (now, graceMs) => {
    usePaymentDatabase(mongoose.connection.db!);
    return await reconcile(now, graceMs);
  };
}
