/* A stand-in for the user service: who an account is, several at once, every owner, and the figures of them all. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { IAccount } from "../interfaces/service/clients/IUserServiceClient";

export const listen = (server: Server) => new Promise<string>((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

export function fakeUsers(accounts: Map<string, IAccount>): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://users.test");
    const id = url.pathname.split("/")[3];
    const send = (status: number, data: object) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status === 200, data }));
    if (id === "overview") {
      // Newest first, admins left out.
      const people = [...accounts.values()].filter((a) => a.role === "user" || a.role === "owner").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const since = url.searchParams.get("since") ?? "";
      const of = (role: string) => people.filter((a) => a.role === role);
      return void send(200, { drivers: of("user").length, owners: of("owner").length, newDrivers: of("user").filter((a) => a.createdAt >= since).length, recent: people.slice(0, 5) });
    }
    if (id) return void (accounts.has(id) ? send(200, { account: accounts.get(id) }) : send(404, {}));
    const ids = url.searchParams.get("ids")?.split(",");
    send(200, { accounts: [...accounts.values()].filter((a) => (ids ? ids.includes(a.id) : a.role === url.searchParams.get("role"))) });
  });
}
