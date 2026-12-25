export type StationNoticesConfig = {
  /** How often notices the notification service has not taken yet are sent again. 0 turns the timer off. */
  retryIntervalMs: number;
};
