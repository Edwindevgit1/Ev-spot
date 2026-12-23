import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { type AppDependencies, createApp } from "./app.ts";
import type { Env } from "./config/env.ts";
import { redisCounts } from "./config/redis.ts";
import { type Limiter, RateLimiter, SharedRateLimiter } from "./middlewares/rateLimit.ts";
import { LiveStreams } from "./proxy/liveStreams.ts";
import { Proxy } from "./proxy/proxy.ts";
import type { Logger } from "./utils/logger.ts";

export interface Gateway {
  server: Server;
  /** Stops taking requests, lets the ones under way finish (up to SHUTDOWN_TIMEOUT_MS), then closes. True if all did. */
  stop(): Promise<boolean>;
}

/**
 * Ends each connection as soon as it has no request under way. Node's own closeIdleConnections() misses one that never had
 * a request, and clients and proxies open such spare ones: each would hold a stopping gateway up until the time limit.
 */
function trackConnections(server: Server) {
  const requests = new Map<Socket, number>();
  let ending = false;
  server.on("connection", (socket) => {
    requests.set(socket, 0);
    socket.once("close", () => requests.delete(socket));
  });
  server.on("request", ({ socket }, res) => {
    requests.set(socket, (requests.get(socket) ?? 0) + 1);
    res.once("close", () => {
      const left = (requests.get(socket) ?? 1) - 1;
      if (requests.has(socket)) requests.set(socket, left);
      if (ending && left === 0) socket.end();
    });
  });
  return {
    endIdle: () => {
      ending = true;
      for (const [socket, count] of requests) if (count === 0) socket.destroy();
    },
  };
}

/** Shared by all gateways when there is a Redis (REDIS_URL), otherwise this one's own. */
export function createLimiter(env: Env, logger: Logger): Limiter {
  const limits = { general: env.RATE_LIMIT_PER_MINUTE, signIn: env.RATE_LIMIT_SIGN_IN_PER_MINUTE, charger: env.RATE_LIMIT_CHARGER_PER_MINUTE };
  return env.REDIS_URL ? new SharedRateLimiter(limits, redisCounts(env.REDIS_URL, logger)) : new RateLimiter(limits);
}

/** Starts the gateway and resolves once it listens. Without limits in ordinary tests, so they can repeat requests freely. */
export async function startGateway(env: Env, logger: Logger, { limiter = env.isTest ? null : createLimiter(env, logger) }: Partial<Pick<AppDependencies, "limiter">> = {}): Promise<Gateway> {
  const streams = new LiveStreams();
  const proxy = new Proxy({ maxBodyBytes: env.MAX_BODY_BYTES, streamIdleTimeoutMs: env.STREAM_IDLE_TIMEOUT_MS }, streams);
  const lifecycle = { stopping: false };
  const server = createServer(createApp({ env, logger, proxy, lifecycle, limiter }));
  const connections = trackConnections(server);
  // Longer than a proxy in front keeps its idle connections, so it never sends a request into one that is being closed.
  server.keepAliveTimeout = 65_000;
  // A large upload may take a while. The proxy's own clock ends one that has stopped moving.
  server.requestTimeout = 0;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(env.PORT, () => {
      server.off("error", reject);
      resolve();
    });
  });

  let stopped: Promise<boolean> | undefined;
  const close = () => {
    proxy.close();
    limiter?.close?.();
  };
  const stop = () =>
    (stopped ??= new Promise<boolean>((resolve) => {
      lifecycle.stopping = true;
      const force = setTimeout(() => {
        server.closeAllConnections();
        close();
        resolve(false);
      }, env.SHUTDOWN_TIMEOUT_MS);
      server.close(() => {
        clearTimeout(force);
        close();
        resolve(true);
      });
      connections.endIdle();
      streams.endAll();
    }));
  return { server, stop };
}
