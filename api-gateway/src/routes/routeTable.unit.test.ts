import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ServiceName } from "../constants/services.ts";
import { matchRoute, ROUTES, upstreamPath } from "./routeTable.ts";
import { isSafePath } from "./safePath.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const SERVICES: ServiceName[] = ["auth", "user", "notification", "station", "booking", "charging", "wallet", "payment", "subscription", "chat"];

interface Endpoint {
  service: ServiceName;
  method: string;
  path: string;
  /** What the service itself asks of the caller. */
  auth: string;
}

const ID = "0123456789abcdef01234567";
const isPublic = (path: string) => !/^\/(health|ready|internal)(\/|$)/.test(path);

/** What the guards on a controller or on one of its endpoints ask of the caller. */
const guard = (decorators: string) => (/@SuperAdmin\(\)/.test(decorators) ? "superAdmin" : (/@Roles\("(\w+)"\)/.exec(decorators)?.[1] ?? (/\bAuthGuard\b/.test(decorators) ? "true" : "none")));

/** The endpoints of a service: @Get("...") and its like, in the classes marked @Controller("..."). */
function controllerEndpoints(service: ServiceName): Endpoint[] {
  const src = join(REPOSITORY, `${service}-service/src`);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".controller.ts"));
  return files.flatMap((file) =>
    readFileSync(join(src, file), "utf8")
      // Each piece: the decorators of one controller, and its class.
      .split(/^}$/m)
      .flatMap((piece) => {
        const controller = /@Controller\((?:"([^"]*)")?\)/.exec(piece);
        if (!controller) return [];
        const [head = "", ...body] = piece.split(/^export class /m);
        const ofController = guard(head.replace(/^import .*$/gm, ""));
        // Each part ends where an endpoint's decorators end: at its @Get, @Post and so on.
        return [...body.join("").matchAll(/((?:(?!^ {2}}$)[^])*?)@(Get|Post|Put|Patch|Delete)\((?:"([^"]*)")?\)/gm)].map(([, before = "", method = "", path = ""]) => {
          const own = guard(before.split(/^ {2}}$/m).at(-1)!);
          return { service, method: method.toUpperCase(), path: `/${[controller[1], path].filter(Boolean).join("/")}`.replace(/:\w+/g, ID), auth: own === "none" ? ofController : own };
        });
      })
      .filter(({ path }) => isPublic(path)),
  );
}

/** Every endpoint the services really have, read from their source, so this table cannot drift from them. */
const ENDPOINTS: Endpoint[] = SERVICES.flatMap(controllerEndpoints);

describe("the route table", () => {
  it("found the services' endpoints", () => {
    expect(ENDPOINTS.length).toBeGreaterThan(100);
    expect(new Set(ENDPOINTS.map((e) => e.service)).size).toBe(SERVICES.length);
  });

  it.each(ENDPOINTS)("$method $path goes to the $service service, for the callers it takes ($auth)", ({ service, path, auth }) => {
    const route = matchRoute(path);
    expect(route?.service).toBe(service);
    expect(upstreamPath(route!, path)).toBe(path);
    // A super admin's token says "admin"; the user service then looks for the rest.
    const expected = { none: "public", true: "session", superAdmin: "admin" }[auth] ?? auth;
    expect(route!.access).toBe(expected);
  });

  it.each([
    ["/agent/health", "/health", "public"],
    ["/agent/ready", "/ready", "public"],
    ["/agent/session", "/session", "session"],
    ["/agent/conversations", "/conversations", "session"],
    ["/agent/conversations/x/messages", "/conversations/x/messages", "session"],
    ["/agent", "/", "session"],
  ])("%s goes to the agent service as %s (%s)", (path, asked, access) => {
    const route = matchRoute(path)!;
    expect([route.service, upstreamPath(route, path), route.access]).toEqual(["agent", asked, access]);
  });

  it.each(["/", "/health", "/ready", "/services", "/internal", "/internal/emails", "/internal/wallet/pay", "/admin", "/owner", "/carsharing", "/userx/profile", "/map", "/AUTH/login"])(
    "%s belongs to nobody",
    (path) => {
      expect(matchRoute(path)).toBeNull();
    },
  );

  it("has no route to the services' internal addresses", () => {
    expect(ROUTES.filter((r) => /internal/.test(r.path))).toEqual([]);
  });
});

describe("safe addresses", () => {
  it.each(["/", "/cars", "/cars/abc", "/cars/", "/bookings/requests/a%20b/close", "/chat/conversations/walk_in:1", "/a.b/..c"])("accepts %s", (path) => {
    expect(isSafePath(path)).toBe(true);
  });

  it.each([
    "/bookings/../internal/x",
    "/bookings/%2e%2e/internal/x",
    "/bookings/.%2E/x",
    "/bookings/..%2finternal",
    "/bookings/a%5cb",
    "/bookings\\x",
    "//internal/x",
    "/a//b",
    "/a/%",
    "/a/%00",
    "/./a",
    "cars",
  ])("refuses %s", (path) => {
    expect(isSafePath(path)).toBe(false);
  });
});
