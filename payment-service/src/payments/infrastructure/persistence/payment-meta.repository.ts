import type { PaymentMetaSource } from "../../domain/payment-meta";

export abstract class PaymentMetaRepository {
  /** Whether the older plan payments are known to be here. */
  abstract ready(): Promise<boolean>;

  /** Notes that they are. The first note stays. */
  abstract markReady(source: PaymentMetaSource): Promise<void>;

  /** How many plan records are still in this database, from before they moved to the subscription service. */
  abstract movedPlanCount(): Promise<number>;
}
