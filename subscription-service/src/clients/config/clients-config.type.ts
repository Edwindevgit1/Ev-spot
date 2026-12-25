export type ClientsConfig = {
  /** Who the signed-in account is, and who owners are. */
  userServiceUrl: string;
  /** Plan payments, revenue and commissions. */
  paymentServiceUrl: string;
  /** Stores and shows notices. */
  notificationServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
};
