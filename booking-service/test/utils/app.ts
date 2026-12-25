/*
 * The services behind one address, as the gateway puts them: the addresses of this service go to its app, the wallets to the
 * wallet service, plans and their payments to the subscription and payment services, and cars to the user service's
 * stand-in. The guards, controllers, services and databases are the real ones.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { PUBLIC_PATHS as PAYMENT_PATHS } from "../../../payment-service/test/utils/payment-harness";
import { PUBLIC_PATHS as WALLET_PATHS } from "../../../wallet-service/test/utils/wallet-harness";
import { core, payment, wallet } from "./core-setup";

/** The addresses the API gateway sends to this service. */
export const BOOKING_PATHS =
  /^\/((bookings|walk-ins|owner\/bookings|owner\/walk-ins)(\/.*)?|admin\/(bookings|walk-ins)\/[^/]+\/write-off|admin\/payments\/attention|admin\/users\/[^/]+\/bookings|map\/stations\/availability)$/;
/** Not behind the gateway, but this service's own: its health checks and what the charging, chat and payment services call. */
const OWN_PATHS = /^\/(health|ready|internal\/(charging|chat|booking)\/.*)$/;

export function createApp(booking: INestApplication): Server {
  const own = booking.getHttpAdapter().getInstance() as (req: IncomingMessage, res: ServerResponse) => void;
  return createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://booking.test");
    if (WALLET_PATHS.test(pathname)) return void wallet.handle(req, res);
    if (PAYMENT_PATHS.test(pathname)) return void payment.handle(req, res);
    if (BOOKING_PATHS.test(pathname) || OWN_PATHS.test(pathname)) return own(req, res);
    core.app(req, res);
  });
}
