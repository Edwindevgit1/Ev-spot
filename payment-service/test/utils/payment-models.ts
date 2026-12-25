/*
 * This service's records as mongoose models on the test's own connection (`mongoose.connect`), so that a test can set up and
 * read what the running app stores, and the app's repositories over them.
 */
import "reflect-metadata";
import mongoose from "mongoose";
import { NotificationOutboxSchema, NotificationOutboxSchemaClass } from "../../src/notifications/infrastructure/persistence/document/entities/notification-outbox.schema";
import { CommissionTransactionSchema, CommissionTransactionSchemaClass } from "../../src/payments/infrastructure/persistence/document/entities/commission-transaction.schema";
import { GatewayCaptureReviewSchema, GatewayCaptureReviewSchemaClass } from "../../src/payments/infrastructure/persistence/document/entities/gateway-capture-review.schema";
import { GatewayPaymentClaimSchema, GatewayPaymentClaimSchemaClass } from "../../src/payments/infrastructure/persistence/document/entities/gateway-payment-claim.schema";
import { PaymentMetaSchema, PaymentMetaSchemaClass } from "../../src/payments/infrastructure/persistence/document/entities/payment-meta.schema";
import { RevenueEntrySchema, RevenueEntrySchemaClass } from "../../src/payments/infrastructure/persistence/document/entities/revenue-entry.schema";
import { SubscriptionPaymentSchema, SubscriptionPaymentSchemaClass } from "../../src/payments/infrastructure/persistence/document/entities/subscription-payment.schema";
import { PaymentFiguresDocumentRepository } from "../../src/payments/infrastructure/persistence/document/repositories/payment-figures.repository";
import { PaymentMetaDocumentRepository } from "../../src/payments/infrastructure/persistence/document/repositories/payment-meta.repository";
import { PaymentDocumentRepository } from "../../src/payments/infrastructure/persistence/document/repositories/payment.repository";
import { WalletTopUpSchema, WalletTopUpSchemaClass } from "../../src/top-ups/infrastructure/persistence/document/entities/wallet-top-up.schema";

export { READY_ID } from "../../src/payments/domain/payment-meta";

export const SubscriptionPayment = mongoose.model(SubscriptionPaymentSchemaClass.name, SubscriptionPaymentSchema);
export const RevenueEntry = mongoose.model(RevenueEntrySchemaClass.name, RevenueEntrySchema);
export const CommissionTransaction = mongoose.model(CommissionTransactionSchemaClass.name, CommissionTransactionSchema);
export const GatewayCaptureReview = mongoose.model(GatewayCaptureReviewSchemaClass.name, GatewayCaptureReviewSchema);
export const GatewayPaymentClaim = mongoose.model(GatewayPaymentClaimSchemaClass.name, GatewayPaymentClaimSchema);
export const PaymentMeta = mongoose.model(PaymentMetaSchemaClass.name, PaymentMetaSchema);
export const WalletTopUp = mongoose.model(WalletTopUpSchemaClass.name, WalletTopUpSchema);
export const NotificationOutbox = mongoose.model(NotificationOutboxSchemaClass.name, NotificationOutboxSchema);

export const paymentRepository = () => new PaymentDocumentRepository(SubscriptionPayment, RevenueEntry, CommissionTransaction, GatewayCaptureReview, GatewayPaymentClaim);
export const paymentFiguresRepository = () => new PaymentFiguresDocumentRepository(RevenueEntry, CommissionTransaction);
export const paymentMetaRepository = () => new PaymentMetaDocumentRepository(PaymentMeta);
