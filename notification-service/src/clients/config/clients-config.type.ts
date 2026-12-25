export type ClientsConfig = {
  /** Is the signed-in account still allowed in (not blocked)? */
  userServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
