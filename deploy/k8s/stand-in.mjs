// A service that fails on request and counts what reaches it. verify.mjs puts it in a real service's place, behind the same
// name, identity and rules, to see what the mesh does with a call that goes wrong half way.
//   PORT           what the callers use
//   127.0.0.1:9999 GET /<mode> sets how it behaves; GET / says what arrived, by "METHOD /path", since the last change
import http from "node:http";

let mode = "ok";
let arrived = {};
const failOnce = new Set();

const answers = {
  ok: (_req, res) => json(res, 200),
  /** The service says no, after it may have done the work. */
  "answer-503": (_req, res) => json(res, 503),
  /** The service dies with the request in its hands. */
  "break-off": (req) => req.socket.resetAndDestroy(),
  /** The service never answers. */
  silent: () => {},
  "break-off-once": (req, res) => {
    if (failOnce.has(req.url)) return json(res, 200);
    failOnce.add(req.url);
    req.socket.resetAndDestroy();
  },
};
const json = (res, status) => res.writeHead(status, { "content-type": "application/json", "x-stand-in": "1" }).end(JSON.stringify({ success: status === 200, code: "STAND_IN" }));

const service = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/ready") return json(res, 200);
  req.resume().once("end", () => {
    // Only now has the whole request arrived.
    const call = `${req.method} ${req.url.split("?")[0]}`;
    arrived[call] = (arrived[call] ?? 0) + 1;
    answers[mode](req, res);
  });
});
service.keepAliveTimeout = 65_000;
service.listen(Number(process.env.PORT), "0.0.0.0");

http
  .createServer((req, res) => {
    const wanted = req.url.slice(1);
    if (wanted && !answers[wanted]) return res.writeHead(400).end();
    if (wanted) {
      mode = wanted;
      arrived = {};
      failOnce.clear();
    }
    res.end(JSON.stringify({ mode, arrived }));
  })
  .listen(9999, "127.0.0.1");
process.on("SIGTERM", () => process.exit(0));
