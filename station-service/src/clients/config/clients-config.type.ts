export type ClientsConfig = {
  /** The user service: who the signed-in account is, owners' contact details and drivers' cars. */
  userServiceUrl: string;
  /** The subscription service: which owners have a live plan, so whose stations are shown. */
  subscriptionServiceUrl: string;
  /** The notification service, which tells owners about reviews and blocks. */
  notificationServiceUrl: string;
  /** Proves that a call between EV Spot services comes from one of them. */
  internalServiceKey: string;
  /** OSRM routing server for driving directions. */
  osrmUrl: string;
  /** OSRM server with the foot (walking) profile. Unset: the driving one, which must then serve foot too. */
  osrmWalkingUrl: string;
};
