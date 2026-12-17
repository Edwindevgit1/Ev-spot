/*
 * The service's routes behind a plain HTTP server, for the integration tests: it finds every src/app/.../route.ts, as
 * Next.js does, and calls the exported handler. The middlewares, controllers, services and database are the real ones.
 * Next.js itself (startup, response headers, unknown methods) is covered by the end-to-end tests in ../e2e.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { Readable } from "node:stream";

type RouteModule = Partial<Record<string, (request: Request) => Promise<Response> | Response>>;
const modules = import.meta.glob<RouteModule>("../app/**/route.ts", { eager: true });
const routes = new Map(Object.entries(modules).map(([file, mod]) => [file.slice("../app".length, -"/route.ts".length), mod]));

/** The folders in src/app that answer, e.g. "/auth/login". */
export const routePaths = [...routes.keys()].sort();

function toRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
  // Next.js does this too when no proxy has.
  if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", req.socket.remoteAddress ?? "");
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(new URL(req.url ?? "/", "http://auth.test"), {
    method: req.method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" } : {}),
  } as RequestInit);
}

export function createApp(): Server {
  return createServer((req, res) => {
    void (async () => {
      const request = toRequest(req);
      const mod = routes.get(new URL(request.url).pathname) ?? routes.get("/[...path]")!;
      const response = (await mod[request.method]?.(request)) ?? new Response(null, { status: 405 });
      res.statusCode = response.status;
      response.headers.forEach((value, name) => name !== "set-cookie" && res.setHeader(name, value));
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) res.setHeader("set-cookie", cookies);
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch((e: unknown) => res.destroy(e as Error));
  });
}
