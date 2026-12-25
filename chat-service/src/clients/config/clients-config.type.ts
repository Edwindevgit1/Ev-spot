export type ClientsConfig = {
  /** Is the signed-in account still allowed in (not blocked)? */
  userServiceUrl: string;
  /** Whose booking or walk-in is a conversation about, and is it over? */
  bookingServiceUrl: string;
  /** Tells a person about a message they have not read. */
  notificationServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
