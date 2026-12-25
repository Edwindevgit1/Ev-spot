/** The running service's own objects, for tests that call them directly. Import it once setupIntegration has started the service. */
import { BookingsService } from "../../src/bookings/bookings.service";
import { EnergyPaymentService } from "../../src/energy-payments/energy-payment.service";
import { running } from "./running";

export const bookingService = running(BookingsService);
export const energyPayments = running(EnergyPaymentService);
