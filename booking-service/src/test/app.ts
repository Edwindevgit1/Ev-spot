/*
 * The services behind one address, as the gateway puts them: the addresses of this service go to its Next.js route files,
 * the wallets to the wallet service, plans and their payments to the subscription and payment services, and cars to the user service's stand-in. The middlewares, controllers, services and databases are the real
 * ones.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { PUBLIC_PATHS as PAYMENT_PATHS } from "../../../payment-service/src/test/paymentHarness";
import { PUBLIC_PATHS as WALLET_PATHS } from "../../../wallet-service/src/test/walletHarness";
import { core, payment, wallet } from "./core.setup";

type Handler = (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => Promise<Response> | Response;
type RouteModule = Partial<Record<string, Handler>>;
const modules = import.meta.glob<RouteModule>("../app/**/route.ts", { eager: true });

/** The same addresses the Vite proxy and the Caddyfile send to this service. */
export const BOOKING_PATHS =
  /^\/((bookings|walk-ins|owner\/bookings|owner\/walk-ins)(\/.*)?|admin\/(bookings|walk-ins)\/[^/]+\/write-off|admin\/payments\/attention|admin\/users\/[^/]+\/bookings|map\/stations\/availability)$/;

const routes = Object.entries(modules)
  .map(([file, mod]) => {
    const path = file.slice("../app".length, -"/route.ts".length);
    const names: string[] = [];
    const pattern = path.replace(/\[(\.\.\.)?(\w+)\]/g, (_m, rest: string | undefined, name: string) => {
      names.push(name);
      return rest ? "(.+)" : "([^/]+)";
    });
    const rank = path.includes("[...") ? 2 : path.includes("[") ? 1 : 0;
    return { path, names, rest: path.includes("[..."), regex: new RegExp(`^${pattern}/?$`), rank, mod };
  })
  .sort((a, b) => a.rank - b.rank);

function match(pathname: string) {
  for (const r of routes) {
    const m = r.regex.exec(pathname);
    if (m) return { mod: r.mod, params: Object.fromEntries(r.names.map((n, i) => [n, r.rest ? m[i + 1]!.split("/") : decodeURIComponent(m[i + 1]!)])) };
  }
  throw new Error(`no route for ${pathname}`);
}

async function answer(req: IncomingMessage, res: ServerResponse, url: URL) {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
  if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", req.socket.remoteAddress ?? "");
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(url, { method: req.method, headers, ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" } : {}) } as RequestInit);
  const { mod, params } = match(url.pathname);
  const response = (await mod[request.method]?.(request, { params: Promise.resolve(params) })) ?? new Response(null, { status: 405 });
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

export function createApp(): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://booking.test");
    // Not behind the gateway, but this service's own: its health checks and what the charging and chat services call.
    if (WALLET_PATHS.test(url.pathname)) return void wallet.handle(req, res);
    if (PAYMENT_PATHS.test(url.pathname)) return void payment.handle(req, res);
    const own =
      url.pathname === "/health" ||
      url.pathname === "/ready" ||
      url.pathname.startsWith("/internal/charging/") ||
      url.pathname.startsWith("/internal/chat/") ||
      url.pathname.startsWith("/internal/booking/");
    if (!BOOKING_PATHS.test(url.pathname) && !own) return void core.app(req, res);
    void answer(req, res, url).catch((e: unknown) => res.destroy(e as Error));
  });
}

/** The shape the tests moved from the server expect: `new App().app`. */
export default class App {
  readonly app = createApp();
}
