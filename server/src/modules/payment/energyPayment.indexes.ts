import { Booking } from "../booking/models/booking.model.js";
import { WalkIn } from "../walkin/models/walkIn.model.js";
import { ENERGY_PAYMENT_INDEXES } from "./energyPayment.types.js";

type LiveIndex = { name?: string; key: Record<string, unknown>; partialFilterExpression?: Record<string, unknown> };
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Makes sure the two sweep indexes exist on bookings and walk-ins, and reports any that still do not. Additive only: it builds
 * what is missing (the schemas declare them) and never drops or changes an index. A missing index only makes the sweep slower,
 * never wrong, so the caller logs it and carries on. (Bookings need the indexes declared in the schema, not made by hand,
 * because Booking.syncIndexes() runs at every start and drops what the schema does not declare.)
 */
export async function ensureEnergyPaymentIndexes(): Promise<string[]> {
  const missing: string[] = [];
  for (const [name, model] of [
    ["bookings", Booking],
    ["walk_in_sessions", WalkIn],
  ] as const) {
    await model.createIndexes();
    const live = (await model.collection.indexes()) as LiveIndex[];
    for (const wanted of ENERGY_PAYMENT_INDEXES) {
      if (!live.some((i) => same(i.key, wanted.key) && same(i.partialFilterExpression, wanted.partial))) missing.push(`${name} ${JSON.stringify(wanted.key)}`);
    }
  }
  return missing;
}
