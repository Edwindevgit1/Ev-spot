/* A stand-in for the user service, for the services that run beside this server's tests: it answers from this server's copy of accounts. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";

let users: Server | undefined;

/** Sets USER_SERVICE_URL. One for each test file, however many services ask for it. */
export async function startTestUsers(): Promise<void> {
  if (users) return;
  const { User } = await import("../modules/auth/models/user/user.model.js");
  users = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://users.test");
      const send = (status: number, data: object) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status === 200, data }));
      const account = (u: InstanceType<typeof User>) => ({
        id: u.id as string,
        name: u.name,
        email: u.email,
        role: u.role,
        ...(u.ownerStatus ? { ownerStatus: u.ownerStatus } : {}),
        blocked: !!u.blocked,
        createdAt: new Date().toISOString(),
      });
      const id = url.pathname.split("/")[3];
      if (id) {
        const user = mongoose.isValidObjectId(id) ? await User.findById(id) : null;
        return user ? send(200, { account: account(user) }) : send(404, {});
      }
      const ids = url.searchParams.get("ids")?.split(",");
      send(200, { accounts: (await User.find(ids ? { _id: { $in: ids } } : { role: "owner" })).map(account) });
    })().catch((e: unknown) => res.destroy(e as Error));
  });
  await new Promise<void>((done) => users!.listen(0, "127.0.0.1", done));
  process.env.USER_SERVICE_URL = `http://127.0.0.1:${(users.address() as AddressInfo).port}`;
}

export function stopTestUsers(): void {
  users?.closeAllConnections();
  users?.close();
  users = undefined;
}
