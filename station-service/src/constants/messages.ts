export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  ACCESS_DENIED: "You do not have access to this.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
} as const;

export const STATION_MESSAGES = {
  FETCHED: "Stations fetched.",
  CREATED: "Station added.",
  UPDATED: "Station updated.",
  RESUBMITTED: "Station sent for review again.",
  DELETED: "Station deleted.",
  DELETE_BLOCKED: "An admin has blocked this station, so you cannot delete it. Contact support if you need it removed.",
  REJECTED_LOCKED: "A rejected station cannot be edited or sent again. If the problem is fixed, submit a new application instead.",
  RESUBMIT_NOT_ALLOWED: "Only a rejected or corrected station can be sent for review again.",
  NOT_FOUND: "Station not found.",
  REVIEWED: "Station review saved.",
  PROVIDER_INVALID: "Choose whether you are a house owner or a station owner.",
  REVIEW_INVALID: "Choose Approved, Rejected or Needs correction.",
  NOTE_REQUIRED: "Add a note explaining what the owner needs to correct.",
  NOTE_INVALID: "The note must be 500 characters or fewer.",
  REVIEW_QUEUE_FILTER_INVALID: "Choose a valid review status to filter by.",
  BLOCK_REASON_INVALID: "Add a reason for blocking (3 to 500 characters). The owner will see it.",
  BLOCKED: "Station blocked.",
  UNBLOCKED: "Station unblocked.",
  OWNER_ONLY: "Only station owners can list charging stations.",
  OWNER_NOT_APPROVED: "Your owner account must be approved by an admin before you can add stations.",
  NAME_INVALID: "Enter a station name of 2 to 80 characters.",
  ADDRESS_INVALID: "Enter the station address (5 to 200 characters).",
  LOCATION_INVALID: "Pick a valid location on the map.",
  TARIFF_INVALID: "Enter the price per kWh from ₹1 to ₹100.",
  CONNECTOR_INVALID: "Add 1 to 6 connectors, each with a type from the list and a power between 0 and 500 kW.",
  STATUS_INVALID: "Choose a valid status.",
} as const;

export const ADMIN_MESSAGES = {
  OWNER_NOT_FOUND: "Station owner not found.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
