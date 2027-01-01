import type { CollectionSpec } from "../../../../../database/collection";
import { ENERGY_PAYMENT_DATES, ENERGY_PAYMENT_IDS, energyPaymentIndexes } from "../../../../../energy-payments/infrastructure/persistence/relational/entities/energy-payment.fields";
import { WALK_IN_STATUSES } from "../../../../domain/walk-in";

/* Table `walk_in_sessions`. Owned by the walk-in module. */
export const walkInEntity: CollectionSpec = {
  table: "walk_in_sessions",
  ids: ["userId", "ownerId", "stationId", "carId", ...ENERGY_PAYMENT_IDS],
  dates: ["requestedAt", "acceptedAt", "startedAt", "finishedAt", "completedAt", "writtenOffAt", "rejectedAt", "cancelledAt", "stopNoticeAt", "createdAt", "updatedAt", ...ENERGY_PAYMENT_DATES],
  uniques: [
    // One walk-in in progress per driver.
    { name: "walk_ins_active_key", fields: ["userId", "active"], where: "doc -> 'active' = 'true'" },
    // One walk-in per driver and request key, for good: a repeated or delayed request finds the walk-in it made.
    { name: "walk_ins_request_key", fields: ["userId", "clientRequestId"], where: "jsonb_typeof(doc -> 'clientRequestId') = 'string'" },
    // One charger, one session at a time.
    { name: "walk_ins_charger_key", fields: ["stationId", "chargerIndex"], where: "doc -> 'occupiesCharger' = 'true'" },
  ],
  indexes: [
    { name: "walk_ins_user", sql: "((doc ->> 'userId'), (doc ->> 'requestedAt'))" },
    { name: "walk_ins_station", sql: "((doc ->> 'stationId'), (doc ->> 'status'), (doc ->> 'requestedAt'))" },
    ...energyPaymentIndexes("walk_ins"),
  ],
  enums: { status: WALK_IN_STATUSES },
  required: ["userId", "ownerId", "stationId", "stationName", "carId", "carLabel", "carBatteryKwh", "carConnectorType", "tariffPaisePerKwh", "status", "requestedAt"],
  defaults: () => ({ active: true, occupiesCharger: false }),
  timestamps: true,
};
