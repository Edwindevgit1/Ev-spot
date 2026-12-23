/*
 * The two services this one calls, replaced for the integration tests by small HTTP servers that note what they are told:
 * the auth service (credentials, ending sessions) and the notification service (what people are told).
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const read = (req: IncomingMessage) =>
  new Promise<unknown>((resolve) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => resolve(body ? JSON.parse(body) : undefined));
  });

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function startFakeAuth() {
  const state = {
    /** Accounts with credentials, by id. Absent: no credentials (404). */
    credentials: new Map<string, { hasPassword: boolean; emailVerified: boolean }>(),
    revoked: [] as string[],
    keys: [] as (string | undefined)[],
    down: false,
  };
  const server = createServer((req, res) => {
    void read(req).then((body) => {
      state.keys.push(req.headers["x-evspot-service-key"] as string | undefined);
      if (state.down) return res.writeHead(503).end("{}");
      if (req.url === "/internal/sessions/revoke") {
        state.revoked.push((body as { userId: string }).userId);
        return res.writeHead(200).end("{}");
      }
      const id = /^\/internal\/credentials\/(\w+)$/.exec(req.url ?? "")?.[1];
      const found = id ? state.credentials.get(id) : undefined;
      if (!found) return res.writeHead(404).end("{}");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ success: true, data: found }));
    });
  });
  return { url: await listen(server), state, close: () => server.close() };
}

export async function startFakeNotifications() {
  const state = {
    received: [] as { key: string; userId: string; title: string; body: string; createdAt: string }[],
    keys: [] as (string | undefined)[],
    /** Answer with this status (200 takes the notice). */
    status: 200,
  };
  const server = createServer((req, res) => {
    void read(req).then((body) => {
      state.keys.push(req.headers["x-evspot-service-key"] as string | undefined);
      if (state.status === 200) state.received.push(body as (typeof state.received)[number]);
      res.writeHead(state.status).end("{}");
    });
  });
  return { url: await listen(server), state, close: () => server.close() };
}
