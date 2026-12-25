/*
 * The user service, replaced for the integration tests by a small in-memory HTTP server that answers the two calls this
 * service makes (create an account, read one), the way the real one does (user-service/src/users/internal-users.controller.ts).
 */
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { Types } from "mongoose";
import type { AccountRecord } from "../../src/clients/user/user.client";

const read = (req: IncomingMessage) =>
  new Promise<Record<string, unknown>>((resolve) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => resolve(body ? JSON.parse(body) : {}));
  });

export async function startFakeUserService(serviceKey: string) {
  const accounts = new Map<string, AccountRecord>();
  const state = { down: false, created: [] as AccountRecord[] };

  const add = (data: { name: string; email: string; phone?: string; role: AccountRecord["role"]; ownerStatus?: AccountRecord["ownerStatus"]; blocked?: boolean; superAdmin?: boolean }) => {
    const account: AccountRecord = {
      id: new Types.ObjectId().toString(),
      name: data.name,
      email: data.email.toLowerCase(),
      ...(data.phone ? { phone: data.phone } : {}),
      role: data.role,
      ...((data.ownerStatus ?? (data.role === "owner" ? "pending" : undefined)) ? { ownerStatus: data.ownerStatus ?? "pending" } : {}),
      blocked: !!data.blocked,
      ...(data.superAdmin ? { superAdmin: true } : {}),
      emailVerified: true,
      createdAt: new Date().toISOString(),
    };
    accounts.set(account.id, account);
    return account;
  };
  const byEmail = (email: string) => [...accounts.values()].find((a) => a.email === email.toLowerCase());

  const server = createServer((req, res) => {
    void read(req).then((body) => {
      const json = (status: number, data?: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status < 400, ...(data ? { data } : {}) }));
      if (state.down) return json(503);
      if (req.headers["x-evspot-service-key"] !== serviceKey) return json(401);
      if (req.method === "POST" && req.url === "/internal/users") {
        const existing = byEmail(String(body.email));
        if (existing) return json(200, { account: existing, created: false });
        const account = add(body as Parameters<typeof add>[0]);
        state.created.push(account);
        return json(201, { account, created: true });
      }
      const id = /^\/internal\/users\/(\w+)$/.exec(req.url ?? "")?.[1];
      const found = id ? accounts.get(id) : undefined;
      return found ? json(200, { account: found }) : json(404);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    state,
    accounts,
    add,
    byEmail,
    close: () => server.close(),
  };
}
