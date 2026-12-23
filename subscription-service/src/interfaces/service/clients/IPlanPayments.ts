import type { IPaymentDTO } from "../../../dtos/subscription.dto";

/** What the payment service says about one subscription's payments, and about paying at all. */
export interface IPaymentView {
  openPayment: IPaymentDTO | null;
  testPaymentsEnabled: boolean;
  paymentsConfigured: boolean;
}

type Mode = "live" | "simulated" | "unclassified";
export interface IMoneyTotals {
  revenue: Record<Mode, { totalPaise: number; count: number }>;
  commission: Record<Mode, { grossPaise: number; commissionPaise: number; count: number }>;
}

/** What this service asks of the payment service, which keeps every plan payment, the revenue and the commissions. */
export interface IPlanPayments {
  /** With null: only whether paying is possible. */
  view(subscriptionId: string | null): Promise<IPaymentView>;
  list(ownerId: string): Promise<IPaymentDTO[]>;
  /** The selection is over: open orders nothing was taken for are given up, and money taken for it is returned. */
  abandon(subscriptionId: string, reason: string): Promise<void>;
  totals(): Promise<IMoneyTotals>;
  /** How many plan and subscription records are still in the payment service's database, from when it kept them. */
  legacyPlanCount(): Promise<number>;
}
