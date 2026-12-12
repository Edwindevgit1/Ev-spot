/*
 * The two outside systems of the agent service, replaced for the Playwright end-to-end tests (../e2e). Started by Playwright;
 * not part of the service or its build. The agent service itself runs unchanged (src/server.ts) and is pointed at these:
 *
 *   Model    http://localhost:4104  speaks the Ollama HTTP API (/api/tags, /api/chat). It answers from a script that each test
 *                                   sets (a tool call, or one sentence); with no script it says one fixed greeting. No real model
 *                                   is involved, so the tests are repeatable.
 *   EV Spot  http://localhost:4103  a transparent proxy to the real E2E API server (http://localhost:4101). Every request
 *                                   reaches the real server unchanged. A test can ask it to answer the next POST /bookings
 *                                   late (hold) or not at all (lose: the server makes the booking, then the connection is cut
 *                                   before the answer reaches the agent: a lost response after commit).
 *
 * Test-only control routes, on the proxy port, under /__doubles (never a path of the EV Spot API):
 *   GET  /__doubles/health
 *   POST /__doubles/llm             { steps: Step[] }       append to the model's script
 *   POST /__doubles/booking-fault   { mode: "lose" | "hold", ms? }   applies to the next POST /bookings only
 *   GET  /__doubles/bookings-posted                         how many POST /bookings reached the real server
 *   POST /__doubles/walk-in-fault   { mode: "lose" | "hold", ms? }   the same, for the next POST /walk-ins only
 *   GET  /__doubles/walk-ins-posted                         how many POST /walk-ins reached the real server
 *   GET  /__doubles/slots-asked                             the query of every GET /bookings/slots sent to the real server
 *   POST /__doubles/walk-ins-offline { offline }           while true, POST /walk-ins is cut before it reaches the real server
 *                                                           (the request is lost on its way there, and is not counted as posted)
 *   POST /__doubles/age-actions     { minutes }             move every open request's approval deadline `minutes` into the past
 *                                                           (the agent's throwaway database only): time passing, for the expiry tests
 *   POST /__doubles/reset                                   clear the script, faults, counts, and the agent's test database
 */
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";

const API = new URL(process.env.E2E_API_URL ?? "http://localhost:4101");
const PROXY_PORT = Number(process.env.E2E_EVSPOT_PROXY_PORT ?? 4103);
const LLM_PORT = Number(process.env.E2E_LLM_PORT ?? 4104);
const AGENT_DB = process.env.E2E_AGENT_MONGODB_URI ?? "mongodb://127.0.0.1:27018/evspot_agent_e2e_test";
const MODEL = "llama3.2:latest";
/** E2E_DOUBLES_LOG=1: one line per proxied request (method, path, status, time), for finding a stalled request. */
const LOG = process.env.E2E_DOUBLES_LOG === "1";

// Only ever the throwaway agent test database: local, evspot_agent_*_test.
const { assertTestDatabase } = await import("./testDatabase.js");
assertTestDatabase(AGENT_DB);
const { default: mongoose } = await import("mongoose");

/** One model answer: a tool call (name and arguments), or a sentence. */
type Step = { tool: string; args?: Record<string, unknown> } | { say: string };
let script: Step[] = [];
let fault: { mode: "lose" | "hold"; ms: number } | null = null;
let walkInFault: { mode: "lose" | "hold"; ms: number } | null = null;
let bookingsPosted = 0;
let walkInsPosted = 0;
let walkInsOffline = false;
let slotsAsked: Record<string, string>[] = [];

const readBody = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

/* ---------------- the model ---------------- */

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/tags") return json(res, 200, { models: [{ name: MODEL, model: MODEL }] });
  if (req.method === "POST" && req.url === "/api/chat") {
    await readBody(req);
    const step = script.shift() ?? { say: "Hello! How can I help?" };
    const message = "tool" in step ? { role: "assistant", content: "", tool_calls: [{ function: { name: step.tool, arguments: step.args ?? {} } }] } : { role: "assistant", content: step.say };
    return json(res, 200, { model: MODEL, message, done: true, done_reason: "stop", prompt_eval_count: 100, eval_count: 10 });
  }
  json(res, 404, { error: "not found" });
}).listen(LLM_PORT, () => console.log(`[e2e doubles] model on http://localhost:${LLM_PORT}`));

/* ---------------- EV Spot proxy and control ---------------- */

async function clearAgentDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(AGENT_DB);
  // Documents only: the agent service made its indexes when it started, and they must stay.
  for (const c of await mongoose.connection.db!.collections()) await c.deleteMany({});
}

async function control(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const body = req.method === "POST" ? JSON.parse((await readBody(req)).toString() || "{}") : {};
  if (path === "/__doubles/health") return json(res, 200, { ok: true });
  if (path === "/__doubles/llm") {
    script.push(...(body.steps as Step[]));
    return json(res, 200, { queued: script.length });
  }
  if (path === "/__doubles/booking-fault") {
    fault = body.mode ? { mode: body.mode, ms: Number(body.ms ?? 0) } : null;
    return json(res, 200, { fault });
  }
  if (path === "/__doubles/bookings-posted") return json(res, 200, { count: bookingsPosted });
  if (path === "/__doubles/walk-in-fault") {
    walkInFault = body.mode ? { mode: body.mode, ms: Number(body.ms ?? 0) } : null;
    return json(res, 200, { fault: walkInFault });
  }
  if (path === "/__doubles/walk-ins-posted") return json(res, 200, { count: walkInsPosted });
  if (path === "/__doubles/slots-asked") return json(res, 200, { asked: slotsAsked });
  if (path === "/__doubles/walk-ins-offline") {
    walkInsOffline = body.offline === true;
    return json(res, 200, { walkInsOffline });
  }
  if (path === "/__doubles/age-actions") {
    if (mongoose.connection.readyState !== 1) await mongoose.connect(AGENT_DB);
    const ms = Number(body.minutes ?? 0) * 60_000;
    const actions = mongoose.connection.db!.collection("agent_pending_actions");
    // Requests still waiting for the driver, or with an unknown outcome: their deadline moves into the past. Nothing else about them changes.
    const waiting = await actions.find({ status: { $in: ["proposed", "outcome_unknown"] } }).toArray();
    for (const p of waiting) await actions.updateOne({ _id: p._id }, { $set: { expiresAt: new Date(new Date(p.expiresAt as Date).getTime() - ms) } });
    return json(res, 200, { aged: waiting.length });
  }
  if (path === "/__doubles/reset") {
    script = [];
    fault = null;
    walkInFault = null;
    bookingsPosted = 0;
    walkInsPosted = 0;
    walkInsOffline = false;
    slotsAsked = [];
    await clearAgentDatabase();
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: "unknown control route" });
}

createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0]!;
  if (path.startsWith("/__doubles/")) return control(req, res, path).catch((e: Error) => json(res, 500, { error: e.message }));

  if (req.method === "GET" && path === "/bookings/slots") slotsAsked.push(Object.fromEntries(new URL(req.url ?? "/", "http://local").searchParams));
  const started = Date.now();
  if (LOG) res.on("close", () => console.log(`[e2e doubles] ${req.method} ${path} ${res.statusCode} ${Date.now() - started}ms`));
  const body = await readBody(req);
  const isBookingPost = req.method === "POST" && path === "/bookings";
  const isWalkInPost = req.method === "POST" && path === "/walk-ins";
  if (isWalkInPost && walkInsOffline) return void req.socket.destroy();
  const thisFault = isBookingPost ? fault : isWalkInPost ? walkInFault : null;
  if (isBookingPost) {
    bookingsPosted++;
    fault = null; // a fault applies to one request only
  }
  if (isWalkInPost) {
    walkInsPosted++;
    walkInFault = null; // likewise
  }
  const upstream = httpRequest({ hostname: API.hostname, port: API.port, path: req.url, method: req.method, headers: { ...req.headers, host: API.host } }, (up) => {
    void readBody(up).then(async (data) => {
      if (thisFault?.mode === "lose") {
        // The real server has made the booking; its answer never reaches the agent.
        req.socket.destroy();
        return;
      }
      if (thisFault?.mode === "hold") await new Promise((r) => setTimeout(r, thisFault.ms));
      res.writeHead(up.statusCode ?? 502, up.headers);
      res.end(data);
    });
  });
  upstream.on("error", () => json(res, 502, { success: false, message: "E2E proxy could not reach the API" }));
  upstream.end(body);
}).listen(PROXY_PORT, () => console.log(`[e2e doubles] EV Spot proxy on http://localhost:${PROXY_PORT} -> ${API.origin}`));

const shutdown = async () => {
  await mongoose.disconnect().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
