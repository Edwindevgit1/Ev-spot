/* Integration tests for what every route shares: the response shape, clean errors, and which web origins may call. */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./test/integration.js";

const { app, env, signedIn } = await setupIntegration("evspot_app_test");

describe("response envelope", () => {
  it("wraps success as { success, message, data } and errors as { success: false, message, code }", async () => {
    const ok = await request(app).get("/health");
    expect(ok.body).toMatchObject({ success: true, message: expect.any(String), data: { service: "ev-spot-server" } });

    const nf = await request(app).get("/nope");
    expect(nf.status).toBe(404);
    expect(nf.body).toEqual({ success: false, message: expect.any(String), code: "NOT_FOUND" });
  });

  it("answers malformed JSON with a clean 400, not a stack trace", async () => {
    const { agent } = await signedIn();
    const res = await agent.post("/cars").set("content-type", "application/json").send("{ not json");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BAD_JSON");
    expect(JSON.stringify(res.body)).not.toContain("SyntaxError");
  });
});

describe("CORS", () => {
  it("allows only the configured web origins, with credentials", async () => {
    const origin = env.clientOrigins[0]!;
    const allowed = await request(app).get("/health").set("origin", origin);
    expect(allowed.headers["access-control-allow-origin"]).toBe(origin);
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");
    expect((await request(app).get("/health").set("origin", "https://evil.example")).headers["access-control-allow-origin"]).toBeUndefined();
  });
});
