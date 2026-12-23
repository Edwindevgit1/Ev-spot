import http, { type IncomingMessage, type OutgoingHttpHeaders, type RequestOptions, type ServerResponse } from "node:http";
import https from "node:https";
import { tooLarge, upstreamTimeout, upstreamUnavailable } from "../errors/GatewayError.ts";
import type { Logger } from "../utils/logger.ts";
import { isLiveStream, responseHeaders } from "./headers.ts";
import type { LiveStreams } from "./liveStreams.ts";

export interface ProxyOptions {
  maxBodyBytes: number;
  /** How long an answer that has begun may pause. */
  streamIdleTimeoutMs: number;
}

export interface Target {
  /** The service's own address. */
  origin: URL;
  /** The path and query to ask it for, as the client wrote them. */
  path: string;
  headers: OutgoingHttpHeaders;
  /** How long the service may stay silent before it answers. */
  timeoutMs: number;
}

const hasBody = (req: IncomingMessage) => req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;

/**
 * Passes a request to a service and its answer back, both as streams: nothing is held in memory, so uploads, downloads and
 * live streams (Server-Sent Events) go through as they are written.
 */
export class Proxy {
  // Connections are kept and reused, so a request does not pay for a new one each time.
  readonly #agents = { "http:": new http.Agent({ keepAlive: true }), "https:": new https.Agent({ keepAlive: true }) };
  readonly #options: ProxyOptions;
  readonly #streams: LiveStreams;

  constructor(options: ProxyOptions, streams: LiveStreams) {
    this.#options = options;
    this.#streams = streams;
  }

  /**
   * Settles when the answer has been passed on, or the client has gone away. Rejects with a GatewayError when the service
   * gave no answer; once the answer has begun, a failure can only cut it short.
   */
  forward(req: IncomingMessage, res: ServerResponse, target: Target, log: Logger): Promise<void> {
    if (Number(req.headers["content-length"] ?? 0) > this.#options.maxBodyBytes) return Promise.reject(tooLarge());
    return this.#attempt(req, res, target, log, !hasBody(req) && (req.method === "GET" || req.method === "HEAD"));
  }

  close(): void {
    for (const agent of Object.values(this.#agents)) agent.destroy();
  }

  #attempt(req: IncomingMessage, res: ServerResponse, target: Target, log: Logger, mayRetry: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const secure = target.origin.protocol === "https:";
      const options: RequestOptions = {
        method: req.method,
        // Not `new URL(path, origin)`, which would rewrite the path.
        hostname: target.origin.hostname.replace(/^\[|\]$/g, ""),
        port: target.origin.port || (secure ? 443 : 80),
        path: target.path,
        headers: target.headers,
        agent: this.#agents[secure ? "https:" : "http:"],
      };
      const upstream = (secure ? https : http).request(options);
      let settled = false;
      let answered = false;

      const cleanUp = () => {
        settled = true;
        clearTimeout(watchdog);
        res.off("close", onClientGone);
        req.off("data", onBody);
        req.unpipe(upstream);
      };
      const fail = (error: Error) => {
        if (settled) return;
        cleanUp();
        upstream.destroy();
        // Too late for an error answer: cutting the connection is how the client learns that this is not all of it.
        if (res.headersSent) {
          res.destroy();
          resolve();
        } else reject(error);
      };
      const onClientGone = () => {
        if (settled) return;
        cleanUp();
        upstream.destroy();
        resolve();
      };
      // One clock for the whole exchange, started again whenever something moves: connecting, uploading, answering.
      const watchdog = setTimeout(() => {
        log.warn({ timeoutMs: res.headersSent ? this.#options.streamIdleTimeoutMs : target.timeoutMs }, "The service went silent");
        fail(upstreamTimeout());
      }, target.timeoutMs);

      let received = 0;
      const onBody = (chunk: Buffer) => {
        watchdog.refresh();
        // Counted while reading: a request can leave out its length, or lie about it.
        received += chunk.length;
        if (received > this.#options.maxBodyBytes) fail(tooLarge());
      };

      res.once("close", onClientGone);
      upstream.on("error", (error: NodeJS.ErrnoException) => {
        // Once there is an answer it reports its own failures. A service may refuse an upload without reading all of it.
        if (settled || answered) return;
        // The service closed an idle connection just as it was reused. Nothing was asked yet, and only a read is repeated.
        if (mayRetry && upstream.reusedSocket && error.code === "ECONNRESET") {
          cleanUp();
          this.#attempt(req, res, target, log, false).then(resolve, reject);
          return;
        }
        log.warn({ reason: error.code ?? error.name }, "The service could not be reached");
        fail(upstreamUnavailable());
      });
      upstream.on("response", (answer) => {
        if (settled) return void answer.resume();
        answered = true;
        clearTimeout(watchdog);
        const idle = setTimeout(() => {
          log.warn({ timeoutMs: this.#options.streamIdleTimeoutMs }, "The answer stopped part way");
          fail(upstreamTimeout());
        }, this.#options.streamIdleTimeoutMs);
        res.once("close", () => clearTimeout(idle));

        const headers = responseHeaders(answer.headers);
        // Added to what the gateway already varies on (Origin), not instead of it.
        const vary = [res.getHeader("vary"), headers["vary"]].flat().filter(Boolean).join(", ");
        if (vary) headers["vary"] = vary;
        res.writeHead(answer.statusCode ?? 502, headers);
        // The headers go now, not with the first data: a live stream may stay quiet for a while.
        res.flushHeaders();
        if (isLiveStream(answer.headers)) {
          this.#streams.add(res, () => {
            answer.unpipe(res);
            res.end();
          });
        }

        answer.on("data", () => idle.refresh());
        // "aborted" and errors: the service went away in the middle of its answer.
        answer.on("error", (error) => fail(error));
        res.once("finish", () => {
          if (settled) return;
          cleanUp();
          // A stream the gateway ended itself (it is stopping) still has a service writing to it.
          if (!answer.complete) upstream.destroy();
          resolve();
        });
        answer.pipe(res);
      });

      req.on("data", onBody);
      req.pipe(upstream);
    });
  }
}
