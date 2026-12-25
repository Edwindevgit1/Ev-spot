export type PaymentsConfig = {
  /** Test plan payments are on, and what they bring in is stored as simulated. The same value as on the wallet service. */
  simulated: boolean;
  /** Signs and verifies gateway payments and webhooks. Without it, gateway payments are refused. */
  gatewaySecret?: string;
  /** How often payments and top-ups that stopped half way are finished. 0 turns it off. */
  sweepIntervalMs: number;
};
