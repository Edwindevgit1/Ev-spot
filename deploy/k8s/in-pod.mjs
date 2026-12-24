// Runs inside a container, sent there by verify.mjs on standard input: makes the calls in globalThis.CALLS and prints what
// came back.
// Plain node:http, because fetch() would tidy up the addresses that are misspelled on purpose.
import http from "node:http";
import net from "node:net";

const agent = new http.Agent({ maxSockets: Infinity });

/** One HTTP call. `key` adds the services' own key, when the container has it. */
const call = ({ method = "GET", url, path, key, body, timeoutMs = 10_000 }) =>
  new Promise((resolve) => {
    const started = Date.now();
    const target = new URL(url);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const done = (result) => resolve({ ...result, ms: Date.now() - started });
    const req = http.request(
      {
        agent,
        method,
        host: target.hostname,
        port: target.port,
        path: path ?? target.pathname + target.search,
        headers: {
          host: target.host,
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
          ...(key ? { "x-evspot-service-key": process.env.INTERNAL_SERVICE_KEY } : {}),
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8").on("data", (d) => (text += d));
        res.once("end", () => done({ status: res.statusCode, body: text.slice(0, 2000) }));
        res.once("error", () => done({ status: 0, body: "cut off" }));
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error("no answer in time")));
    req.once("error", (e) => done({ status: 0, body: e.code ?? e.message }));
    req.end(payload);
  });

/** What each database answers to anyone who is let through: PostgreSQL to "may I use TLS?", MongoDB to "hello", Redis to PING, RabbitMQ
 * to the name of its protocol. */
const hello = () => {
  const doc = Buffer.concat([
    Buffer.from([0, 0, 0, 0, 0x10]),
    Buffer.from("hello\0"),
    Buffer.from([1, 0, 0, 0, 0x02]),
    Buffer.from("$db\0"),
    Buffer.from([6, 0, 0, 0]),
    Buffer.from("admin\0"),
    Buffer.from([0]),
  ]);
  doc.writeInt32LE(doc.length, 0);
  const head = Buffer.alloc(21);
  [21 + doc.length, 1, 0, 2013, 0].forEach((n, i) => head.writeInt32LE(n, i * 4));
  return Buffer.concat([head, doc]);
};
const GREETING = { postgres: () => Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]), mongo: hello, redis: () => "PING\r\n", rabbitmq: () => "AMQP\0\0\x09\x01" };
const database = ({ database: kind, host, port }) =>
  new Promise((resolve) => {
    const socket = net.connect(port, host, () => socket.write(GREETING[kind]()));
    const done = (status) => {
      socket.destroy();
      resolve({ status });
    };
    socket.setTimeout(5_000, () => done("silent"));
    socket.once("data", () => done("answered"));
    socket.once("error", () => done("refused"));
    socket.once("close", () => done("refused"));
  });

const { CALLS: calls } = globalThis;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
// A few at a time, unless all at once, or each at its own moment (`after`, in ms), is the point.
const width = calls.some((c) => c.together || c.after) ? calls.length : 8;
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(width, calls.length) }, async () => {
    while (next < calls.length) {
      const i = next++;
      if (calls[i].after) await wait(calls[i].after);
      results[i] = await (calls[i].database ? database(calls[i]) : call(calls[i]));
    }
  }),
);
process.stdout.write(JSON.stringify(results), () => process.exit(0));
