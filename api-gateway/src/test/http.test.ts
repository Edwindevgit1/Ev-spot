import { randomBytes } from "node:crypto";
import http from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RateLimiter } from "../middlewares/rateLimit.ts";
import { asDriver, cleanUp, DRIVER, gateway, seen, stub } from "./harness.ts";

afterEach(cleanUp);

const WEB = "https://app.example.test";
const code = async (res: Response) => ((await res.json()) as { code: string }).code;

describe("CORS", () => {
  it("lets a named origin call with cookies, and answers its preflight without a session", async () => {
    const { url } = await gateway({ CORS_ORIGINS: WEB });
    const preflight = await fetch(`${url}/api/bookings`, { method: "OPTIONS", headers: { origin: WEB, "access-control-request-method": "POST", "access-control-request-headers": "x-session-role" } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("PATCH");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("x-session-role");

    const answer = await fetch(`${url}/api/bookings`, { headers: { origin: WEB, ...asDriver() } });
    expect(answer.headers.get("access-control-allow-origin")).toBe(WEB);
    expect(answer.headers.get("vary")).toContain("Origin");
    // The web app has to be able to read a refusal too, to refresh the session.
    const refusal = await fetch(`${url}/api/bookings`, { headers: { origin: WEB } });
    expect([refusal.status, refusal.headers.get("access-control-allow-origin")]).toEqual([401, WEB]);
  });

  it("gives any other origin nothing, even when a service would", async () => {
    const booking = await stub((_req, res) => res.writeHead(200, { "access-control-allow-origin": "*" }).end());
    const { url } = await gateway({ CORS_ORIGINS: WEB, BOOKING_SERVICE_URL: booking });
    const preflight = await fetch(`${url}/api/bookings`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
    const answer = await fetch(`${url}/api/bookings`, { headers: { origin: "https://evil.example", ...asDriver() } });
    expect(answer.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("rate limits", () => {
  it("refuses what is over the limit, says for how long, and counts signing in apart", async () => {
    const { url } = await gateway({}, { limiter: new RateLimiter({ general: 3, signIn: 1, charger: 2 }) });
    const signIn = () => fetch(`${url}/api/auth/login`, { method: "POST" });
    expect((await signIn()).status).toBe(200);
    const over = await signIn();
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(over.headers.get("ratelimit-policy")).toBe("1;w=60");
    expect(await code(over)).toBe("RATE_LIMITED");
    // Refreshing a session is not signing in, and a refused token counts as well.
    const statuses = [];
    for (const path of ["/auth/refresh", "/bookings", "/bookings", "/bookings"]) statuses.push((await fetch(`${url}/api${path}`, { method: path.includes("auth") ? "POST" : "GET" })).status);
    expect(statuses).toEqual([200, 401, 401, 429]);
  });

  it("counts by the address the trusted proxy saw, not by one the client wrote", async () => {
    const { url } = await gateway({ TRUST_PROXY_HOPS: "1" }, { limiter: new RateLimiter({ general: 1, signIn: 1, charger: 1 }) });
    const from = async (chain: string) => (await fetch(`${url}/api/auth/refresh`, { method: "POST", headers: { "x-forwarded-for": chain } })).status;
    expect([await from("9.9.9.1, 1.1.1.1"), await from("9.9.9.2, 1.1.1.1"), await from("9.9.9.1, 2.2.2.2")]).toEqual([200, 429, 200]);
  });
});

describe("request ids, headers and the log", () => {
  it("uses the caller's id when it is usable, makes one when not, and sends it on and back", async () => {
    const { url, logs } = await gateway();
    const call = async (id?: string) => {
      const res = await fetch(`${url}/api/wallet?secret=1`, { headers: { ...asDriver(), ...(id ? { "x-request-id": id } : {}) } });
      return { back: res.headers.get("x-request-id"), passedOn: (await seen(res)).headers["x-request-id"] };
    };
    expect(await call("web-12345678")).toEqual({ back: "web-12345678", passedOn: "web-12345678" });
    const made = await call();
    expect(made.back).toMatch(/^[0-9a-f-]{36}$/);
    expect(made.passedOn).toBe(made.back);
    expect((await call('x" injected')).back).toMatch(/^[0-9a-f-]{36}$/);

    await vi.waitFor(() => expect(logs.filter((l) => l.msg === "Request")).toHaveLength(3));
    expect(logs.find((l) => l.requestId === "web-12345678")).toMatchObject({ method: "GET", path: "/api/wallet", status: 200, upstream: "wallet" });
    expect(JSON.stringify(logs)).not.toMatch(/secret|_access|eyJ/);
  });

  it("logs the id of the trace the request is recorded under, when there is one", async () => {
    const { url, logs } = await gateway();
    await fetch(`${url}/api/wallet`, { headers: { ...asDriver(), "x-request-id": "web-traced-1", traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01" } });
    await fetch(`${url}/api/wallet`, { headers: { ...asDriver(), "x-request-id": "web-traced-2", traceparent: "not one" } });
    await vi.waitFor(() => expect(logs.filter((l) => l.msg === "Request")).toHaveLength(2));
    expect(logs.find((l) => l.requestId === "web-traced-1")).toMatchObject({ traceId: "0af7651916cd43dd8448eb211c80319c" });
    expect(logs.find((l) => l.requestId === "web-traced-2")).not.toHaveProperty("traceId");
  });

  it("tells the service one client address, whatever stands in front", async () => {
    const { url } = await gateway({ TRUST_PROXY_HOPS: "1" });
    const echo = await seen(await fetch(`${url}/api/wallet`, { headers: { ...asDriver(), "x-forwarded-for": "6.6.6.6, 1.2.3.4", "x-forwarded-proto": "https" } }));
    expect(echo.headers).toMatchObject({ "x-forwarded-for": "1.2.3.4", "x-forwarded-proto": "https", "x-forwarded-host": new URL(url).host });
    expect(echo.headers.host).not.toBe(new URL(url).host);
  });

  it("passes on every cookie a service sets, its status and headers, but not what describes its software", async () => {
    const auth = await stub((_req, res) => {
      res.setHeader("set-cookie", ["ev_a_access=1; HttpOnly; SameSite=Lax; Path=/", "ev_a_refresh=2; HttpOnly; SameSite=Lax; Path=/"]);
      res.writeHead(201, { "x-powered-by": "Next.js", server: "x", "retry-after": "7", "content-type": "application/json", "content-security-policy": "default-src 'none'" }).end("{}");
    });
    const { url } = await gateway({ AUTH_SERVICE_URL: auth });
    const res = await fetch(`${url}/api/auth/login`, { method: "POST" });
    expect(res.status).toBe(201);
    expect(res.headers.getSetCookie()).toEqual(["ev_a_access=1; HttpOnly; SameSite=Lax; Path=/", "ev_a_refresh=2; HttpOnly; SameSite=Lax; Path=/"]);
    expect(res.headers.get("retry-after")).toBe("7");
    expect([res.headers.get("x-powered-by"), res.headers.get("server")]).toEqual([null, null]);
  });

  it("sets security headers on its own answers", async () => {
    const { url } = await gateway();
    const res = await fetch(`${url}/api/nothing`);
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });
});

describe("uploads, downloads and live streams", () => {
  it("passes a multipart upload and a binary download through unchanged", async () => {
    const file = randomBytes(3 * 1024 * 1024);
    const received: Buffer[] = [];
    let type = "";
    const station = await stub(async (req, res) => {
      type = req.headers["content-type"]!;
      for await (const chunk of req) received.push(chunk as Buffer);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="photo.bin"', "content-length": file.length }).end(file);
    });
    const { url } = await gateway({ STATION_SERVICE_URL: station });
    const form = new FormData();
    form.set("photo", new Blob([file]), "photo.bin");
    const res = await fetch(`${url}/api/stations`, { method: "POST", body: form, headers: asDriver() });
    expect(type).toMatch(/^multipart\/form-data; boundary=/);
    expect(Buffer.concat(received).includes(file)).toBe(true);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="photo.bin"');
    expect(Buffer.from(await res.arrayBuffer()).equals(file)).toBe(true);
  });

  it("refuses a body over the limit, whether or not it says how long it is", async () => {
    const { url } = await gateway({ MAX_BODY_BYTES: "1000" });
    const stated = await fetch(`${url}/api/bookings`, { method: "POST", headers: asDriver(), body: "x".repeat(1001) });
    expect([stated.status, await code(stated)]).toEqual([413, "TOO_LARGE"]);
    const chunked = await fetch(`${url}/api/bookings`, { method: "POST", headers: asDriver(), body: new Blob(["x".repeat(5000)]).stream(), duplex: "half" } as RequestInit);
    expect(chunked.status).toBe(413);
    expect((await fetch(`${url}/api/bookings`, { method: "POST", headers: asDriver(), body: "x".repeat(1000) })).status).toBe(200);
  });

  it("delivers each event of a live stream when it is written, and tells the service when the browser leaves", async () => {
    let write: (text: string) => void = () => {};
    const left = vi.fn();
    const chat = await stub((req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
      res.flushHeaders();
      write = (text) => res.write(text);
      req.once("close", left);
    });
    const { url } = await gateway({ CHAT_SERVICE_URL: chat });
    const leave = new AbortController();
    const res = await fetch(`${url}/api/chat/stream?session=${DRIVER}`, { headers: { cookie: asDriver().cookie }, signal: leave.signal });
    // The headers arrived before any event did.
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("content-encoding")).toBeNull();
    // The web server in front would otherwise compress it, and hold the events back.
    expect(res.headers.get("cache-control")).toBe("no-store, no-transform");
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (const event of ["event: ready\ndata: {}\n\n", 'event: message\ndata: {"id":1}\n\n']) {
      write(event);
      expect((await reader.read()).value).toBe(event);
    }
    leave.abort();
    await vi.waitFor(() => expect(left).toHaveBeenCalled());
  });
});

describe("when a service fails", () => {
  it("answers 502 in the usual shape, without naming the address", async () => {
    const { url } = await gateway({ BOOKING_SERVICE_URL: "http://127.0.0.1:1" });
    const res = await fetch(`${url}/api/bookings`, { headers: asDriver() });
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(JSON.parse(text)).toEqual({ success: false, message: "This is not available right now. Try again in a moment.", code: "UPSTREAM_UNAVAILABLE" });
    expect(text).not.toContain("127.0.0.1");
    // The others are not affected.
    expect((await fetch(`${url}/api/wallet`, { headers: asDriver() })).status).toBe(200);
  });

  it("answers 504 when it stays silent, and lets go of the request", async () => {
    const left = vi.fn();
    const booking = await stub((req) => void req.once("close", left));
    const { url } = await gateway({ BOOKING_SERVICE_URL: booking, UPSTREAM_TIMEOUT_MS: "150" });
    const res = await fetch(`${url}/api/bookings`, { method: "POST", headers: asDriver(), body: "{}" });
    expect([res.status, await code(res)]).toEqual([504, "UPSTREAM_TIMEOUT"]);
    await vi.waitFor(() => expect(left).toHaveBeenCalled());
  });

  it("gives the assistant its own, longer time", async () => {
    const slow = await stub(async (_req, res) => {
      await wait(400);
      res.end("{}");
    });
    const { url } = await gateway({ AGENT_SERVICE_URL: slow, BOOKING_SERVICE_URL: slow, UPSTREAM_TIMEOUT_MS: "150", AGENT_TIMEOUT_MS: "5000" });
    const [agent, booking] = await Promise.all(["/agent/session", "/bookings"].map((p) => fetch(`${url}/api${p}`, { headers: asDriver() })));
    expect([agent!.status, booking!.status]).toEqual([200, 504]);
  });

  it("cuts off an answer that stops part way, so it is not taken for a whole one", async () => {
    const booking = await stub((_req, res) => {
      res.writeHead(200, { "content-length": "100" });
      res.write("half");
      setTimeout(() => res.destroy(), 50);
    });
    const { url } = await gateway({ BOOKING_SERVICE_URL: booking });
    const res = await fetch(`${url}/api/bookings`, { headers: asDriver() });
    await expect(res.text()).rejects.toThrow();
  });

  it("passes a service's own errors on as they are", async () => {
    const wallet = await stub((_req, res) =>
      res.writeHead(503, { "content-type": "application/json" }).end('{"success":false,"message":"Wallets are being moved. Try again shortly.","code":"NOT_IMPORTED"}'),
    );
    const { url } = await gateway({ WALLET_SERVICE_URL: wallet });
    const res = await fetch(`${url}/api/wallet`, { headers: asDriver() });
    expect([res.status, await code(res)]).toEqual([503, "NOT_IMPORTED"]);
  });

  it("asks once more when a kept connection was closed under a read, and never repeats a write", async () => {
    let calls = 0;
    // Answers the first request on a connection and hangs up on the second.
    const booking = await stub((req, res) => {
      calls += 1;
      const socket = req.socket as typeof req.socket & { used?: boolean };
      if (socket.used) return void socket.resetAndDestroy();
      socket.used = true;
      req.resume();
      res.end("{}");
    });
    const { url } = await gateway({ BOOKING_SERVICE_URL: booking });
    const call = async (method: string) => (await fetch(`${url}/api/bookings`, { method, headers: asDriver() })).status;
    expect([await call("GET"), await call("GET")]).toEqual([200, 200]);
    expect(calls).toBe(3);
    expect(await call("POST")).toBe(502);
    expect(calls).toBe(4);
  });
});

describe("health and stopping", () => {
  it("is live and ready while a service is down, and says which one", async () => {
    const { url } = await gateway({ CHAT_SERVICE_URL: "http://127.0.0.1:1" });
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect((await fetch(`${url}/ready`)).status).toBe(200);
    const res = await fetch(`${url}/services`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { data: { checks: object } }).data.checks).toMatchObject({ chat: { status: "down" }, wallet: { status: "up" } });
  });

  it("finishes what is under way, ends live streams and refuses new connections", async () => {
    const slow = await stub(async (_req, res) => {
      await wait(300);
      res.end("done");
    });
    const chat = await stub((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: ready\ndata: {}\n\n");
    });
    const { url, stop } = await gateway({ BOOKING_SERVICE_URL: slow, CHAT_SERVICE_URL: chat });
    const stream = await fetch(`${url}/api/chat/stream`, { headers: asDriver() });
    const underWay = fetch(`${url}/api/bookings`, { headers: asDriver() });
    await wait(100);
    const stopping = stop();
    expect(await stream.text()).toBe("event: ready\ndata: {}\n\n");
    expect(await (await underWay).text()).toBe("done");
    expect(await stopping).toBe(true);
    await expect(fetch(`${url}/health`)).rejects.toThrow();
  });

  it("does not wait for ever", async () => {
    const never = await stub(() => {});
    const { url, stop } = await gateway({ BOOKING_SERVICE_URL: never, SHUTDOWN_TIMEOUT_MS: "200" });
    const underWay = fetch(`${url}/api/bookings`, { headers: asDriver() }).catch(() => "cut off");
    await wait(50);
    expect(await stop()).toBe(false);
    expect(await underWay).toBe("cut off");
  });

  it("treats a request to upgrade as an ordinary one: no service speaks WebSocket", async () => {
    const { url } = await gateway();
    const status = await new Promise<number>((resolve, reject) => {
      http
        .get(`${url}/api/chat/conversations`, { headers: { ...asDriver(), connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": "x", "sec-websocket-version": "13" } }, (res) => {
          res.resume();
          resolve(res.statusCode!);
        })
        .on("error", reject);
    });
    expect(status).toBe(200);
  });
});
