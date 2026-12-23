/** Every header EV Spot's services use among themselves starts with this. None is ever accepted from outside. */
export const INTERNAL_HEADER_PREFIX = "x-evspot-";
/** The exception: chargers prove who they are with it. Only the charging service's /charger addresses get it. */
export const CHARGER_KEY_HEADER = "x-evspot-charger-key";

/** Who the gateway found the caller to be. Written by the gateway only, after it has checked the token. */
export const USER_ID_HEADER = "x-evspot-user-id";
export const USER_ROLE_HEADER = "x-evspot-user-role";

export const REQUEST_ID_HEADER = "x-request-id";
