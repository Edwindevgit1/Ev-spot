import type { IWalletMeta } from "../../domain/wallet-meta";

export abstract class WalletMetaRepository {
  abstract ready(): Promise<IWalletMeta | null>;

  /** Writes the note unless there is one already. */
  abstract markReady(source: IWalletMeta["source"]): Promise<void>;
}
