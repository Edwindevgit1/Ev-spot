import { createServer, type IncomingHttpHeaders, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import jwt, { type SignOptions } from "jsonwebtoken";
import type { AppDependencies } from "../app.ts";
import { type Env, parseEnv } from "../config/env.ts";
import { SERVICE_NAMES, serviceUrlVariable } from "../constants/services.ts";
import { startGateway } from "../gateway.ts";
import { createLogger } from "../utils/logger.ts";

export const SECRET = "gateway-test-secret-gateway-test-secret";
export const DRIVER = "a".repeat(24);
export const OWNER = "b".repeat(24);
export const ADMIN = "c".repeat(24);

/** A token as the auth service makes one (auth-service/src/services/auth/token.service.ts). */
export const token = (userId: string, role: string, options: SignOptions = {}, secret = SECRET) => jwt.sign({ role }, secret, { subject: userId, expiresIn: "15m", ...options });

/** The headers of a tab that is signed in as this account. */
export const session = (key: string, accessToken: string) => ({ cookie: `ev_${key}_access=${accessToken}`, "x-session-role": key });
export const asDriver = () => session(DRIVER, token(DRIVER, "user"));
export const asOwner = () => session(OWNER, token(OWNER, "owner"));
export const asAdmin = () => session("admin", token(ADMIN, "admin"));

export const listen = async (handler: RequestListener): Promise<{ server: Server; origin: string }> => {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

/** What a stand-in service was asked, sent back as its answer. */
export interface Echo {
  service: string;
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const closers: Array<() => Promise<unknown> | unknown> = [];
export const cleanUp = async () => {
  for (const close of closers.splice(0).reverse()) await close();
};

export async function stub(handler: RequestListener): Promise<string> {
  const { server, origin } = await listen(handler);
  closers.push(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return origin;
}

const echo =
  (service: string): RequestListener =>
  async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const seen: Echo = { service, method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks).toString("latin1") };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(seen));
  };

export const testEnv = (overrides: Record<string, string> = {}): Env => parseEnv({ APP_ENV: "test", PORT: "0", JWT_ACCESS_SECRET: SECRET, LOG_LEVEL: "info", TRUST_PROXY_HOPS: "0", ...overrides });

export interface RunningGateway {
  url: string;
  /** Every line it logged, parsed. */
  logs: Array<Record<string, unknown>>;
  stop(): Promise<boolean>;
}

/** A gateway in front of eleven stand-in services that repeat what they were asked, or in front of those given in `env`. */
export async function gateway(env: Record<string, string> = {}, overrides: Partial<Pick<AppDependencies, "limiter">> = {}): Promise<RunningGateway> {
  const urls: Record<string, string> = {};
  for (const name of SERVICE_NAMES) urls[serviceUrlVariable(name)] = env[serviceUrlVariable(name)] ?? (await stub(echo(name)));
  const logs: RunningGateway["logs"] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      logs.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      done();
    },
  });
  const settings = testEnv({ ...env, ...urls });
  const running = await startGateway(settings, createLogger(settings, sink), overrides);
  closers.push(() => running.stop());
  return { url: `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`, logs, stop: running.stop };
}

export const seen = async (res: Response): Promise<Echo> => (await res.json()) as Echo;
