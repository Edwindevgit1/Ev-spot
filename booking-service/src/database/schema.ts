import { bookingRequestEntity } from "../bookings/infrastructure/persistence/relational/entities/booking-request.entity";
import { bookingEntity } from "../bookings/infrastructure/persistence/relational/entities/booking.entity";
import { bookingMetaEntity } from "../legacy-import/infrastructure/persistence/relational/entities/booking-meta.entity";
import { notificationOutboxEntity } from "../notifications/infrastructure/persistence/relational/entities/notification-outbox.entity";
import { walkInEntity } from "../walk-ins/infrastructure/persistence/relational/entities/walk-in.entity";
import { schemaOf } from "./collection";

/** Copies of this service that start at once make the tables one after the other. */
export const SCHEMA_LOCK = "evspot-booking-schema";

/** Every table of this service, and its indexes. Each entity says its own. */
const entities = [bookingEntity, bookingRequestEntity, walkInEntity, notificationOutboxEntity, bookingMetaEntity];
export const SCHEMA = entities.map(schemaOf).join("\n");
/** What must never happen twice rests on these. */
export const UNIQUE_INDEXES = entities.flatMap((e) => (e.uniques ?? []).map((u) => u.name));
