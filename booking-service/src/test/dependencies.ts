/** The running service's own objects, for tests that call them directly. */
import { getDependencies } from "../config/dependencies";

export const { bookingService, energyPayments } = getDependencies();
