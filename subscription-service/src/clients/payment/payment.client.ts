/** A plan payment as the payment service describes it. Passed on to the owner as it is. */
export interface PlanPayment {
  id: string;
  ownerId: string;
  subscriptionId: string;
  kind: "initial" | "renewal";
  amountPaise: number;
  status: "created" | "paid" | "failed";
  providerOrderId: string;
  providerPaymentId: string | null;
  mode: "simulated" | "live" | null;
  failureReason: string | null;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
}

/** What the payment service says about one subscription's payments, and about paying at all. */
export interface PaymentView {
  openPayment: PlanPayment | null;
  testPaymentsEnabled: boolean;
  paymentsConfigured: boolean;
}

type Mode = "live" | "simulated" | "unclassified";

export interface MoneyTotals {
  revenue: Record<Mode, { totalPaise: number; count: number }>;
  commission: Record<Mode, { grossPaise: number; commissionPaise: number; count: number }>;
}

/** What this service asks of the payment service, which keeps every plan payment, the revenue and the commissions. */
export abstract class PaymentClient {
  /** With null: only whether paying is possible. */
  abstract view(subscriptionId: string | null): Promise<PaymentView>;

  abstract list(ownerId: string): Promise<PlanPayment[]>;

  /** The selection is over: open orders nothing was taken for are given up, and money taken for it is returned. */
  abstract abandon(subscriptionId: string, reason: string): Promise<void>;

  abstract totals(): Promise<MoneyTotals>;

  /** How many plan and subscription records are still in the payment service's database, from when it kept them. */
  abstract legacyPlanCount(): Promise<number>;
}
