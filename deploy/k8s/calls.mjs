// Who calls whom, read from the services' code: what the mesh has to allow, and nothing else. Used by check.mjs (compares it
// with the mesh's files) and verify.mjs (tries every pair on a running cluster).
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(ROOT + path, "utf8");

export const SERVICES = globSync("*-service/Dockerfile", { cwd: ROOT })
  .map((f) => f.split("/")[0].replace(/-service$/, ""))
  .sort();
/** What faces the outside. The gateway may ask every service for what a browser may; the web app calls nothing. */
export const CALLERS = [...SERVICES, "api-gateway", "web"];

/** The code that reads a service's settings: the agent's env.py, and every *.config.ts of the others. */
const settings = (name) => (name === "agent" ? ["agent-service/src/shared/config/env.py"] : globSync(`${name}-service/src/**/config/*.config.ts`, { cwd: ROOT })).map(read).join("\n");

/** The services whose addresses a workload's own settings know. */
export function dependencies(name) {
  if (name === "web") return [];
  if (name === "api-gateway") return SERVICES;
  return [...new Set([...settings(name).matchAll(/([A-Z]+)_SERVICE_URL/g)].map((m) => m[1].toLowerCase()))].sort();
}

/** The source that is deployed: no tests, no scripts. */
const sources = (name) => globSync(`${name}-service/src/**/*.ts`, { cwd: ROOT }).filter((f) => !/\.(test|spec)\.ts$|\/(test|scripts)\//.test(f));

/** What a NestJS controller for /internal answers: { path: "/internal/chat/session", method: "GET" }. */
const controllerRoutes = (file) =>
  read(file)
    // One piece for each class, with the decorators before it.
    .split(/^}$/m)
    .flatMap((piece) => {
      const base = /@Controller\("(internal[^"]*)"\)/.exec(piece)?.[1];
      return base
        ? [...piece.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:"([^"]*)")?\)/g)].map(([, method, path]) => ({ path: `/${[base, path].filter(Boolean).join("/")}`, method: method.toUpperCase() }))
        : [];
    });

/** Every /internal address there is, and the service that answers it. */
export const INTERNAL_ROUTES = SERVICES.flatMap((service) => {
  const found = globSync(`${service}-service/src/**/*.controller.ts`, { cwd: ROOT }).flatMap(controllerRoutes);
  return [...new Set(found.map((r) => r.path))].sort().map((path) => ({
    service,
    path,
    methods: found.filter((r) => r.path === path).map((r) => r.method),
    /** An address of this kind, for trying it. */
    sample: path.replace(/:\w+/g, "x"),
    pattern: new RegExp(`^${path.replace(/:\w+/g, "[^/]+")}$`),
  }));
});

/** The /internal addresses a service's code names, "x" where a value is filled in. */
export const internalPaths = (name) =>
  name === "agent" || !SERVICES.includes(name)
    ? []
    : [
        ...new Set(
          sources(name).flatMap((f) =>
            [...read(f).matchAll(/["`}](\/internal\/[^"`?\s]*)/g)].map((m) =>
              m[1]
                .replace(/\$\{[^}]*\}/g, "x")
                .replace(/\$\{.*$/, "x")
                .replace(/\/$/, "/x"),
            ),
          ),
        ),
      ];

/** The routes an address in the code can mean. Cut off at the first value, it can be the start of a longer one. */
export const routesFor = (path) => {
  const exact = INTERNAL_ROUTES.filter((r) => r.pattern.test(path));
  return exact.length ? exact : INTERNAL_ROUTES.filter((r) => r.path.startsWith(path.replace(/\/x$/, "/")));
};

/** The one address that both reads and writes: only who makes accounts posts to it. */
const makesAccounts = (name) => sources(name).some((f) => /USER_ROUTES\.ACCOUNTS, \{ method: "POST"/.test(read(f)));

/** Every internal call the code makes: { from, to, method, path (an example), route }. */
export const INTERNAL_CALLS = CALLERS.flatMap((from) =>
  [...new Set(internalPaths(from).flatMap(routesFor))]
    .filter((r) => r.service !== from)
    .flatMap((r) => (r.methods.length === 1 ? r.methods : [makesAccounts(from) ? "POST" : "GET"]).map((method) => ({ from, to: r.service, method, path: r.sample, route: r.path }))),
);

/** What each service sends its own traceable calls with. */
export const outgoingCalls = SERVICES.filter((s) => s !== "agent").flatMap((service) =>
  sources(service).flatMap((file) =>
    read(file)
      .split("\n")
      .filter((line) => line.includes("[SERVICE_KEY_HEADER]: this."))
      .map((line) => ({ file, traced: line.includes("traceHeaders()") })),
  ),
);

/** What the assistant asks the services for, with the driver's own session: { to, method, path }. */
export const AGENT_CALLS = (() => {
  const routes = read("agent-service/src/shared/constants/routes.py");
  const path = Object.fromEntries([
    ...[...routes.matchAll(/^ {4}([A-Z_]+) = "(\/[^"]+)"$/gm)].map((m) => [m[1], m[2]]),
    ...[...routes.matchAll(/def (\w+)\([^)]*\) -> str:\n\s+return f"([^"]+)"/g)].map((m) => [m[1], m[2].replace(/\{[^}]*\}/g, "x")]),
  ]);
  const code = globSync("agent-service/src/modules/**/*.py", { cwd: ROOT })
    .filter((f) => !/_unit\.py$|_test\.py$|\/test_|\/evaluation\//.test(f))
    .map(read)
    .join("\n");
  const serves = (p) => {
    if (p === "/auth/me") return "auth";
    if (/^\/(bookings|walk-ins)(\/|$)|^\/map\/stations\/availability$/.test(p)) return "booking";
    if (p === "/wallet") return "wallet";
    return p === "/map/route" || p.endsWith("/nearby-stations") ? "station" : "user";
  };
  const calls = [...code.matchAll(/(?:_get\(\w+, |request\()EVSPOT_ROUTES\.(\w+)(?:\([^)]*\)*)?(, method="POST")?/g)].map((m) => ({
    to: serves(path[m[1]]),
    method: m[2] ? "POST" : "GET",
    path: path[m[1]],
  }));
  return [...new Map(calls.map((c) => [JSON.stringify(c), c])).values()];
})();

/** The services that send notices through RabbitMQ, and the one that stores them. */
export const USES_RABBITMQ = SERVICES.filter((s) => s !== "agent" && /RABBITMQ_URL/.test(settings(s)));

/** Which database each service is given, and the gateway its Redis. */
export const DATABASE_OF = Object.fromEntries([["api-gateway", "redis"], ...SERVICES.map((s) => [s, s === "agent" || /MONGODB_URI/.test(settings(s)) ? "mongo" : "postgres"])]);
