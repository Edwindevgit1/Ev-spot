/*
 * Health and readiness over HTTP, with the real agent database (a throwaway evspot_agent_test) and stub EV Spot and
 * Ollama servers.
 */
import type { Application } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { AgentDatabase } from "../../shared/config/db.js";
import { startStubServer, type StubServer } from "../../test/stubServer.js";
import { DriverAuthService } from "../auth/services/driverAuth.service.js";
import { EvSpotClient } from "../evspot/evspot.client.js";
import { OllamaProvider } from "../llm/providers/ollama.provider.js";
import { databaseProbe, evspotProbe, llmProbe } from "./services/probes.js";
import { ReadinessService } from "./services/readiness.service.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const database = new AgentDatabase(process.env.MONGODB_URI!);
let evspot: StubServer;
let ollama: StubServer;
let app: Application;

beforeAll(async () => {
  await database.connect();
  await mongoose.connection.dropDatabase();
  evspot = await startStubServer();
  ollama = await startStubServer();
  const client = new EvSpotClient(evspot.url, 1000);
  const llm = new OllamaProvider({ baseUrl: ollama.url, model: "llama3.2:latest", timeoutMs: 1000 });
  const readiness = new ReadinessService({ database: databaseProbe(database), evspotApi: evspotProbe(client), llm: llmProbe(llm) }, 800);
  app = createApp({ driverAuth: new DriverAuthService(client, logger), readiness, conversations: {} as never, turnsPerMinute: 10, trustProxy: 0, rateLimits: false });
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await database.disconnect();
  await evspot.close();
  await ollama.close();
});

beforeEach(() => {
  evspot.handle((r) => (r.path === "/health" ? { status: 200, body: { success: true, message: "EV Spot server is live", data: { status: "ok" } } } : { status: 404, body: {} }));
  ollama.handle((r) => (r.path === "/api/tags" ? { status: 200, body: { models: [{ name: "nomic-embed-text:latest" }, { name: "llama3.2:latest" }] } } : { status: 404, body: {} }));
});

describe("agent database", () => {
  it("is the agent's own throwaway database", () => {
    expect(mongoose.connection.name).toBe("evspot_agent_test");
  });

  it("refuses to connect to the EV Spot server's database", async () => {
    await expect(new AgentDatabase("mongodb://127.0.0.1:27018/evspot").connect()).rejects.toThrow(/Refusing to use database "evspot"/);
  });
});

describe("GET /health", () => {
  it("answers without checking any dependency", async () => {
    ollama.handle(() => ({ status: 500, body: {} }));
    evspot.handle(() => ({ status: 500, body: {} }));
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: "EV Spot agent service is live", data: { service: "ev-spot-agent", status: "ok" } });
  });
});

describe("GET /ready", () => {
  it("200 when MongoDB, the EV Spot server and Ollama with the model are all up", async () => {
    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("ready");
    expect(res.body.data.checks).toMatchObject({ database: { status: "up" }, evspotApi: { status: "up" }, llm: { status: "up", detail: "ollama llama3.2:latest" } });
  });

  it("503 when the model is not pulled", async () => {
    ollama.handle(() => ({ status: 200, body: { models: [{ name: "nomic-embed-text:latest" }] } }));
    const res = await request(app).get("/ready");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ success: false, code: "NOT_READY" });
    expect(res.body.data.checks.llm).toMatchObject({ status: "down", detail: "model llama3.2:latest is not installed" });
    expect(res.body.data.checks.database.status).toBe("up");
  });

  it("503 when Ollama is down or hangs, within the readiness timeout", async () => {
    ollama.handle(() => ({ status: 200, body: { models: [] }, delayMs: 3000 }));
    const started = Date.now();
    const res = await request(app).get("/ready");
    expect(res.status).toBe(503);
    expect(res.body.data.checks.llm.status).toBe("down");
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("503 when the EV Spot server is failing, without revealing where it is", async () => {
    evspot.handle(() => ({ status: 502, raw: "<html>bad gateway</html>" }));
    const res = await request(app).get("/ready");
    expect(res.status).toBe(503);
    expect(res.body.data.checks.evspotApi.status).toBe("down");
    expect(JSON.stringify(res.body)).not.toContain("127.0.0.1");
  });
});
