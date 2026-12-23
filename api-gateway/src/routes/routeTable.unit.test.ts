import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ServiceName } from "../constants/services.ts";
import { matchRoute, ROUTES, upstreamPath } from "./routeTable.ts";
import { isSafePath } from "./safePath.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const NEXT_SERVICES: ServiceName[] = ["auth", "user", "notification", "station", "booking", "charging", "wallet", "payment", "subscription", "chat"];

interface Endpoint {
  service: ServiceName;
  method: string;
  path: string;
  /** What the service itself asks of the caller. */
  auth: string;
}

/** Every endpoint the services really have, read from their route files, so this table cannot drift from them. */
const ENDPOINTS: Endpoint[] = NEXT_SERVICES.flatMap((service) => {
  const app = join(REPOSITORY, `${service}-service/src/app`);
  const files = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)route\.ts$/.test(f));
  return files.flatMap((file) => {
    const path = `/${relative(app, dirname(join(app, file)))}`.replace(/\[(\w+)\]/g, "0123456789abcdef01234567");
    if (path.includes("[...") || /^\/(health|ready|internal)(\/|$)/.test(path)) return [];
    return readFileSync(join(app, file), "utf8")
      .split(/^export const (?=GET|POST|PUT|PATCH|DELETE)/m)
      .slice(1)
      .map((text) => ({ service, method: /^\w+/.exec(text)![0], path, auth: /\bauth: "?(\w+)"?/.exec(text)?.[1] ?? "none" }));
  });
});

describe("the route table", () => {
  it("found the services' endpoints", () => {
    expect(ENDPOINTS.length).toBeGreaterThan(100);
    expect(new Set(ENDPOINTS.map((e) => e.service)).size).toBe(NEXT_SERVICES.length);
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
