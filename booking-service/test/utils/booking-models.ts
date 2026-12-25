/*
 * This service's tables, for the tests that make, read and damage records directly. The running app is given these same
 * objects (see test-app.ts), so a test can also stand in for one read or write of the service's own.
 */
import type { IBooking } from "../../src/bookings/domain/booking";
import type { IBookingRequest } from "../../src/bookings/domain/booking-request";
import { bookingEntity } from "../../src/bookings/infrastructure/persistence/relational/entities/booking.entity";
import { bookingRequestEntity } from "../../src/bookings/infrastructure/persistence/relational/entities/booking-request.entity";
import { Collection } from "../../src/database/collection";
import type { DatabaseService } from "../../src/database/database.service";
import type { IBookingMeta } from "../../src/legacy-import/domain/booking-meta";
import { bookingMetaEntity } from "../../src/legacy-import/infrastructure/persistence/relational/entities/booking-meta.entity";
import type { INotificationOutbox } from "../../src/notifications/domain/notification-outbox";
import { notificationOutboxEntity } from "../../src/notifications/infrastructure/persistence/relational/entities/notification-outbox.entity";
import type { IWalkIn } from "../../src/walk-ins/domain/walk-in";
import { walkInEntity } from "../../src/walk-ins/infrastructure/persistence/relational/entities/walk-in.entity";
import { database } from "./running";

/** The running app's database, looked up at each use: the tables below are made before the app has started. */
const current = new Proxy({} as DatabaseService, {
  get(_target, name) {
    const real = database();
    const value: unknown = Reflect.get(real, name);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export const Booking = new Collection<IBooking>(bookingEntity, current);
export const BookingRequest = new Collection<IBookingRequest>(bookingRequestEntity, current);
export const WalkIn = new Collection<IWalkIn>(walkInEntity, current);
export const NotificationOutbox = new Collection<INotificationOutbox>(notificationOutboxEntity, current);
export const BookingMeta = new Collection<IBookingMeta>(bookingMetaEntity, current);
