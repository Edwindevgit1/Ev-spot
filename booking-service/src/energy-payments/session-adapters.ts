import type { Provider } from "@nestjs/common";
import { bookingEntity } from "../bookings/infrastructure/persistence/relational/entities/booking.entity";
import type { Collection } from "../database/collection";
import { getCollectionToken } from "../database/collections.module";
import { walkInEntity } from "../walk-ins/infrastructure/persistence/relational/entities/walk-in.entity";
import type { PayableSession } from "./domain/payable-session";
import { bookingRules, type SessionRules, walkInRules } from "./session-rules";

/** One kind of session with the table its records are in. The energy payments work on both tables with the same steps. */
export interface SessionAdapter extends SessionRules {
  model: Collection<PayableSession>;
}

/** Bookings and walk-ins, as sessions whose energy is paid. */
export const SESSION_ADAPTERS = "energy-payments:session-adapters";

export const sessionAdaptersProvider: Provider = {
  provide: SESSION_ADAPTERS,
  inject: [getCollectionToken(bookingEntity), getCollectionToken(walkInEntity)],
  useFactory: (bookings: Collection<PayableSession>, walkIns: Collection<PayableSession>): SessionAdapter[] => [
    { ...bookingRules, model: bookings },
    { ...walkInRules, model: walkIns },
  ],
};
