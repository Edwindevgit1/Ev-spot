/** The one note that says this database holds the platform's wallets: brought over, or there were none to bring. */
export const READY_ID = "wallets-ready";

export interface IWalletMeta {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}
