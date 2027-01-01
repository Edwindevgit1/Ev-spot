/** Backend paths. Pages and services never contain literal URLs. Base URL is set in services/api.ts. */
export const API_ROUTES = {
  STATIONS: "/stations",
  /** Messages (the chat service). */
  CHAT: {
    CONVERSATIONS: "/chat/conversations",
    UNREAD: "/chat/unread",
    STREAM: "/chat/stream",
    conversation: (id: string) => `/chat/conversations/${id}`,
    messages: (id: string) => `/chat/conversations/${id}/messages`,
    read: (id: string) => `/chat/conversations/${id}/read`,
  },
  CARS: "/cars",
  WALLET: "/wallet",
  WALLET_TOPUP: "/wallet/topup",
  /** Adding money through Razorpay, for a driver's or an owner's wallet. */
  TOPUPS: "/payments/topups",
  topupConfirm: (id: string) => `/payments/topups/${id}/confirm`,
  BOOKINGS: "/bookings",
  /** Station owners: bookings at their own stations. */
  OWNER_BOOKINGS: "/owner/bookings",
  ownerBooking: (id: string) => `/owner/bookings/${id}`,
  ownerBookingAction: (id: string, action: "confirm" | "reject" | "cancel" | "start" | "complete") => `/owner/bookings/${id}/${action}`,
  ownerBookingCorrection: (id: string) => `/owner/bookings/${id}/energy-correction`,
  ownerBookingCorrectionPreview: (id: string, kwh: number) => `/owner/bookings/${id}/energy-correction/preview?consumedKwh=${encodeURIComponent(String(kwh))}`,
  ownerBookingIssues: (id: string) => `/owner/bookings/${id}/issues`,
  /** The owner's answer to a driver's late cancellation request. */
  ownerBookingCancellation: (id: string, decision: "approve" | "reject") => `/owner/bookings/${id}/cancellation/${decision}`,
  /** A station owner's wallet: what they earned from bookings. */
  OWNER_WALLET: "/owner/wallet",
  OWNER_WALLET_TOPUP: "/owner/wallet/topup",
  /** Station owners: plans, the current subscription, payments and commission deductions. */
  OWNER_SUBSCRIPTION: {
    PLANS: "/owner/subscription/plans",
    CURRENT: "/owner/subscription/current",
    HISTORY: "/owner/subscription/history",
    COMMISSIONS: "/owner/subscription/commissions",
    SELECT: "/owner/subscription/select",
    COMMISSION_ACCEPT: "/owner/subscription/commission/accept",
    FIXED_PAY: "/owner/subscription/fixed/pay",
    RENEW: "/owner/subscription/fixed/renew",
    CANCEL: "/owner/subscription/cancel",
    PAY_FROM_WALLET: "/owner/subscription/fixed/pay/wallet",
    RENEW_FROM_WALLET: "/owner/subscription/fixed/renew/wallet",
    paymentVerify: (id: string) => `/owner/subscription/payments/${id}/verify`,
    /** Test mode only (not in production): completes or fails a payment with a genuinely signed result. */
    paymentTest: (id: string) => `/owner/subscription/payments/${id}/test`,
  },
  /** Price for one slot: ?stationId=&carId= */
  BOOKING_QUOTE: "/bookings/quote",
  /** Booked start times at a station: ?stationId=&from=&to= (ISO) */
  BOOKING_TAKEN: "/bookings/taken",
  bookingCancel: (id: string) => `/bookings/${id}/cancel`,
  bookingReschedule: (id: string) => `/bookings/${id}/reschedule`,
  /** The driver pays for the energy used from their wallet. */
  bookingPay: (id: string) => `/bookings/${id}/pay`,
  carById: (id: string) => `/cars/${id}`,
  /** Nearest approved stations with the car's connector. Needs ?lat=&lng= */
  carNearby: (id: string) => `/cars/${id}/nearby-stations`,
  /** Drivers: the ids of the stations they saved. */
  FAVORITES: "/favorites",
  /** Drivers: charging at a station without a booking. */
  WALK_INS: "/walk-ins",
  /** What a charger has measured for a booking or walk-in, for its driver and the station's owner. */
  chargingSession: (kind: "booking" | "walk_in", id: string) => `/charging/sessions/${kind}/${id}`,
  walkInAction: (id: string, action: "cancel" | "pay") => `/walk-ins/${id}/${action}`,
  /** Station owners: walk-ins at their stations. */
  OWNER_WALK_INS: "/owner/walk-ins",
  ownerWalkInCorrection: (id: string) => `/owner/walk-ins/${id}/energy-correction`,
  ownerWalkInCorrectionPreview: (id: string, kwh: number) => `/owner/walk-ins/${id}/energy-correction/preview?consumedKwh=${encodeURIComponent(String(kwh))}`,
  ownerWalkIn: (id: string) => `/owner/walk-ins/${id}`,
  ownerWalkInAction: (id: string, action: "accept" | "reject" | "cancel" | "start" | "finish") => `/owner/walk-ins/${id}/${action}`,
  favoriteStation: (id: string) => `/favorites/${id}`,
  /** The charging assistant: its own service (agent-service), reached through the gateway like the rest. */
  AGENT: {
    CONVERSATIONS: "/agent/conversations",
    conversation: (id: string) => `/agent/conversations/${encodeURIComponent(id)}`,
    messages: (id: string) => `/agent/conversations/${encodeURIComponent(id)}/messages`,
    bookingProposals: (id: string) => `/agent/conversations/${encodeURIComponent(id)}/booking-proposals`,
    approveAction: (id: string, actionId: string) => `/agent/conversations/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}/approve`,
    rejectAction: (id: string, actionId: string) => `/agent/conversations/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}/reject`,
    walkInProposals: (id: string) => `/agent/conversations/${encodeURIComponent(id)}/walk-in-proposals`,
    approveWalkIn: (id: string, actionId: string) => `/agent/conversations/${encodeURIComponent(id)}/walk-in-actions/${encodeURIComponent(actionId)}/approve`,
    rejectWalkIn: (id: string, actionId: string) => `/agent/conversations/${encodeURIComponent(id)}/walk-in-actions/${encodeURIComponent(actionId)}/reject`,
  },
  ADMIN: {
    /** The admin dashboard: every figure, series and recent list in one read. */
    DASHBOARD: "/admin/dashboard",
    SUBSCRIPTION_PLANS: "/admin/subscriptions/plans",
    subscriptionPlan: (model: string) => `/admin/subscriptions/plans/${model}`,
    subscriptionPlanEnabled: (model: string) => `/admin/subscriptions/plans/${model}/enabled`,
    SUBSCRIPTION_OWNERS: "/admin/subscriptions/owners",
    SUBSCRIPTION_SUMMARY: "/admin/subscriptions/summary",
    SUBSCRIPTION_REVENUE: "/admin/subscriptions/revenue",
    SUBSCRIPTION_PAYMENTS: "/admin/subscriptions/payments",
    SUBSCRIPTION_COMMISSIONS: "/admin/subscriptions/commissions",
    OWNERS: "/admin/owners",
    /** Sessions waiting for their energy payment, and the write-off of one (an admin closes it without charging the driver). */
    PAYMENTS_ATTENTION: "/admin/payments/attention",
    /** Every payment on the platform, newest first. Query: type, direction, limit, cursor. */
    PAYMENTS_LEDGER: "/admin/payments/ledger",
    writeOff: (kind: "booking" | "walk_in", id: string) => (kind === "booking" ? `/admin/bookings/${id}/write-off` : `/admin/walk-ins/${id}/write-off`),
    /** Every account, newest first. Filtering happens in the page. */
    USERS: "/admin/users",
    userDetail: (id: string) => `/admin/users/${id}`,
    userCars: (id: string) => `/admin/users/${id}/cars`,
    userBookings: (id: string) => `/admin/users/${id}/bookings`,
    userTransactions: (id: string) => `/admin/users/${id}/transactions`,
    blockUser: (id: string) => `/admin/users/${id}/block`,
    unblockUser: (id: string) => `/admin/users/${id}/unblock`,
    /** Super admins only. */
    makeAdmin: (id: string) => `/admin/users/${id}/make-admin`,
    removeAdmin: (id: string) => `/admin/admins/${id}/remove`,
    blockAdmin: (id: string) => `/admin/admins/${id}/block`,
    unblockAdmin: (id: string) => `/admin/admins/${id}/unblock`,
    ownerDetail: (id: string) => `/admin/owners/${id}`,
    ownerStanding: (id: string) => `/admin/owners/${id}/subscription`,
    approveOwner: (id: string) => `/admin/owners/${id}/approve`,
    rejectOwner: (id: string) => `/admin/owners/${id}/reject`,
    blockOwner: (id: string) => `/admin/owners/${id}/block`,
    unblockOwner: (id: string) => `/admin/owners/${id}/unblock`,
    /** Station profiles for review. ?status= filters them. */
    STATIONS: "/admin/stations",
    reviewStation: (id: string) => `/admin/stations/${id}/review`,
    stationChanges: (id: string) => `/admin/stations/${id}/changes`,
    station: (id: string) => `/admin/stations/${id}`,
    blockStation: (id: string) => `/admin/stations/${id}/block`,
    unblockStation: (id: string) => `/admin/stations/${id}/unblock`,
  },
  USER: {
    PROFILE: "/user/profile",
    NOTIFICATIONS: "/user/notifications",
    NOTIFICATIONS_STREAM: "/user/notifications/stream",
    NOTIFICATIONS_READ_ALL: "/user/notifications/read-all",
    notificationRead: (id: string) => `/user/notifications/${id}/read`,
  },
  MAP: {
    ROUTE: "/map/route",
    /** Charging stations inside a bounding box: ?bbox=west,south,east,north */
    STATIONS: "/map/stations",
  },
  AUTH: {
    REGISTER: "/auth/signup",
    VERIFY_EMAIL: "/auth/verify-email",
    RESEND_CODE: "/auth/resend-code",
    LOGIN: "/auth/login",
    /** Sign in or sign up with a Google account. Sends the Google access token. */
    GOOGLE: "/auth/google",
    /** Password reset: request a code, verify it for a one-time token, then set the new password. */
    FORGOT_PASSWORD: "/auth/forgot-password",
    VERIFY_RESET_CODE: "/auth/verify-reset-code",
    RESET_PASSWORD: "/auth/reset-password",
    /** Signed in without a password (Google): email a code, then save a first password. */
    SET_PASSWORD_CODE: "/auth/set-password/code",
    SET_PASSWORD: "/auth/set-password",
    CHANGE_PASSWORD: "/auth/change-password",
    /** Google sign-up. Like email sign-up, it waits for the emailed code. */
    GOOGLE_SIGNUP: "/auth/google/signup",
    /** Only an account with the admin role gets a session here. */
    ADMIN_LOGIN: "/auth/admin/login",
    LOGOUT: "/auth/logout",
    REFRESH: "/auth/refresh",
    ME: "/auth/me",
  },
} as const;
