/*
 * The service's routes behind a plain HTTP server, for the tests: it matches addresses the way Next.js does (fixed folders
 * before [id] folders, [...path] last), then calls the handler with its params. The middlewares, controllers, services and
 * database are the real ones.
 */
import { type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

type Handler = (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => Promise<Response> | Response;
export type RouteModule = Partial<Record<string, Handler>>;

/** `modules`: each route module by its file's path inside src/app, e.g. "/health/route.ts". */
export function createRouter(modules: Record<string, RouteModule>) {
  const routes = Object.entries(modules)
    .map(([file, mod]) => {
      const path = file.slice(0, -"/route.ts".length);
      const names: string[] = [];
      const pattern = path.replace(/\[(\.\.\.)?(\w+)\]/g, (_m, rest: string | undefined, name: string) => {
        names.push(name);
        return rest ? "(.+)" : "([^/]+)";
      });
      const rank = path.includes("[...") ? 2 : path.includes("[") ? 1 : 0;
      return { path, names, rest: path.includes("[..."), regex: new RegExp(`^${pattern}$`), rank, mod };
    })
    .sort((a, b) => a.rank - b.rank);

  /** The folders in src/app that answer, e.g. "/admin/users/[id]". */
  const routePaths = routes.map((r) => r.path).sort();

  function match(pathname: string) {
    for (const r of routes) {
      const m = r.regex.exec(pathname);
      if (m) return { mod: r.mod, params: Object.fromEntries(r.names.map((n, i) => [n, r.rest ? m[i + 1]!.split("/") : decodeURIComponent(m[i + 1]!)])) };
    }
    throw new Error(`no route for ${pathname}`);
  }

  function toRequest(req: IncomingMessage, signal: AbortSignal): Request {
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
    if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", req.socket.remoteAddress ?? "");
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    return new Request(new URL(req.url ?? "/", "http://subscription.test"), {
      method: req.method,
      headers,
      signal,
      ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" } : {}),
    } as RequestInit);
  }

  function handle(req: IncomingMessage, res: ServerResponse): void {
    void (async () => {
      const aborted = new AbortController();
      res.on("close", () => aborted.abort());
      const request = toRequest(req, aborted.signal);
      const { mod, params } = match(new URL(request.url).pathname);
      const response = (await mod[request.method]?.(request, { params: Promise.resolve(params) })) ?? new Response(null, { status: 405 });
      res.statusCode = response.status;
      response.headers.forEach((value, name) => name !== "set-cookie" && res.setHeader(name, value));
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) res.setHeader("set-cookie", cookies);
      res.flushHeaders();
      if (!response.body) return void res.end();
      const reader = response.body.getReader();
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) res.write(chunk.value);
      res.end();
    })().catch((e: unknown) => res.destroy(e as Error));
  }

  return { handle, routePaths };
}
