/*
 * Shared setup for the integration tests: the real routes, a throwaway MongoDB, and stand-ins for the user service (who
 * an account is) and the EV Spot server (which takes a copy of every station).
 *
 *   const { app, signedIn, copy } = await setupIntegration("evspot_station_test");
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import type { IStationSyncRequestDTO } from "@/dtos/station.dto";
import type { IAccount } from "@/interfaces/service/clients/IUserServiceClient";

const listen = (server: Server) => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

export async function setupIntegration(dbName: string) {
  /** Accounts the stand-in user service knows, by id. */
  const accounts = new Map<string, IAccount>();
  const users = { accounts, down: false };
  const fakeUsers = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://users.test");
    const answer = (status: number, data: object = {}) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status < 300, data }));
    if (users.down) return answer(503);
    if (url.pathname === "/internal/users") {
      const found = (url.searchParams.get("ids") ?? "").split(",").flatMap((id) => accounts.get(id) ?? []);
      return answer(200, { accounts: found });
    }
    const account = accounts.get(url.pathname.replace("/internal/users/", ""));
    return account ? answer(200, { account }) : answer(404);
  });

  /** What the stand-in server has taken, oldest first. `status` makes it refuse. */
  const copy = { received: [] as IStationSyncRequestDTO[], keys: [] as (string | undefined)[], status: 200 };
  const fakeServer = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      copy.keys.push(req.headers["x-evspot-service-key"] as string | undefined);
      if (copy.status < 300) copy.received.push(JSON.parse(body) as IStationSyncRequestDTO);
      res.writeHead(copy.status).end("{}");
    });
  });

  // Must be set before the configuration is read.
  process.env.MONGODB_URI ??= `mongodb://127.0.0.1:27018/${dbName}`;
  process.env.USER_SERVICE_URL = await listen(fakeUsers);
  process.env.SERVER_URL = await listen(fakeServer);

  const { createApp } = await import("./app");
  const { getEnv } = await import("@/config/env");
  const env = getEnv();
  const app = createApp();

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI);
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    app.close();
    fakeUsers.close();
    fakeServer.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  let counter = 0;
  function createAccount(input: Partial<IAccount> = {}): IAccount {
    counter += 1;
    const role = input.role ?? "user";
    const account: IAccount = {
      id: new mongoose.Types.ObjectId().toString(),
      name: `Test ${role} ${counter}`,
      email: `${role}${counter}@example.test`,
      role,
      blocked: false,
      createdAt: new Date().toISOString(),
      ...(role === "owner" ? { ownerStatus: "approved" as const, phone: "9876543210" } : {}),
      ...input,
    };
    accounts.set(account.id, account);
    return account;
  }

  /** A Supertest agent signed in to this account, like a browser after the auth service set its cookie. */
  function signIn(account: IAccount) {
    const key = account.role === "admin" ? "admin" : account.id;
    const token = jwt.sign({ role: account.role }, env.JWT_ACCESS_SECRET, { algorithm: "HS256", subject: account.id, expiresIn: "15m" });
    return request.agent(app).set("cookie", `ev_${key}_access=${token}`).set("x-session-role", key);
  }

  function signedIn(input: Partial<IAccount> = {}) {
    const account = createAccount(input);
    return { account, agent: signIn(account) };
  }

  /** The changes of one station the stand-in server has taken, oldest first. */
  const sent = (id: string) => copy.received.filter((r) => ("station" in r ? r.station.id : r.deletedId) === id);

  return { app, env, users, copy, sent, createAccount, signIn, signedIn };
}
