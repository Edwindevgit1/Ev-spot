export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  ACCESS_DENIED: "You do not have access to this.",
  AGENT_KEY_INVALID: "This request could not be verified.",
  SERVICE_KEY_INVALID: "This request could not be verified.",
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
  CHANGE_DECISION_INVALID: "Choose Approve or Reject.",
  CHANGE_NOTE_REQUIRED: "Add a note explaining why the changes are rejected.",
  CHANGE_OUTDATED: "The owner has changed this request. Reload the page and review it again.",
  CHANGE_WAITING: "Approve or reject the requested changes first.",
  REVIEW_QUEUE_FILTER_INVALID: "Choose a valid review status to filter by.",
  BLOCK_REASON_INVALID: "Add a reason for blocking (3 to 500 characters). The owner will see it.",
  BLOCKED: "Station blocked.",
  UNBLOCKED: "Station unblocked.",
  OWNER_ONLY: "Only station owners can list charging stations.",
  OWNER_NOT_APPROVED: "Your owner account must be approved by an admin before you can add stations.",
  PLAN_REQUIRED: "Take a subscription plan first. You can add stations only with an active plan.",
  NAME_INVALID: "Enter a station name of 2 to 80 characters.",
  ADDRESS_INVALID: "Enter the station address (5 to 200 characters).",
  LOCATION_INVALID: "Pick a valid location on the map.",
  TARIFF_INVALID: "Enter the price per kWh from ₹1 to ₹100.",
  CONNECTOR_INVALID: "Add 1 to 6 connectors, each with a type from the list and a power between 0 and 500 kW.",
  STATUS_INVALID: "Choose a valid status.",
} as const;

/** What an owner is told when an admin decides about their station. */
export const STATION_NOTICES = {
  CHANGE_APPROVED_TITLE: "Station changes approved",
  CHANGE_APPROVED_BODY: "An admin approved your changes. Your charging station now shows the new details.",
  CHANGE_REJECTED_TITLE: "Station changes rejected",
  CHANGE_REJECTED_BODY: "An admin rejected your changes. Your charging station keeps its earlier details. Open My stations to see why.",
  REVIEW_APPROVED_TITLE: "Station approved",
  REVIEW_APPROVED_BODY: "Your charging station is approved and now visible to drivers.",
  REVIEW_APPROVED_NO_PLAN_BODY: "Your charging station is approved. Drivers will see it once you purchase a subscription plan.",
  REVIEW_REJECTED_TITLE: "Station rejected",
  REVIEW_REJECTED_BODY: "An admin rejected your charging station. Open My stations to see the reason.",
  REVIEW_CORRECTION_TITLE: "Station needs correction",
  REVIEW_CORRECTION_BODY: "An admin asked for a correction to your charging station. Open My stations to see what to fix.",
  BLOCKED_TITLE: "Station blocked",
  BLOCKED_BODY: "An admin blocked one of your charging stations. Drivers cannot see it until it is unblocked.",
  UNBLOCKED_TITLE: "Station unblocked",
  UNBLOCKED_BODY: "An admin unblocked your charging station. Drivers can see it again once it is approved.",
} as const;

export const MAP_MESSAGES = {
  ROUTE_FOUND: "Route found.",
  NO_ROUTE: "No route found between those points.",
  ROUTING_UNAVAILABLE: "Routing is unavailable right now. Try again shortly.",
  COORDS_INVALID: "Use latitude,longitude, for example 9.93,76.26.",
  BBOX_INVALID: "Use west,south,east,north as four coordinates inside the map.",
} as const;

export const NEARBY_MESSAGES = {
  FETCHED: "Chargers found.",
  CAR_NOT_FOUND: "Car not found.",
  LOCATION_INVALID: "We need your location to find chargers near you.",
} as const;

export const FAVORITE_MESSAGES = {
  FETCHED: "Favorites fetched.",
  ADDED: "Added to favorites.",
  REMOVED: "Removed from favorites.",
  STATION_NOT_FOUND: "Charging station not found.",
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
