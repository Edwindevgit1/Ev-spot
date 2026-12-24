import { afterEach, describe, expect, it } from "vitest";
import { ADMIN, asAdmin, asDriver, asOwner, cleanUp, DRIVER, gateway, OWNER, seen, session, token } from "./harness.ts";

afterEach(cleanUp);

describe("passing requests on", () => {
  it.each([
    ["auth", "POST", "/api/auth/login", "/auth/login", {}],
    ["user", "GET", "/api/user/profile", "/user/profile", asDriver()],
    ["notification", "PATCH", "/api/user/notifications/read-all", "/user/notifications/read-all", asDriver()],
    ["station", "GET", "/api/map/stations", "/map/stations", asDriver()],
    ["booking", "POST", "/api/bookings", "/bookings", asDriver()],
    ["charging", "POST", "/api/charger/meter", "/charger/meter", {}],
    ["wallet", "GET", "/api/owner/wallet", "/owner/wallet", asOwner()],
    ["payment", "GET", "/api/admin/dashboard", "/admin/dashboard", asAdmin()],
    ["payment", "POST", "/api/payments/topups", "/payments/topups", asDriver()],
    ["payment", "POST", "/api/payments/topups/x/confirm", "/payments/topups/x/confirm", asOwner()],
    ["payment", "POST", "/api/webhooks/topups", "/webhooks/topups", {}],
    ["subscription", "PUT", "/api/admin/subscriptions/plans/fixed", "/admin/subscriptions/plans/fixed", asAdmin()],
    ["chat", "GET", "/api/chat/conversations", "/chat/conversations", asOwner()],
    ["agent", "DELETE", "/api/agent/conversations/x", "/conversations/x", asDriver()],
  ])("%s: %s %s", async (service, method, path, asked, headers) => {
    const { url } = await gateway();
    const echo = await seen(await fetch(url + path, { method, headers }));
    expect(echo).toMatchObject({ service, method, url: asked });
  });

  it("keeps the query exactly as it was written", async () => {
    const { url } = await gateway();
    const echo = await seen(await fetch(`${url}/api/map/stations?bbox=76.1,9.9,76.3,10.1&q=a%20b+c&q=d&empty=`, { headers: asDriver() }));
    expect(echo.url).toBe("/map/stations?bbox=76.1,9.9,76.3,10.1&q=a%20b+c&q=d&empty=");
  });

  it("keeps the body byte for byte, with its type and the payment provider's signature", async () => {
    const { url } = await gateway();
    const body = '{ "id":"evt_1",  "note":"₹" }\n';
    const echo = await seen(
      await fetch(`${url}/api/webhooks/payments`, { method: "POST", body, headers: { "content-type": "application/json", "x-signature": "abc", "x-razorpay-signature": "def" } }),
    );
    expect(Buffer.from(echo.body, "latin1").toString()).toBe(body);
    expect(echo.headers).toMatchObject({ "content-type": "application/json", "x-signature": "abc", "x-razorpay-signature": "def", "content-length": String(Buffer.byteLength(body)) });
  });

  it.each(["/api", "/api/", "/api/health", "/api/ready", "/api/services", "/api/internal/wallet/pay", "/api/nothing", "/nothing", "/internal/emails"])(
    "answers %s with a 404 of its own",
    async (path) => {
      const { url } = await gateway();
      const res = await fetch(url + path, { headers: asAdmin() });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, message: "Not found.", code: "NOT_FOUND" });
    },
  );

  it("refuses an address that a service could read as another one", async () => {
    const { url } = await gateway();
    // fetch() tidies such addresses up itself, so these are written by hand.
    const { request } = await import("node:http");
    const status = (path: string) =>
      new Promise<number>((resolve, reject) => {
        request(url, { path, method: "POST", headers: asDriver() }, (res) => {
          res.resume();
          resolve(res.statusCode!);
        })
          .on("error", reject)
          .end();
      });
    expect(await status("/api/user/notifications/../../internal/emails")).toBe(400);
    expect(await status("/api/bookings/%2e%2e/internal/wallet/pay")).toBe(400);
    expect(await status("/api/bookings/..%2finternal")).toBe(400);
    expect(await status("/api//internal/emails")).toBe(400);
  });
});

describe("who may pass", () => {
  const refused = async (res: Response) => [res.status, ((await res.json()) as { code: string }).code];

  it("asks for a session on a protected route: none, expired, forged, unsigned or malformed", async () => {
    const { url } = await gateway();
    const get = (headers: Record<string, string> = {}) => fetch(`${url}/api/bookings`, { headers });
    const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: DRIVER, role: "user" })).toString("base64url")}.`;
    const attempts: Record<string, string>[] = [
      {},
      session(DRIVER, token(DRIVER, "user", { expiresIn: -1 })),
      session(DRIVER, token(DRIVER, "user", {}, "another-secret-another-secret-another")),
      session(DRIVER, unsigned),
      session(DRIVER, "nonsense"),
      session(DRIVER, token(DRIVER, "root")),
      session(DRIVER, token("not-an-id", "user")),
      { authorization: `Bearer ${token(DRIVER, "user")}` },
    ];
    for (const headers of attempts) {
      expect(await refused(await get(headers))).toEqual([401, "UNAUTHENTICATED"]);
    }
    expect((await get(asDriver())).status).toBe(200);
  });

  it("says who called in headers of its own, and only when it knows", async () => {
    const { url } = await gateway();
    const mine = await seen(await fetch(`${url}/api/wallet`, { headers: asDriver() }));
    expect(mine.headers).toMatchObject({ "x-evspot-user-id": DRIVER, "x-evspot-user-role": "user" });
    // The services check the token themselves, so it still reaches them.
    expect(mine.headers.cookie).toContain(`ev_${DRIVER}_access=`);
    const nobody = await seen(await fetch(`${url}/api/auth/login`, { method: "POST" }));
    expect(nobody.headers).not.toHaveProperty("x-evspot-user-id");
  });

  it("lets nobody pose as a service or as someone else", async () => {
    const { url } = await gateway();
    const forged = {
      "x-evspot-user-id": ADMIN,
      "x-evspot-user-role": "admin",
      "x-evspot-service-key": "guess",
      "x-evspot-agent-key": "guess",
      "x-evspot-charger-key": "evc_x",
      "x-real-ip": "6.6.6.6",
      forwarded: "for=6.6.6.6",
    };
    const mine = await seen(await fetch(`${url}/api/wallet`, { headers: { ...asDriver(), ...forged } }));
    expect(mine.headers).toMatchObject({ "x-evspot-user-id": DRIVER, "x-evspot-user-role": "user" });
    for (const name of ["x-evspot-service-key", "x-evspot-agent-key", "x-evspot-charger-key", "x-real-ip", "forwarded"]) expect(mine.headers).not.toHaveProperty(name);
    const nobody = await seen(await fetch(`${url}/api/auth/login`, { method: "POST", headers: forged }));
    expect(Object.keys(nobody.headers).filter((h) => h.startsWith("x-evspot-"))).toEqual([]);
  });

  it("takes no orders for the mesh's proxies from a client, but passes on a trace", async () => {
    const { url } = await gateway();
    const traceparent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
    const echo = await seen(
      await fetch(`${url}/api/bookings`, { method: "POST", headers: { ...asDriver(), traceparent, "x-envoy-retry-on": "5xx", "x-envoy-max-retries": "5", "x-envoy-upstream-rq-timeout-ms": "1" } }),
    );
    expect(Object.keys(echo.headers).filter((h) => h.startsWith("x-envoy-"))).toEqual([]);
    expect(echo.headers.traceparent).toBe(traceparent);
  });

  it("gives a charger's key to the charging service only", async () => {
    const { url } = await gateway();
    const echo = await seen(await fetch(`${url}/api/charger/start`, { method: "POST", headers: { "x-evspot-charger-key": "evc_x", "x-evspot-service-key": "guess" } }));
    expect(echo.headers["x-evspot-charger-key"]).toBe("evc_x");
    expect(echo.headers).not.toHaveProperty("x-evspot-service-key");
  });

  it("keeps each role to its own area", async () => {
    const { url } = await gateway();
    const callers = { user: asDriver(), owner: asOwner(), admin: asAdmin() };
    const areas = { user: "/api/bookings", owner: "/api/owner/bookings", admin: "/api/admin/users" };
    for (const [area, path] of Object.entries(areas)) {
      for (const [role, headers] of Object.entries(callers)) {
        const res = await fetch(url + path, { headers });
        if (role === area) expect(res.status).toBe(200);
        else expect(await refused(res)).toEqual([403, "FORBIDDEN"]);
      }
    }
  });

  it("uses the session a tab names, among several in one browser", async () => {
    const { url } = await gateway();
    const cookie = [asDriver(), asOwner(), asAdmin()].map((h) => h.cookie).join("; ");
    const who = async (path: string, headers = {}) => (await seen(await fetch(url + path, { headers: { cookie, ...headers } }))).headers["x-evspot-user-id"];
    expect(await who("/api/user/profile", { "x-session-role": OWNER })).toBe(OWNER);
    expect(await who("/api/user/profile", { "x-session-role": "admin" })).toBe(ADMIN);
    // A live stream names it in the address.
    expect(await who(`/api/chat/stream?session=${OWNER}`)).toBe(OWNER);
    // Named by nobody: the first driver or owner, never the admin.
    expect(await who("/api/user/profile")).toBe(DRIVER);
    expect((await fetch(`${url}/api/user/profile`, { headers: { cookie: asAdmin().cookie } })).status).toBe(401);
  });

  it("lets sign-in, refresh and logout through without a valid token, with their cookies", async () => {
    const { url } = await gateway();
    const cookie = `ev_${DRIVER}_refresh=r; ev_${DRIVER}_access=${token(DRIVER, "user", { expiresIn: -1 })}`;
    for (const path of ["/auth/refresh", "/auth/logout", "/auth/login", "/auth/admin/login", "/auth/google/signup"]) {
      const echo = await seen(await fetch(`${url}/api${path}`, { method: "POST", headers: { cookie, "x-session-role": DRIVER } }));
      expect(echo).toMatchObject({ service: "auth", url: path });
      expect(echo.headers).toMatchObject({ cookie, "x-session-role": DRIVER });
    }
  });
});
