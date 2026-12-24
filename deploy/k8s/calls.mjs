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

/** The services whose addresses a workload's own settings know. */
export function dependencies(name) {
  if (name === "web") return [];
  if (name === "api-gateway") return SERVICES;
  const file = name === "agent" ? "agent-service/src/shared/config/env.py" : `${name}-service/src/config/env.ts`;
  return [...new Set([...read(file).matchAll(/([A-Z]+)_SERVICE_URL/g)].map((m) => m[1].toLowerCase()))].sort();
}

/** The source that is deployed: no tests, no scripts. */
const sources = (name) => globSync(`${name}-service/src/**/*.ts`, { cwd: ROOT }).filter((f) => !/\.test\.ts$|\/(test|scripts)\//.test(f));

/** Every /internal address there is, and the service that answers it. */
export const INTERNAL_ROUTES = SERVICES.flatMap((service) =>
  globSync(`${service}-service/src/app/internal/**/route.ts`, { cwd: ROOT })
    .sort()
    .map((f) => {
      const path = f.slice(`${service}-service/src/app`.length, -"/route.ts".length);
      return {
        service,
        path,
        methods: [...read(f).matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]),
        /** An address of this kind, for trying it. */
        sample: path.replace(/\[[^\]]+\]/g, "x"),
        pattern: new RegExp(`^${path.replace(/\[[^\]]+\]/g, "[^/]+")}$`),
      };
    }),
);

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
export const USES_RABBITMQ = SERVICES.filter((s) => s !== "agent" && /RABBITMQ_URL/.test(read(`${s}-service/src/config/env.ts`)));

/** Which database each service is given, and the gateway its Redis. */
export const DATABASE_OF = Object.fromEntries([
  ["api-gateway", "redis"],
  ...SERVICES.map((s) => [s, s === "agent" || /MONGODB_URI/.test(read(`${s}-service/src/config/env.ts`)) ? "mongo" : "postgres"]),
]);
