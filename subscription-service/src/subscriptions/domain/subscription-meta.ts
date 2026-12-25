/** The one note that says this database holds the platform's plans: brought over, or there were none to bring. */
export const READY_ID = "plans-ready";

export interface ISubscriptionMeta {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}
