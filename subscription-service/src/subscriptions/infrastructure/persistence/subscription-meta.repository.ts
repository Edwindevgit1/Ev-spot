import type { ISubscriptionMeta } from "../../domain/subscription-meta";

export abstract class SubscriptionMetaRepository {
  abstract ready(): Promise<ISubscriptionMeta | null>;

  /** Writes the note unless there is one already. */
  abstract markReady(source: ISubscriptionMeta["source"]): Promise<void>;
}
