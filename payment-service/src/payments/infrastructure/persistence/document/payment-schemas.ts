import { CommissionTransactionSchema, CommissionTransactionSchemaClass } from "./entities/commission-transaction.schema";
import { GatewayCaptureReviewSchema, GatewayCaptureReviewSchemaClass } from "./entities/gateway-capture-review.schema";
import { GatewayPaymentClaimSchema, GatewayPaymentClaimSchemaClass } from "./entities/gateway-payment-claim.schema";
import { RevenueEntrySchema, RevenueEntrySchemaClass } from "./entities/revenue-entry.schema";
import { SubscriptionPaymentSchema, SubscriptionPaymentSchemaClass } from "./entities/subscription-payment.schema";

/** What this service keeps that used to be the server's: money and its records. Plans are the subscription service's. */
export const PAYMENT_SCHEMAS = [
  { name: SubscriptionPaymentSchemaClass.name, schema: SubscriptionPaymentSchema },
  { name: RevenueEntrySchemaClass.name, schema: RevenueEntrySchema },
  { name: CommissionTransactionSchemaClass.name, schema: CommissionTransactionSchema },
  { name: GatewayCaptureReviewSchemaClass.name, schema: GatewayCaptureReviewSchema },
  { name: GatewayPaymentClaimSchemaClass.name, schema: GatewayPaymentClaimSchema },
];
