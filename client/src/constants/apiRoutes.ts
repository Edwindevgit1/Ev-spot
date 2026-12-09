/** Backend paths. Pages and services never contain literal URLs. Base URL is set in services/api.ts. */
export const API_ROUTES = {
  STATIONS: "/stations",
  CARS: "/cars",
  WALLET: "/wallet",
  WALLET_TOPUP: "/wallet/topup",
  BOOKINGS: "/bookings",
  /** Station owners: bookings at their own stations. */
  OWNER_BOOKINGS: "/owner/bookings",
  ownerBooking: (id: string) => `/owner/bookings/${id}`,
  ownerBookingAction: (id: string, action: "confirm" | "reject" | "cancel" | "start" | "complete") => `/owner/bookings/${id}/${action}`,
  ownerBookingIssues: (id: string) => `/owner/bookings/${id}/issues`,
  /** The owner's answer to a driver's late cancellation request. */
  ownerBookingCancellation: (id: string, decision: "approve" | "reject") => `/owner/bookings/${id}/cancellation/${decision}`,
  /** A station owner's wallet: what they earned from bookings. */
  OWNER_WALLET: "/owner/wallet",
  /** Price for one slot: ?stationId=&carId= */
  BOOKING_QUOTE: "/bookings/quote",
  /** Booked start times at a station: ?stationId=&from=&to= (ISO) */
  BOOKING_TAKEN: "/bookings/taken",
  bookingCancel: (id: string) => `/bookings/${id}/cancel`,
  /** The driver pays for the energy used from their wallet. */
  bookingPay: (id: string) => `/bookings/${id}/pay`,
  carById: (id: string) => `/cars/${id}`,
  /** Nearest approved stations with the car's connector. Needs ?lat=&lng= */
  carNearby: (id: string) => `/cars/${id}/nearby-stations`,
  ADMIN: {
    OWNERS: "/admin/owners",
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
    approveOwner: (id: string) => `/admin/owners/${id}/approve`,
    rejectOwner: (id: string) => `/admin/owners/${id}/reject`,
    blockOwner: (id: string) => `/admin/owners/${id}/block`,
    unblockOwner: (id: string) => `/admin/owners/${id}/unblock`,
    /** Station profiles for review. ?status= filters them. */
    STATIONS: "/admin/stations",
    reviewStation: (id: string) => `/admin/stations/${id}/review`,
    station: (id: string) => `/admin/stations/${id}`,
    blockStation: (id: string) => `/admin/stations/${id}/block`,
    unblockStation: (id: string) => `/admin/stations/${id}/unblock`,
  },
  USER: {
    PROFILE: "/user/profile",
    NOTIFICATIONS: "/user/notifications",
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
