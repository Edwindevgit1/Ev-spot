// Does the mesh do what its files say? Tries it on a running cluster, with the real services:
//   node deploy/k8s/verify.mjs <address of the ingress>
// It creates accounts and money, takes services down and puts failing stand-ins in their place, so it only runs against a
// throwaway kind cluster (see the mesh job in .github/workflows/ci.yml). What it expects comes from the services' code
// (calls.mjs), not from the mesh's files. In a GitHub workflow the results
// also go to its summary.
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import http from "node:http";
import { AGENT_CALLS, CALLERS, DATABASE_OF, dependencies, INTERNAL_CALLS, INTERNAL_ROUTES, SERVICES, USES_RABBITMQ } from "./calls.mjs";

const NS = "evspot";
const OUTSIDE = "mesh-outside";
const OTHER = "mesh-other";
const BASE = new URL(process.argv[2] ?? "http://localhost:8080");
const IN_POD = readFileSync(new URL("in-pod.mjs", import.meta.url), "utf8");
const STAND_IN = readFileSync(new URL("stand-in.mjs", import.meta.url), "utf8");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- the cluster

let context = [];
const kubectl = (args, { input, timeoutMs = 90_000, mayFail = false } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn("kubectl", [...context, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0 || mayFail) resolve(out);
      else reject(new Error(`kubectl ${args.slice(0, 6).join(" ")}: ${err.trim().slice(0, 400) || `exit ${code}`}`));
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
const getJson = async (...args) => JSON.parse(await kubectl(["get", ...args, "-o", "json"]));
const apply = (...items) => kubectl(["apply", "-f", "-"], { input: JSON.stringify({ apiVersion: "v1", kind: "List", items }) });

const currentContext = (await kubectl(["config", "current-context"])).trim();
if (!currentContext.startsWith("kind-")) {
  console.error(`"${currentContext}" is not a kind cluster. This check breaks things on purpose and only runs on a throwaway one.`);
  process.exit(2);
}
// From here on this cluster, also when somebody switches kubectl to another one meanwhile.
context = ["--context", currentContext];

/** What keeps data, and is not spoken to over HTTP. */
const DATABASES = ["mongo", "postgres", "redis", "rabbitmq"];
const PORTS = Object.fromEntries((await getJson("-n", NS, "services")).items.map((s) => [s.metadata.name, s.spec.ports[0].port]));
const address = (to) => `http://${to}.${NS}.svc.cluster.local:${PORTS[to]}`;
// The gateway's image is on the node already, and has Node.js.
const IMAGE = (await getJson("-n", NS, "deployment", "api-gateway")).spec.template.spec.containers[0].image;
const SECRET = Buffer.from((await getJson("-n", NS, "secret", "evspot-secrets")).data.JWT_ACCESS_SECRET, "base64").toString();

/** A pod that waits to be told whom to call, with the identity of one of the services. */
const caller = (name, { namespace = NS, account = "default", labels = {}, key = false, args, ports, ready, env = [] } = {}) => ({
  apiVersion: "v1",
  kind: "Pod",
  metadata: {
    name,
    namespace,
    labels: { "evspot-check": "true", app: "probe", ...labels },
    annotations: { "sidecar.istio.io/proxyCPU": "10m", "sidecar.istio.io/proxyMemory": "48Mi" },
  },
  spec: {
    serviceAccountName: account,
    automountServiceAccountToken: false,
    enableServiceLinks: false,
    terminationGracePeriodSeconds: 1,
    securityContext: { runAsNonRoot: true, runAsUser: 1000, seccompProfile: { type: "RuntimeDefault" } },
    containers: [
      {
        name: "app",
        image: IMAGE,
        imagePullPolicy: "IfNotPresent",
        command: ["node"],
        args: args ?? ["-e", "process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1e6)"],
        env: [...env, ...(key ? [{ name: "INTERNAL_SERVICE_KEY", valueFrom: { secretKeyRef: { name: "evspot-secrets", key: "INTERNAL_SERVICE_KEY" } } }] : [])],
        ports,
        readinessProbe: ready,
        resources: { requests: { cpu: "5m", memory: "32Mi" } },
        securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } },
      },
    ],
  },
});
const isReady = (...names) => kubectl(["-n", NS, "wait", "--for=condition=Ready", ...names.map((n) => `pod/${n}`), "--timeout=180s"], { timeoutMs: 200_000 });

/** Makes calls from inside a container and says what came back, in the same order. */
const callFrom = async (target, calls, { namespace = NS, timeoutMs = 90_000 } = {}) =>
  JSON.parse(
    await kubectl(["-n", namespace, "exec", "-i", target, "-c", "app", "--", "node", "--input-type=module", "-"], { input: `globalThis.CALLS = ${JSON.stringify(calls)};\n${IN_POD}`, timeoutMs }),
  );
const probe = (name) => `probe-${name}`;
/** One call with the identity of a service. */
const as = async (from, call, options) => (await callFrom(probe(from), [call], options))[0];

const inspect = async (app, port, path) => {
  const pod = (await getJson("-n", NS, "pods", "-l", `app=${app}`)).items[0].metadata.name;
  return JSON.parse(await kubectl(["get", "--raw", `/api/v1/namespaces/${NS}/pods/${pod}:${port}/proxy${path}`]));
};
/** Beside the mesh, not in it (observability.yaml). */
const OBSERVERS = ["prometheus", "kube-state-metrics", "alertmanager", "loki", "alloy", "tempo", "grafana"];
const metric = async (query) => (await inspect("prometheus", 9090, `/api/v1/query?query=${encodeURIComponent(query)}`)).data.result;

// ---------------------------------------------------------------- the outside

const base64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** What the auth service would hand out at sign-in. */
const session = (id, role) => {
  const now = Math.floor(Date.now() / 1000);
  const token = `${base64({ alg: "HS256", typ: "JWT" })}.${base64({ sub: id, role, iat: now, exp: now + 3600 })}`;
  const signed = `${token}.${createHmac("sha256", SECRET).update(token).digest("base64url")}`;
  return { id, headers: { cookie: `ev_${id}_access=${signed}`, "x-session-role": id } };
};

/** A browser's request, through the ingress. */
const browse = (path, { method = "GET", who, body, headers = {}, timeoutMs = 60_000 } = {}) =>
  new Promise((resolve) => {
    const started = Date.now();
    const payload = body && JSON.stringify(body);
    const req = http.request(
      new URL(path, BASE),
      { method, agent: false, headers: { ...who?.headers, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}), ...headers } },
      (res) => {
        let text = "";
        res.setEncoding("utf8").on("data", (d) => (text += d));
        const done = () => resolve({ status: res.statusCode, headers: res.headers, body: text, ms: Date.now() - started });
        res.once("end", done).once("error", done);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error("no answer in time")));
    req.once("error", (e) => resolve({ status: 0, headers: {}, body: e.message, ms: Date.now() - started }));
    req.end(payload);
  });
const data = (answer) => {
  try {
    return JSON.parse(answer.body).data;
  } catch {
    return undefined;
  }
};

/** Opens a live stream like a browser that would take a compressed one, and notes what arrives and when. */
const listen = (path, who) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const req = http.get(new URL(path, BASE), { agent: false, headers: { ...who.headers, accept: "text/event-stream", "accept-encoding": "gzip, deflate, br" } }, (res) => {
      const pieces = [];
      const stream = { status: res.statusCode, headers: res.headers, pieces, ended: false, close: () => req.destroy() };
      res.setEncoding("utf8").on("data", (text) => pieces.push({ text, at: Date.now(), ms: Date.now() - started }));
      res.once("close", () => (stream.ended = true)).on("error", () => undefined);
      resolve(stream);
    });
    req.once("error", reject);
  });

// ---------------------------------------------------------------- the results

const results = [];
let section = "";
const short = (value) => (typeof value === "string" ? value : JSON.stringify(value)).slice(0, 600);
const begin = (name) => {
  section = name;
  console.log(`\n${name}`);
};
/** `run` returns what it saw, or throws what was wrong. One failure does not keep the rest from being tried. */
const check = async (name, run) => {
  const at = section;
  const started = Date.now();
  let seen;
  let ok = true;
  try {
    seen = (await run()) ?? "";
  } catch (e) {
    ok = false;
    seen = e.message;
  }
  results.push({ section: at, name, ok, seen: short(seen) });
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)${seen ? `\n         ${short(seen)}` : ""}`);
  return ok;
};
const must = (condition, message, seen) => {
  if (!condition) throw new Error(seen === undefined ? message : `${message}: ${short(seen)}`);
};
/** Tries until it is so. */
const until = async (what, seconds, run) => {
  const end = Date.now() + seconds * 1000;
  let last;
  do {
    try {
      last = await run();
      if (last) return last;
    } catch (e) {
      last = e.message;
    }
    await sleep(1000);
  } while (Date.now() < end);
  throw new Error(`${what} did not happen within ${seconds} s${last ? ` (${short(last)})` : ""}`);
};

const REFUSED_BY_MESH = "RBAC: access denied";
const refused = (r) => r.status === 403 && r.body.includes(REFUSED_BY_MESH);
const reached = (r) => r.status >= 200 && r.status < 500 && !refused(r);
const brief = ({ status, body, ms }) => ({ status, ms, body: body?.slice(0, 80) });

// ---------------------------------------------------------------- the checks

async function identity() {
  begin("Sidecars and mutual TLS");
  await check("every pod of the application has its proxy, and it is ready", async () => {
    const pods = (await getJson("-n", NS, "pods")).items.filter((p) => !OBSERVERS.includes(p.metadata.labels?.app) && p.status.phase === "Running");
    const missing = pods.filter((p) => {
      // Kubernetes runs it as an init container that keeps running.
      const has = [...(p.spec.initContainers ?? []), ...p.spec.containers].some((c) => c.name === "istio-proxy");
      const ready = [...(p.status.initContainerStatuses ?? []), ...p.status.containerStatuses].some((c) => c.name === "istio-proxy" && c.ready);
      return !has || !ready;
    });
    must(
      missing.length === 0,
      "without a ready proxy",
      missing.map((p) => p.metadata.name),
    );
    const apps = new Set(pods.map((p) => p.metadata.labels.app));
    for (const name of [...CALLERS, ...DATABASES]) must(apps.has(name), `no pod of ${name}`);
    return `${pods.length} pods, ${apps.size - 1} workloads`;
  });

  const pods = (await getJson("-n", NS, "pods")).items.filter((p) => p.status.podIP);
  const ipOf = (app) => pods.find((p) => p.metadata.labels?.app === app)?.status.podIP;
  const web = [...CALLERS];
  await check("without a certificate nothing answers, by name or by the pod's own address", async () => {
    const calls = web.flatMap((to) => [`${address(to)}/health`, `http://${ipOf(to)}:${PORTS[to]}/health`].map((url) => ({ url, timeoutMs: 5_000 })));
    const databases = DATABASES.flatMap((db) => [`${db}.${NS}.svc.cluster.local`, ipOf(db)].map((host) => ({ database: db, host, port: PORTS[db] })));
    // The same pod does reach what is not in the mesh, so it is the mesh that refuses it and not the network.
    const control = { url: `http://${ipOf("grafana")}:3000/api/health` };
    const answers = await callFrom("outsider", [...calls, ...databases, control], { namespace: OUTSIDE });
    must(answers.at(-1).status === 200, "the control call failed", answers.at(-1));
    calls.forEach((c, i) => must(answers[i].status === 0, `${c.url} answered`, brief(answers[i])));
    databases.forEach((c, i) => must(answers[calls.length + i].status === "refused", `${c.database} at ${c.host}`, answers[calls.length + i]));
    return `${calls.length + databases.length} plain connections cut off: ${web.length} workloads and ${DATABASES.length} databases`;
  });
  await check("a service of the same name in another namespace is somebody else", async () => {
    const wanted = INTERNAL_CALLS.filter((c) => c.from === "booking");
    const answers = await callFrom(
      "impostor",
      wanted.map((c) => ({ method: c.method, url: address(c.to) + c.path })),
      { namespace: OTHER },
    );
    answers.forEach((a, i) => must(refused(a), `${wanted[i].to} let it in`, brief(a)));
    return `${wanted.length} calls refused, with a valid certificate of this mesh`;
  });
}

const matrix = [];
async function authorization() {
  begin("Who may call whom");
  await check("every caller with every internal address: allowed where the code makes the call, refused everywhere else", async () => {
    const wrong = [];
    let yes = 0;
    let no = 0;
    await Promise.all(
      CALLERS.map(async (from) => {
        const wanted = INTERNAL_ROUTES.flatMap((r) => r.methods.map((method) => ({ to: r.service, method, path: r.sample, route: r.path })));
        const answers = await callFrom(
          probe(from),
          wanted.map((c) => ({ method: c.method, url: address(c.to) + c.path })),
        );
        wanted.forEach((c, i) => {
          const may = INTERNAL_CALLS.some((x) => x.from === from && x.to === c.to && x.method === c.method && x.route === c.route);
          // Sent without the services' key. So one that the mesh lets through is refused by the service, which shows both.
          const got = refused(answers[i]) ? false : answers[i].status === 401 && answers[i].body.includes("SERVICE_KEY_INVALID") ? true : null;
          if (got !== may) wrong.push(`${from} ${c.method} ${c.to}${c.route}: ${JSON.stringify(brief(answers[i]))}`);
          else if (may) yes++;
          else no++;
          if (may) matrix.push({ from, to: c.to, what: `${c.method} ${c.route}`, ok: got === true });
        });
      }),
    );
    must(wrong.length === 0, `${wrong.length} wrong`, wrong.slice(0, 5));
    return `${yes} allowed (and then refused by the service itself, for want of its key), ${no} refused by the mesh`;
  });
  await check("the other addresses: the API gateway reaches every service, the assistant what it asks for, nobody else any", async () => {
    const wrong = [];
    let count = 0;
    await Promise.all(
      CALLERS.map(async (from) => {
        const wanted = [
          ...[...SERVICES, "api-gateway", "web"].map((to) => ({ to, method: "GET", path: "/health", may: (from === "api-gateway" && SERVICES.includes(to)) || (from === "agent" && to === "user") })),
          ...AGENT_CALLS.filter((c) => c.path !== "/health").map((c) => ({ ...c, may: from === "agent" || from === "api-gateway" })),
          { to: "wallet", method: "POST", path: "/wallet/topup", may: from === "api-gateway" },
        ];
        const answers = await callFrom(
          probe(from),
          wanted.map((c) => ({ method: c.method, url: address(c.to) + c.path })),
        );
        wanted.forEach((c, i) => {
          count++;
          const right = c.may ? reached(answers[i]) : refused(answers[i]);
          if (!right) wrong.push(`${from} ${c.method} ${c.to}${c.path}: ${JSON.stringify(brief(answers[i]))}`);
          if (c.may && from === "agent") matrix.push({ from, to: c.to, what: `${c.method} ${c.path}`, ok: right });
        });
        if (from === "api-gateway") for (const to of SERVICES) matrix.push({ from, to, what: "everything but /internal", ok: !wrong.some((w) => w.startsWith(from)) });
      }),
    );
    must(wrong.length === 0, `${wrong.length} wrong`, wrong.slice(0, 5));
    return `${count} calls`;
  });
  await check("/internal cannot be reached from the gateway by spelling it differently", async () => {
    const real = "/internal/users/overview";
    const spellings = [
      real,
      "//internal/users/overview",
      "/internal//users/overview",
      "/./internal/users/overview",
      "/cars/../internal/users/overview",
      "/cars/%2e%2e/internal/users/overview",
      "/%69nternal/users/overview",
      "/internal%2Fusers%2Foverview",
      "/INTERNAL/users/overview",
      "/internal;x/users/overview",
      "/cars/..%2finternal/users/overview",
      "/%2finternal/users/overview",
      "/\\internal/users/overview",
      "/internal/users/overview/",
      "/internal/users/overview?x",
    ];
    const calls = spellings.map((path) => ({ url: address("user"), path, key: true }));
    const allowed = await as("payment", calls[0]);
    must(allowed.status === 200, "the one who may ask gets no answer", brief(allowed));
    const answers = await callFrom(probe("api-gateway"), calls);
    answers.forEach((a, i) => must(a.status >= 300 && a.status < 500, `${spellings[i]} got through`, brief(a)));
    return `${spellings.length} spellings, with the services' key`;
  });
  await check("/internal cannot be reached from the outside", async () => {
    for (const path of ["/internal/users/overview", "/api/internal/users/overview", "/api//internal/users", "/api/%69nternal/users", "/api/cars/..%2f..%2finternal/users"]) {
      const answer = await browse(path);
      // What is not under /api/ is the web app's, which has a page for any address.
      const page = answer.status === 200 && answer.headers["content-type"]?.includes("text/html");
      must(!answer.body.includes("SERVICE_KEY_INVALID") && (page || [400, 401, 403, 404].includes(answer.status)), path, brief(answer));
    }
  });
  await check("a database lets in only the services that use it", async () => {
    const wrong = [];
    await Promise.all(
      CALLERS.map(async (from) => {
        const kinds = DATABASES;
        const answers = await callFrom(
          probe(from),
          kinds.map((database) => ({ database, host: `${database}.${NS}.svc.cluster.local`, port: PORTS[database] })),
        );
        kinds.forEach((kind, i) => {
          const may = DATABASE_OF[from] === kind || (kind === "rabbitmq" && USES_RABBITMQ.includes(from));
          if ((answers[i].status === "answered") !== may) wrong.push(`${from} ${kind}: ${answers[i].status}`);
          if (may) matrix.push({ from, to: kind, what: kind === "rabbitmq" ? "notices" : "its own database", ok: answers[i].status === "answered" });
        });
      }),
    );
    must(wrong.length === 0, "wrong", wrong);
    return `${CALLERS.length * DATABASES.length} pairs`;
  });
  await check("every copy of the gateway counts its clients in Redis", async () => {
    const pods = (await getJson("-n", NS, "pods", "-l", "app=api-gateway")).items.map((p) => p.metadata.name);
    must(pods.length > 1, "only one copy runs", pods);
    await until("the shared count", 30, async () => {
      // Whichever copy these go to. Not to sign-in, whose few calls a minute the checks below need.
      await Promise.all(Array.from({ length: 10 }, () => browse("/api/user/profile")));
      const logs = await Promise.all(pods.map((pod) => kubectl(["-n", NS, "logs", pod, "-c", "app"])));
      return logs.every((text) => text.includes("Rate limits are shared through Redis"));
    });
    const keys = await kubectl(["-n", NS, "exec", "deploy/redis", "-c", "redis", "--", "redis-cli", "--scan", "--pattern", "evspot:gateway:rate:*"]);
    must(keys.trim(), "Redis has no counts");
    return `${pods.length} copies`;
  });

  begin("The real services, from inside their own containers");
  const node = SERVICES.filter((s) => s !== "agent");
  await check("each one reaches every service it calls", async () => {
    let count = 0;
    await Promise.all(
      node.map(async (from) => {
        const wanted = INTERNAL_CALLS.filter((c) => c.from === from);
        const answers = await callFrom(
          `deploy/${from}`,
          wanted.map((c) => ({ method: c.method, url: `http://${c.to}:${PORTS[c.to]}${c.path}` })),
        );
        answers.forEach((a, i) => must(a.body?.includes("SERVICE_KEY_INVALID"), `${from} to ${wanted[i].to}`, brief(a)));
        count += wanted.length;
      }),
    );
    const agent = `import json, urllib.request, urllib.error
for url in ${JSON.stringify(AGENT_CALLS.filter((c) => c.method === "GET").map((c) => `http://${c.to}:${PORTS[c.to]}${c.path}`))}:
    try: status, body = urllib.request.urlopen(url, timeout=10).status, ""
    except urllib.error.HTTPError as e: status, body = e.code, e.read().decode()
    if status not in (200, 400, 401) or "RBAC" in body: raise SystemExit(f"{url}: {status} {body[:80]}")
print("fine")`;
    must((await kubectl(["-n", NS, "exec", "-i", "deploy/agent", "-c", "app", "--", "python", "-"], { input: agent })).includes("fine"), "the assistant");
    return `${count} kinds of call, and the assistant's`;
  });
  await check("and nothing it has no business with", async () => {
    let count = 0;
    await Promise.all(
      node.map(async (from) => {
        const others = [...SERVICES, "api-gateway", "web"].filter((to) => to !== from && !dependencies(from).includes(to));
        const answers = await callFrom(
          `deploy/${from}`,
          others.map((to) => ({ url: `http://${to}:${PORTS[to]}/health`, timeoutMs: 8_000 })),
        );
        answers.forEach((a, i) => must(a.status === 0 || a.status >= 500 || refused(a), `${from} reached ${others[i]}`, brief(a)));
        count += others.length;
      }),
    );
    return `${count} pairs`;
  });
}

let driver;
/** Makes an account, of which the user service tells the person with a notice. */
const newDriver = async () => {
  const made = await as("auth", {
    method: "POST",
    url: `${address("user")}/internal/users`,
    key: true,
    body: { name: "Mesh Check", email: `mesh-${randomUUID()}@example.com`, phone: "+919876543210", role: "user" },
  });
  must(made.status === 201, "not made", brief(made));
  return session(JSON.parse(made.body).data.account.id, "user");
};
const walletOf = async () => data(await browse("/api/wallet", { who: driver }));
async function application() {
  begin("The application, through the ingress and the API gateway");
  await check("an account is made (auth to user) and signs in", async () => {
    driver = await newDriver();
    const profile = await browse("/api/user/profile", { who: driver });
    must(profile.status === 200, "profile", brief(profile));
  });
  await check("the pages, and every service that a driver uses, answer", async () => {
    const page = await browse("/");
    must(page.status === 200 && page.headers["content-type"]?.includes("text/html"), "the web app", brief(page));
    const refusal = await browse("/api/auth/login", { method: "POST", body: { email: "nobody@example.com", password: "not-a-password" } });
    must(refusal.status === 401 && refusal.body.includes("success"), "the auth service", brief(refusal));
    for (const path of ["/api/cars", "/api/favorites", "/api/bookings", "/api/walk-ins", "/api/wallet", "/api/user/notifications", "/api/agent/health"]) {
      const answer = await browse(path, { who: driver });
      must(answer.status === 200, path, brief(answer));
    }
  });
  await check("nobody gets in without a session, or with a forged one", async () => {
    const forged = { ...driver.headers, cookie: driver.headers.cookie.slice(0, -4) + "AAAA" };
    must((await browse("/api/wallet")).status === 401, "without a session");
    must((await browse("/api/wallet", { headers: forged })).status === 401, "with a forged session");
    must((await browse("/api/admin/users", { who: driver })).status === 403, "a driver as an admin");
  });
  await check("the same payment sent ten times at once is taken once", async () => {
    const bookingId = randomBytes(12).toString("hex");
    const key = randomUUID();
    const operation = (name, ...args) => ({
      method: "POST",
      url: `${address("wallet")}/internal/wallet/${name}`,
      key: true,
      together: true,
      body: { count: args.length, args: Object.fromEntries(args.map((a, i) => [i, a])) },
    });
    const funded = await as("booking", operation("creditEnergyOnce", driver.id, 50_000, `mesh-${key}`));
    must(JSON.parse(funded.body).ok === true, "no money to begin with", brief(funded));
    const before = (await walletOf()).balancePaise;
    const answers = await callFrom(
      probe("booking"),
      Array.from({ length: 10 }, () => operation("payForRequest", driver.id, 7_000, { $oid: bookingId }, key, 1)),
    );
    for (const a of answers) must(a.status === 200 && JSON.parse(a.body).result?.status === "paid", "refused", brief(a));
    const after = await walletOf();
    must(before - after.balancePaise === 7_000, "the balance went from and to", [before, after.balancePaise]);
    must(after.transactions.filter((t) => t.amountPaise === 7_000).length === 1, "its lines", after.transactions);
    return `balance ${before} to ${after.balancePaise} paise, one line`;
  });
}

async function streams() {
  begin("Live streams and unused connections");
  let stream;
  const idle = check("a connection that went unused for five seconds is not a failed request", async () => {
    // Node.js and the assistant's server close one after 5 s by default. Around that moment, again and again.
    const moments = [0, 4_900, 9_900, 14_950, 19_950, 24_970, 30_000, 35_020, 40_060].map((after) => after + 1);
    const calls = moments.flatMap((after) => SERVICES.map((to) => ({ to, url: `${address(to)}/health`, after })));
    const answers = await callFrom(probe("api-gateway"), calls);
    const failed = answers.map((a, i) => ({ to: calls[i].to, ...brief(a) })).filter((a) => a.status !== 200);
    must(failed.length === 0, `${failed.length} of ${calls.length} failed`, failed);
    return `${calls.length} calls, about 5 s apart`;
  });
  await check("a live stream starts at once, uncompressed", async () => {
    stream = await listen(`/api/user/notifications/stream?session=${driver.id}`, driver);
    must(stream.status === 200 && stream.headers["content-type"]?.startsWith("text/event-stream"), "answer", [stream.status, stream.headers]);
    must(!stream.headers["content-encoding"], "compressed", stream.headers["content-encoding"]);
    const first = await until("the first event", 5, () => stream.pieces.find((p) => p.text.includes("event: ready")));
    must(first.ms < 3_000, "slow", first.ms);
    return `first event after ${first.ms} ms`;
  });
  await check("a notification that another service sends is on the stream at once", async () => {
    const title = `Mesh ${randomUUID().slice(0, 8)}`;
    const notice = { method: "POST", url: `${address("notification")}/internal/notifications`, key: true, body: { key: randomUUID(), userId: driver.id, title, body: "Sent by booking." } };
    const started = Date.now();
    const [stored, again] = [await as("booking", notice), await as("booking", notice)];
    must(stored.status === 201 && again.status === 200, "stored, and once only", [stored.status, again.status]);
    const piece = await until("the event", 5, () => stream.pieces.find((p) => p.at >= started && p.text.includes("event: ") && !p.text.includes("event: ready")));
    const list = await browse("/api/user/notifications", { who: driver });
    must(list.body.split(title).length === 2, "not in the list once", brief(list));
    return `${piece.at - started} ms after it was sent, with the time to start the sender`;
  });
  await check("a quiet stream stays open, and its heartbeats arrive", async () => {
    await until("a heartbeat", 40, () => stream.pieces.some((p) => p.text.includes(": ping")));
    await sleep(Math.max(0, 40_000 - (Date.now() - stream.pieces[0].at)));
    must(!stream.ended, "the stream was cut off");
    stream.close();
    return "open for 40 s";
  });
  await idle;
}

/** How many notices a person has, once there are any. */
const noticesOf = async (who) => data(await browse("/api/user/notifications", { who }))?.notifications.length;
const log = async (service) => await kubectl(["-n", NS, "logs", `deploy/${service}`, "-c", "app"]);
const THROUGH = "Notices go through RabbitMQ";

async function notices() {
  begin("Notices through RabbitMQ");
  await check("an account's welcome goes through RabbitMQ and reaches the person", async () => {
    await until("a notice through RabbitMQ", 60, async () => {
      const who = await newDriver();
      await until("the welcome", 20, () => noticesOf(who));
      return (await log("user")).includes(THROUGH);
    });
    must((await log("notification")).includes("Notices arrive through RabbitMQ"), "the notification service does not listen");
  });
  await check("while the notification service is away RabbitMQ keeps the notice, and it arrives once", async () => {
    const who = await without("notification", async () => {
      const made = await newDriver();
      await until("the notice in the queue", 30, async () => {
        const queues = await kubectl(["-n", NS, "exec", "statefulset/rabbitmq", "-c", "rabbitmq", "--", "rabbitmqctl", "-q", "list_queues", "--no-table-headers", "name", "messages"]);
        return /^notification\.notices\s+[1-9]/m.test(queues);
      });
      return made;
    });
    await until("the welcome", 60, () => noticesOf(who));
    must((await noticesOf(who)) === 1, "more than once");
  });
  await check("without RabbitMQ the notices go over HTTP, and through it again when it is back", async () => {
    const times = async () => (await log("user")).split(THROUGH).length;
    const before = await times();
    await without(
      "rabbitmq",
      async () => {
        const who = await newDriver();
        await until("the welcome", 30, () => noticesOf(who));
      },
      "statefulset",
    );
    await until("a notice through RabbitMQ again", 90, async () => {
      await newDriver();
      return (await times()) > before;
    });
  });
}

/** A service taken away, and put back however it ends. */
const without = async (service, run, kind = "deploy") => {
  await kubectl(["-n", NS, "scale", `${kind}/${service}`, "--replicas=0"]);
  try {
    await kubectl(["-n", NS, "wait", "--for=delete", "pod", "-l", `app=${service}`, "--timeout=120s"], { timeoutMs: 130_000 });
    return await run();
  } finally {
    await kubectl(["-n", NS, "scale", `${kind}/${service}`, "--replicas=1"]);
    await kubectl(["-n", NS, "rollout", "status", `${kind}/${service}`, "--timeout=180s"], { timeoutMs: 190_000 });
  }
};
const standInName = (service) => `stand-in-${service}`;
/** Has the stand-in behave in a way from now on, and forget what arrived. Without one: says what arrived. */
const standIn = async (service, mode = "") =>
  JSON.parse(await kubectl(["-n", NS, "exec", standInName(service), "-c", "app", "--", "node", "-e", `fetch("http://127.0.0.1:9999/${mode}").then((r) => r.text()).then((t) => console.log(t))`]))
    .arrived;
const withStandIn = async (service, ask, run) => {
  try {
    await apply(
      caller(standInName(service), {
        account: service,
        labels: { app: service },
        args: ["--input-type=module", "-e", STAND_IN],
        env: [{ name: "PORT", value: String(PORTS[service]) }],
        ports: [{ name: "http", containerPort: PORTS[service] }],
        ready: { httpGet: { path: "/health", port: "http" }, periodSeconds: 1 },
      }),
    );
    await isReady(standInName(service));
    await until(`the stand-in for ${service}`, 30, async () => (await ask()).body?.includes("STAND_IN"));
    return await run();
  } finally {
    await kubectl(["-n", NS, "delete", "pod", standInName(service), "--ignore-not-found", "--wait=true"]);
  }
};

const operation = (to, path) => ({ method: "POST", url: address(to) + path, body: { count: 0, args: {} }, timeoutMs: 50_000 });
/** Everything that moves money or a booking, between the services and from a browser. */
const writes = () => {
  const id = randomBytes(12).toString("hex");
  const owner = session(id, "owner");
  return {
    wallet: {
      inside: [
        ["booking", "/internal/wallet/payForRequest"],
        ["payment", "/internal/wallet/debitPlanOnce"],
      ],
      outside: [["/wallet/topup", driver]],
    },
    booking: {
      inside: [
        ["payment", "/internal/booking/settle"],
        ["charging", "/internal/charging/energy"],
      ],
      outside: [
        ["/bookings", driver],
        [`/bookings/${id}/pay`, driver],
        [`/owner/bookings/${id}/complete`, owner],
      ],
    },
    payment: {
      inside: [
        ["booking", "/internal/payment/commission.record"],
        ["subscription", "/internal/payment/start"],
      ],
      outside: [
        ["/owner/subscription/payments", owner],
        ["/webhooks/provider", undefined],
      ],
    },
  };
};
/** What a client would send to have the proxies repeat its request. */
const ORDERS = { "x-envoy-retry-on": "5xx,reset,connect-failure", "x-envoy-max-retries": "5", "x-envoy-retriable-status-codes": "503" };

async function neverTwice(service, { inside, outside }) {
  for (const [mode, story] of [
    ["answer-503", "answers 503"],
    ["break-off", "breaks off half way"],
  ])
    await check(`${service} ${story}: each write arrives once`, async () => {
      await standIn(service, mode);
      const statuses = await Promise.all([
        ...inside.map(async ([from, path]) => (await as(from, operation(service, path))).status),
        ...outside.map(async ([path, who]) => (await browse(`/api${path}`, { method: "POST", who, body: {}, headers: ORDERS })).status),
      ]);
      must(
        statuses.every((s) => s >= 500),
        "the callers were told",
        statuses,
      );
      const arrived = await standIn(service);
      for (const [, path] of inside) must(arrived[`POST ${path}`] === 1, `${path} arrived`, arrived);
      for (const [path] of outside) must(arrived[`POST ${path}`] === 1, `${path} arrived`, arrived);
      return arrived;
    });
}

async function failures() {
  const before = await walletOf().catch(() => undefined);
  const all = writes();
  const askWallet = () => as("booking", operation("wallet", "/internal/wallet/x"));

  begin("Failures: nothing about money or bookings is repeated, and nobody waits for ever");
  await Promise.all([
    without("wallet", async () => {
      await check("a service that is gone is an answer at once, and only its own part of the application is missing", async () => {
        const answers = await until("quick refusals", 20, async () => {
          const got = [await askWallet(), await browse("/api/wallet", { who: driver })];
          return got.every((a) => a.status >= 500 && a.ms < 3_000) && got;
        });
        const other = await browse("/api/user/profile", { who: driver });
        must(other.status === 200, "the user service", brief(other));
        return answers.map(brief);
      });
      await withStandIn("wallet", askWallet, async () => {
        await neverTwice("wallet", all.wallet);
        await check("a wallet that never answers: 504 after 12 s, once, and then the circuit breaker opens", async () => {
          await standIn("wallet", "silent");
          const waited = await callFrom(
            probe("booking"),
            Array.from({ length: 6 }, () => ({ ...operation("wallet", "/internal/wallet/payForRequest"), together: true })),
          );
          for (const a of waited) must(a.status === 504 && a.ms > 11_000 && a.ms < 15_000, "not a timeout after 12 s", waited.map(brief));
          const next = await askWallet();
          must(next.status === 503 && next.ms < 1_000, "the next caller had to wait", brief(next));
          const arrived = await standIn("wallet");
          must(arrived["POST /internal/wallet/payForRequest"] === 6 && !arrived["POST /internal/wallet/x"], "what arrived", arrived);
          return `6 timeouts, then 503 after ${next.ms} ms`;
        });
        await check("the circuit breaker closes again when the wallet is well", async () => {
          await standIn("wallet", "ok");
          const started = Date.now();
          await until("an answer", 60, async () => (await askWallet()).status === 200);
          return `after ${Math.round((Date.now() - started) / 1000)} s`;
        });
        await check("a flood is turned away at the caller: past 200 connections and 200 waiting, 503 at once", async () => {
          await standIn("wallet", "silent");
          const reached = async () => (await standIn("wallet"))["POST /internal/wallet/payForRequest"] ?? 0;
          const [answers, atOnce] = await Promise.all([
            callFrom(
              probe("payment"),
              Array.from({ length: 600 }, () => ({ ...operation("wallet", "/internal/wallet/payForRequest"), together: true })),
            ),
            // Before the first call times out, after 12 s: from then on the waiting ones take the places that come free.
            sleep(7_000).then(reached),
          ]);
          const quick = answers.filter((a) => a.status === 503 && a.ms < 6_000).length;
          const seen = { quick, atOnce, inAll: await reached() };
          must(quick >= 100, "too few were turned away", seen);
          must(atOnce > 0 && atOnce <= 200, "the wallet did not have at most 200 at once", seen);
          must(seen.inAll <= 600 - quick, "one that was turned away arrived all the same", seen);
          return `of 600 at once, ${quick} turned away; ${atOnce} reached the wallet at once, ${seen.inAll} in all`;
        });
      });
    }),
    ...["booking", "payment"].map((service) =>
      without(service, () => {
        const [from, path] = all[service].inside[0];
        return withStandIn(
          service,
          () => as(from, operation(service, path)),
          async () => {
            await neverTwice(service, all[service]);
            if (service === "booking")
              await check("a booking service that never answers: 504 after 12 s, or 35 s for its long operations, once", async () => {
                await standIn(service, "silent");
                const [quick, long] = await Promise.all([as("charging", operation(service, "/internal/charging/energy")), as(from, operation(service, path))]);
                must(quick.status === 504 && quick.ms > 11_000 && quick.ms < 15_000, "energy", brief(quick));
                must(long.status === 504 && long.ms > 34_000 && long.ms < 39_000, "the operation", brief(long));
                const arrived = await standIn(service);
                must(Object.values(arrived).every((n) => n === 1) && Object.keys(arrived).length === 2, "arrived", arrived);
                return `${quick.ms} ms and ${long.ms} ms`;
              });
          },
        );
      }),
    ),
  ]);

  await without("user", () => {
    const read = { url: `${address("user")}/internal/users/x`, timeoutMs: 20_000 };
    return withStandIn(
      "user",
      () => as("booking", read),
      async () => {
        await check("a read between services is asked again: once broken off, the second answer counts", async () => {
          await standIn("user", "break-off-once");
          const answer = await as("booking", read);
          const arrived = await standIn("user");
          must(answer.status === 200 && arrived["GET /internal/users/x"] === 2, "answer and arrivals", [brief(answer), arrived]);
        });
        await check("at most three times, and never a write", async () => {
          await standIn("user", "answer-503");
          const answers = [await as("booking", read), await as("auth", operation("user", "/internal/users"))];
          const arrived = await standIn("user");
          must(answers.every((a) => a.status === 503) && arrived["GET /internal/users/x"] === 3 && arrived["POST /internal/users"] === 1, "arrived", arrived);
          return arrived;
        });
        await check("a read that is never answered: 504 after 5 s", async () => {
          await standIn("user", "silent");
          const answer = await as("booking", read);
          must(answer.status === 504 && answer.ms > 4_000 && answer.ms < 8_000, "answer", brief(answer));
          return `${answer.ms} ms`;
        });
      },
    );
  });

  begin("Recovery");
  await check("with the services back, everything works again and the money is as it was", async () => {
    const wallet = await until("the wallet", 90, walletOf);
    must(before && wallet.balancePaise === before.balancePaise && wallet.transactions.length === before.transactions.length, "the wallet changed", [before?.balancePaise, wallet.balancePaise]);
    for (const path of ["/api/bookings", "/api/user/profile", "/api/walk-ins"]) await until(path, 60, async () => (await browse(path, { who: driver })).status === 200);
    return `balance ${wallet.balancePaise} paise`;
  });
  await check("a service whose process dies is started again and found again", async () => {
    const restarts = async () => (await getJson("-n", NS, "pods", "-l", "app=station")).items[0].status.containerStatuses.find((c) => c.name === "app").restartCount;
    const was = await restarts();
    await kubectl(["-n", NS, "exec", "deploy/station", "-c", "app", "--", "node", "-e", "process.kill(1, 'SIGTERM')"], { mayFail: true });
    await until("the restart", 60, async () => (await restarts()) > was);
    const started = Date.now();
    await until("the station service", 90, async () => (await browse("/api/favorites", { who: driver })).status === 200);
    return `answering ${Math.round((Date.now() - started) / 1000)} s after the restart`;
  });
}

/** The names of the services in a trace, however deep Tempo puts them. */
const serviceNames = (node) => {
  if (!node || typeof node !== "object") return [];
  if (node.key === "service.name") return [node.value.stringValue];
  return Object.values(node).flatMap(serviceNames);
};
/** The lines Loki has from the last two hours, or what a sum over them gives. */
const logged = async (query) => {
  const now = Date.now();
  const range = `start=${(now - 7_200_000) * 1e6}&end=${now * 1e6}&limit=100`;
  return (await inspect("loki", 3100, `/loki/api/v1/query_range?query=${encodeURIComponent(query)}&${range}`)).data.result;
};

async function observing() {
  begin("Metrics, logs, traces and alerts");
  const trace = randomBytes(16).toString("hex");
  let requestId;
  await check("one request is one trace: ingress, API gateway, booking, user", async () => {
    const answer = await browse("/api/bookings", { who: driver, headers: { traceparent: `00-${trace}-${randomBytes(8).toString("hex")}-01` } });
    must(answer.status === 200, "the request", brief(answer));
    requestId = answer.headers["x-request-id"];
    let services = [];
    await until("the trace", 60, async () => {
      services = [...new Set(serviceNames(await inspect("tempo", 3200, `/api/traces/${trace}`)))].sort();
      return ["ingressgateway", "api-gateway", "booking", "user"].every((name) => services.some((s) => s.includes(name)));
    }).catch((e) => must(false, e.message, services));
    return services.join(", ");
  });
  await check("its log line is in Loki, found by the request's id, with the trace's id", async () => {
    let lines = [];
    await until("the log line", 60, async () => {
      lines = (await logged(`{namespace="evspot", app="api-gateway", container="app"} |= "${requestId}"`)).flatMap((r) => r.values.map((v) => v[1]));
      return lines.some((line) => line.includes(trace));
    }).catch((e) => must(false, e.message, lines));
    return `${lines.length} line(s)`;
  });
  await check("Loki has the logs of every service", async () => {
    let missing = CALLERS;
    await until("the logs", 60, async () => {
      const seen = (await logged('sum by (app) (count_over_time({namespace="evspot", container="app"}[2h]))')).map((r) => r.metric.app);
      missing = CALLERS.filter((name) => !seen.includes(name));
      return missing.length === 0;
    }).catch((e) => must(false, e.message, missing));
    return `${CALLERS.length} services`;
  });
  await check("the alerts are loaded, and have somewhere to go", async () => {
    const names = async (app, port, path) => (await inspect(app, port, path)).data.groups.flatMap((g) => g.rules.map((r) => r.name));
    const numbers = await names("prometheus", 9090, "/api/v1/rules");
    const lines = await names("loki", 3100, "/prometheus/api/v1/rules");
    for (const name of ["ServiceDown", "ErrorsRising"]) must(numbers.includes(name), `Prometheus has no ${name}`, numbers);
    for (const name of ["PaymentStuck", "PaymentSweepFailing", "DeadLetter"]) must(lines.includes(name), `Loki has no ${name}`, lines);
    const alertmanagers = (await inspect("prometheus", 9090, "/api/v1/alertmanagers")).data.activeAlertmanagers;
    must(alertmanagers.length === 1, "Prometheus knows no Alertmanager", alertmanagers);
    return `${numbers.length + lines.length} alerts`;
  });
  await check("a service with no pod raises ServiceDown", async () => {
    const patch = (spec) => kubectl(["-n", NS, "patch", "deployment/chat", "--type=merge", "-p", JSON.stringify({ spec })]);
    // Its pod is replaced by one that no node can take. It is stopped first: chat's deployment recreates.
    await patch({ template: { spec: { nodeSelector: { "evspot/nowhere": "true" } } } });
    try {
      await until("the alert", 90, async () => (await metric('ALERTS{alertname="ServiceDown", deployment="chat"}')).length > 0);
    } finally {
      await patch({ template: { spec: { nodeSelector: null } } });
      await kubectl(["-n", NS, "rollout", "status", "deployment/chat", "--timeout=180s"], { timeoutMs: 200_000 });
    }
    return "raised, and chat is back";
  });
  await check("Grafana reaches the metrics, the logs and the traces, and has the dashboard", async () => {
    for (const uid of ["prometheus", "loki", "tempo"]) {
      const health = await inspect("grafana", 3000, `/api/datasources/uid/${uid}/health`);
      must(health.status === "OK", uid, health);
    }
    const found = await inspect("grafana", 3000, "/api/search?type=dash-db");
    must(
      found.some((d) => d.uid === "evspot"),
      "no dashboard",
      found,
    );
    return "3 data sources, 1 dashboard";
  });
  await check("Prometheus has every workload's calls, all of them over mutual TLS", async () => {
    let policies = [];
    // A call to each one now: a pod that was replaced above, and that nobody has called since, has nothing to count.
    const calls = await callFrom(
      probe("api-gateway"),
      SERVICES.map((name) => ({ method: "GET", url: `${address(name)}/health` })),
    );
    must(
      calls.every((c) => c.status === 200),
      "a service did not answer",
      calls.map((c, i) => `${SERVICES[i]} ${c.status}`),
    );
    let missing = CALLERS;
    await until("the metrics", 60, async () => {
      const counted = (await metric('count by (destination_workload) (istio_requests_total{reporter="destination"})')).map((r) => r.metric.destination_workload);
      missing = CALLERS.filter((name) => !counted.includes(name));
      return missing.length === 0;
    }).catch((e) => must(false, e.message, missing));
    for (const name of ["istio_requests_total", "istio_tcp_connections_opened_total"]) {
      const found = await metric(`sum by (connection_security_policy) (${name}{reporter="destination"})`);
      must(found.length > 0, `no ${name}`);
      policies = policies.concat(found.map((r) => r.metric.connection_security_policy));
    }
    must(
      policies.every((p) => p === "mutual_tls"),
      "other than mutual TLS",
      policies,
    );
    const callers = (await metric('count by (source_principal) (istio_requests_total{reporter="destination", source_principal=~"spiffe://.*"})')).length;
    must(callers >= CALLERS.length, "callers known by their certificate", callers);
    return `${callers} identities`;
  });
  await check("and the circuit breaker's opening", async () => {
    await until("the metric", 45, async () => (await metric('envoy_cluster_outlier_detection_ejections_enforced_total{cluster_name=~".*wallet.*"} > 0')).length > 0);
  });
}

// ---------------------------------------------------------------- all of it

async function prepare() {
  await apply(
    { apiVersion: "v1", kind: "Namespace", metadata: { name: OUTSIDE } },
    { apiVersion: "v1", kind: "Namespace", metadata: { name: OTHER, labels: { "istio-injection": "enabled" } } },
    { apiVersion: "v1", kind: "ServiceAccount", metadata: { name: "booking", namespace: OTHER } },
    // Made by hand: a new namespace gets its "default" one a moment later.
    { apiVersion: "v1", kind: "ServiceAccount", metadata: { name: "outsider", namespace: OUTSIDE } },
  );
  await apply(
    caller("outsider", { namespace: OUTSIDE, account: "outsider" }),
    caller("impostor", { namespace: OTHER, account: "booking" }),
    ...CALLERS.map((name) => caller(probe(name), { account: name, key: true })),
  );
  await Promise.all([
    isReady(...CALLERS.map(probe)),
    kubectl(["-n", OUTSIDE, "wait", "--for=condition=Ready", "pod/outsider", "--timeout=180s"], { timeoutMs: 200_000 }),
    kubectl(["-n", OTHER, "wait", "--for=condition=Ready", "pod/impostor", "--timeout=180s"], { timeoutMs: 200_000 }),
  ]);
}

function report() {
  const failed = results.filter((r) => !r.ok);
  const cell = (text) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
  const lines = [`## Service mesh: ${failed.length ? `${failed.length} of ${results.length} checks failed` : `all ${results.length} checks passed`}`, "", "| | Check | Seen |", "| --- | --- | --- |"];
  for (const r of results) lines.push(`| ${r.ok ? "✅" : "❌"} | **${r.section}**: ${cell(r.name)} | ${cell(r.seen)} |`);
  lines.push("", "<details><summary>Calls that are allowed, as tried</summary>", "", "| From | To | What | |", "| --- | --- | --- | --- |");
  for (const m of matrix.sort((a, b) => `${a.from} ${a.to}`.localeCompare(`${b.from} ${b.to}`))) lines.push(`| ${m.from} | ${m.to} | ${m.what} | ${m.ok ? "✅" : "❌"} |`);
  const text = [...lines, "", "Everything else was tried as well, and refused.", "</details>", ""].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(`\n${failed.length ? `${failed.length} of ${results.length} checks FAILED` : `All ${results.length} checks passed`}`);
  return failed.length ? 1 : 0;
}

try {
  console.log(`Cluster ${currentContext}, ingress ${BASE.origin}`);
  await prepare();
  for (const part of [identity, authorization, application, streams, notices, failures, observing])
    await part().catch((e) => {
      results.push({ section, name: "this part could not be finished", ok: false, seen: short(e.message) });
      console.log(`  FAIL ${section}: ${e.message}`);
    });
} catch (e) {
  results.push({ section: "Preparation", name: "the checking pods start", ok: false, seen: short(e.message) });
  console.error(e.message);
} finally {
  await kubectl(["-n", NS, "delete", "pod", "-l", "evspot-check=true", "--ignore-not-found", "--wait=false"], { mayFail: true });
  await kubectl(["delete", "namespace", OUTSIDE, OTHER, "--ignore-not-found", "--wait=false"], { mayFail: true });
}
process.exit(report());
