export type ChargingConfig = {
  /** How often energy readings that the booking service has not taken yet are sent again. 0 turns the timer off. */
  reportRetryIntervalMs: number;
};
