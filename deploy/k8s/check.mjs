// Compares the mesh's files with the services' code, without a cluster:  npm run check:mesh
// A call that the mesh would refuse, or a permission that nothing uses, is an error. Whether the mesh enforces what the
// files say is verify.mjs's question, on a running cluster.
import { globSync, readFileSync } from "node:fs";
import { parseAllDocuments } from "yaml";
import { AGENT_CALLS, CALLERS, dependencies, INTERNAL_CALLS, INTERNAL_ROUTES, internalPaths, outgoingCalls, ROOT, routesFor, SERVICES, USES_RABBITMQ } from "./calls.mjs";

const read = (path) => readFileSync(ROOT + path, "utf8");
const docs = globSync("deploy/k8s/base/**/*.yaml", { cwd: ROOT }).flatMap((file) =>
  parseAllDocuments(read(file)).map((doc) => {
    if (doc.errors.length) throw new Error(`${file}: ${doc.errors[0].message}`);
    return { file, ...doc.toJS() };
  }),
);
const errors = [];
const get = (kind, name) => docs.find((d) => d.kind === kind && d.metadata.name === name);
const problem = (ok, message) => ok || errors.push(message);

const DATABASES = ["mongo", "postgres", "redis", "rabbitmq", "ollama"];
/** Beside the mesh, not in it. */
const OBSERVERS = ["prometheus", "kube-state-metrics", "alertmanager", "loki", "alloy", "tempo", "grafana"];
const host = (name) => `${name}.evspot.svc.cluster.local`;
const principal = (name) => `cluster.local/ns/evspot/sa/${name}`;
const env = (name) => Object.fromEntries((get("Deployment", name).spec.template.spec.containers[0].env ?? []).map((e) => [e.name, e.value]));

/** "/a/*" is a start, "/a/{*}" one more segment, anything else the address itself. */
const matches = (rule, path) => (rule.endsWith("/*") ? path.startsWith(rule.slice(0, -1)) : new RegExp(`^${rule.replaceAll("{*}", "[^/]+")}$`).test(path));
const covers = ({ paths, notPaths = [], methods } = {}, method, path) =>
  (!paths || paths.some((p) => matches(p, path))) && !notPaths.some((p) => matches(p, path)) && (!methods || methods.includes(method));
const applies = (policy, from, method, path) =>
  (policy.spec.rules ?? []).some((r) => r.from.some((f) => f.source.principals.includes(principal(from))) && (r.to ?? [{}]).some((t) => covers(t.operation, method, path)));
const refusal = get("AuthorizationPolicy", "internal-is-internal");
/** Would the mesh let this caller ask this service for this address? */
const allowed = (from, to, method, path) => !applies(refusal, from, method, path) && applies(get("AuthorizationPolicy", to), from, method, path);

problem(SERVICES.length === 11, `expected 11 services, found ${SERVICES.length}`);
problem(JSON.stringify(get("AuthorizationPolicy", "deny-by-default")?.spec) === "{}", "the default is not to deny");
problem(refusal?.spec.action === "DENY" && !refusal.spec.selector, "/internal is not refused to what faces the outside");
// On a connection that is not HTTP, Istio leaves the addresses out of a refusal, and all of it is refused.
// So it names the ports where HTTP is spoken: every one of them, and no other.
const http = CALLERS.map((name) => String(get("Service", name).spec.ports[0].port)).sort();
for (const { operation } of refusal?.spec.rules.flatMap((r) => r.to) ?? [])
  problem(JSON.stringify([...(operation.ports ?? [])].sort()) === JSON.stringify(http), `internal-is-internal is for the ports ${operation.ports}, and HTTP is spoken on ${http}`);
problem(get("PeerAuthentication", "default")?.spec.mtls.mode === "STRICT", "mutual TLS is not STRICT");
problem(INTERNAL_ROUTES.length > 10, "found too few /internal routes");

for (const from of CALLERS) {
  const reach = get("Sidecar", from)
    .spec.egress.flatMap((e) => e.hosts)
    .map((h) => /^\.\/([^.]+)\./.exec(h)?.[1])
    .filter((name) => name !== "tempo");
  const depends = dependencies(from);
  for (const to of depends) {
    problem(reach.includes(to), `${from} is configured to call ${to}, but its Sidecar does not let it`);
    problem(env(from)[`${to.toUpperCase()}_SERVICE_URL`] === `http://${to}:${get("Service", to).spec.ports[0].port}`, `${from} has the wrong address for ${to}`);
    problem(
      get("AuthorizationPolicy", to).spec.rules.some((r) => r.from.some((f) => f.source.principals.includes(principal(from)))),
      `${to} refuses every call of ${from}`,
    );
  }
  for (const to of reach) problem(depends.includes(to) || DATABASES.includes(to), `${from}'s Sidecar lets it reach ${to}, which it is not configured to call`);

  for (const path of internalPaths(from)) problem(routesFor(path).length, `${from} names ${path}, which no service answers`);
}

for (const to of SERVICES) {
  // Each caller against each address and method: allowed exactly where the code makes that call.
  for (const { path, sample, methods } of INTERNAL_ROUTES.filter((r) => r.service === to))
    for (const from of CALLERS)
      for (const method of methods) {
        const needed = INTERNAL_CALLS.some((c) => c.from === from && c.route === path && c.method === method);
        const may = allowed(from, to, method, sample);
        problem(may || !needed, `${to} would refuse ${from}: ${method} ${path}`);
        problem(!may || needed, `${to} allows ${from} ${method} ${path}, which it never asks for`);
      }
  for (const kind of ["DestinationRule", "VirtualService"]) problem(JSON.stringify(get(kind, to)?.spec).includes(host(to)), `${to} has no ${kind}`);
}
// The assistant: exactly what its code asks for, among the addresses that the gateway knows and those calls themselves.
problem(AGENT_CALLS.length >= 14, `found only ${AGENT_CALLS.length} calls of the agent`);
for (const { to, method, path } of AGENT_CALLS) problem(allowed("agent", to, method, path), `${to} would refuse agent: ${method} ${path}`);
for (const to of SERVICES)
  for (const { operation } of get("AuthorizationPolicy", to).spec.rules.flatMap((r) => (r.from[0].source.principals.includes(principal("agent")) ? r.to : []))) {
    problem(operation.paths && operation.methods, `${to} lets the agent ask for anything`);
    for (const path of operation.paths ?? [])
      for (const method of operation.methods ?? [])
        problem(
          AGENT_CALLS.some((c) => c.to === to && c.method === method && matches(path, c.path)),
          `${to} allows agent ${method} ${path}, which it never asks for`,
        );
  }
for (const d of docs.filter((x) => ["Deployment", "StatefulSet"].includes(x.kind) && !OBSERVERS.includes(x.metadata.name))) {
  const name = d.metadata.name;
  for (const kind of ["ServiceAccount", "Service", "Sidecar", "AuthorizationPolicy", "DestinationRule"]) problem(get(kind, name), `${name} has no ${kind}`);
  problem(d.spec.template.spec.serviceAccountName === name, `${name} does not run as its own identity`);
}
// A database accepts exactly the services that are given its address.
for (const [db, variable] of [
  ["mongo", "MONGODB_URI"],
  ["postgres", "DATABASE_URL"],
  ["redis", "REDIS_URL"],
  ["rabbitmq", "RABBITMQ_URL"],
]) {
  const uses = CALLERS.filter((n) => env(n)[variable]).sort();
  const may = get("AuthorizationPolicy", db)
    .spec.rules[0].from[0].source.principals.map((p) => p.split("/").at(-1))
    .sort();
  problem(JSON.stringify(uses) === JSON.stringify(may), `${db} is used by ${uses} but lets in ${may}`);
  for (const from of uses) problem(JSON.stringify(get("Sidecar", from).spec.egress).includes(`"./${host(db)}"`), `${from} is given ${db}, but its Sidecar does not let it reach it`);
}
// The proxies retry by themselves only what cannot have arrived. Anything more is for reads.
for (const vs of docs.filter((d) => d.kind === "VirtualService"))
  for (const r of vs.spec.http) {
    const read = r.match?.every((m) => m.method?.exact === "GET");
    const on = r.retries?.attempts ? r.retries.retryOn?.split(",") : [];
    problem(on, `${vs.metadata.name}/${r.name} retries whatever Istio finds fit`);
    problem(read || (on ?? []).every((c) => c === "connect-failure" || c === "refused-stream"), `${vs.metadata.name}/${r.name} could repeat a write`);
  }
// Every internal call carries the trace on, the same way in each service.
for (const { file, traced } of outgoingCalls) problem(traced, `${file} calls a service without traceHeaders()`);
// What every NestJS service treats a request with is one set of files, kept the same: a fix made in one belongs in all.
for (const file of [
  "main.ts",
  "agent/agent.guard.ts",
  "auth/service-key.guard.ts",
  "health/health.module.ts",
  "logger/app-logger.ts",
  "rate-limit/*.ts",
  "roles/roles.{decorator,enum,guard}.ts",
  "utils/{all-exceptions.filter,api-response,api-result.decorator,app-error,app-validation.pipe,environment,failure-reason,security-headers,trace-context,transformers,validate-config}.ts",
  "utils/validators/*.ts",
]) {
  const byName = Map.groupBy(globSync(`*-service/src/${file}`, { cwd: ROOT }), (f) => f.split("/src/")[1]);
  for (const [name, found] of byName) problem(new Set(found.map(read)).size === 1, `the services' ${name} files differ`);
}
// Every service whose code can use RabbitMQ is given it, and all send their notices the same way.
problem(JSON.stringify(USES_RABBITMQ) === JSON.stringify(SERVICES.filter((s) => env(s).RABBITMQ_URL)), `${USES_RABBITMQ} can use RabbitMQ, but others are given it`);
const publishers = globSync("*-service/src/notices/rabbitmq-notice.publisher.ts", { cwd: ROOT });
problem(publishers.length === USES_RABBITMQ.length - 1, "a service that uses RabbitMQ has no notice publisher");
for (const same of Map.groupBy(publishers, (f) => f.split("/").at(-1)).values()) problem(new Set(same.map(read)).size === 1, "the services' notice publishers differ");

// The alerts that are read from log lines look for words the services write: were one reworded, its alert would never fire.
for (const [words, file] of [
  ["Obligation stuck", "booking-service/src/sweeps/sweep-failure.ts"],
  ["sweep failed", "payment-service/src/payments/wallet-plan-sweep.service.ts"],
  ["set aside in the dead-letter queue", "notification-service/src/notices/notice.consumer.ts"],
]) {
  problem(read("deploy/k8s/base/observability/loki-rules.yml").includes(words), `no alert looks for "${words}"`);
  problem(read(file).includes(words), `${file} no longer writes "${words}", which an alert looks for`);
}

const listed = parseAllDocuments(read("deploy/k8s/base/kustomization.yaml"))[0].toJS().resources;
const present = globSync("deploy/k8s/base/**/*.yaml", { cwd: ROOT }).map((f) => f.slice("deploy/k8s/base/".length));
for (const f of present) problem(f === "kustomization.yaml" || listed.includes(f), `${f} is not in kustomization.yaml`);

if (errors.length) {
  console.error([...new Set(errors)].map((e) => `- ${e}`).join("\n"));
  process.exit(1);
}
console.log(`The mesh's files agree with the code: ${INTERNAL_CALLS.length} internal calls and ${AGENT_CALLS.length} of the assistant, ${SERVICES.length} services.`);
