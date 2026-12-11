import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

export interface StubReply {
  status: number;
  body?: unknown;
  /** Sent as is instead of JSON. */
  raw?: string;
  delayMs?: number;
}

export interface StubServer {
  url: string;
  requests: StubRequest[];
  /** Replace the handler between tests. */
  handle: (fn: (req: StubRequest) => StubReply) => void;
  close: () => Promise<void>;
}

/** A real HTTP server on a free local port, standing in for the EV Spot server or Ollama. Records every request. */
export async function startStubServer(initial: (req: StubRequest) => StubReply = () => ({ status: 404, body: {} })): Promise<StubServer> {
  let handler = initial;
  const requests: StubRequest[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      const r: StubRequest = { method: req.method ?? "GET", path: req.url ?? "/", headers: req.headers, body };
      requests.push(r);
      const reply = handler(r);
      const send = () => {
        if (res.destroyed) return;
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(reply.raw ?? JSON.stringify(reply.body ?? {}));
      };
      if (reply.delayMs) setTimeout(send, reply.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    handle: (fn) => {
      handler = fn;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Values shaped like the EV Spot server's: account ids are ObjectIds, tokens are JWTs. */
export const DRIVER_ID = "64b000000000000000000001";
export const OTHER_DRIVER_ID = "64b000000000000000000002";
export const OWNER_ID = "64b0000000000000000000aa";
export const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ4In0.c2lnbmF0dXJl";
export const REFRESH = "eyJhbGciOiJIUzI1NiJ9.cmVmcmVzaA.c2ln";

export const meReply = (id: string, role: "user" | "owner" | "admin", name = "Test Driver"): StubReply => ({
  status: 200,
  body: { success: true, message: "User fetched", data: { user: { id, name, email: "secret@example.test", phone: "9999999999", role, hasPassword: true } } },
});
