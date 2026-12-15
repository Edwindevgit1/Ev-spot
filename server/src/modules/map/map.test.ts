import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import mongoose from "mongoose";

// A stand-in OSRM: answers like the real one, so tests never touch the network.
const osrm = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url!.includes("0,0;1,1")) {
    res.statusCode = 400;
    return void res.end(JSON.stringify({ code: "NoRoute" }));
  }
  // A server that does not serve the walking profile refuses the request outright, as the public OSRM demo does.
  if (req.url!.includes("2,2;3,3") && req.url!.includes("/route/v1/foot/")) {
    res.statusCode = 400;
    return void res.end(JSON.stringify({ code: "InvalidService", message: "Service not found" }));
  }
  // Walking is slower and shorter than the car on the same road.
  if (req.url!.includes("/route/v1/foot/")) {
    return void res.end(
      JSON.stringify({
        code: "Ok",
        routes: [
          {
            distance: 800,
            duration: 600,
            geometry: {
              coordinates: [
                [76.2, 9.9],
                [76.3, 10.0],
              ],
            },
          },
        ],
      }),
    );
  }
  res.end(
    JSON.stringify({
      code: "Ok",
      routes: [
        {
          distance: 1234,
          duration: 321,
          geometry: {
            coordinates: [
              [76.2, 9.9],
              [76.3, 10.0],
            ],
          },
        },
      ],
    }),
  );
}).listen(0);

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET ??= "test-secret-test-secret-test-secret-123";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27018/evspot_map_test";
process.env.OSRM_URL = `http://127.0.0.1:${(osrm.address() as AddressInfo).port}`;

const { default: App } = await import("../../app.js");
const { env } = await import("../../shared/config/env.js");
const { jwtConfig } = await import("../../shared/config/jwt.js");
const { TokenService } = await import("../auth/services/auth/token.service.js");
const { User } = await import("../auth/models/user/user.model.js");

let base = "";
let server: import("node:http").Server;
// A real driver account: every request re-checks the account, so a made-up id would be refused.
let userId = "";
let token = "";
const get = (path: string, signedIn = true) =>
  fetch(base + path, { headers: signedIn ? { cookie: `ev_${userId}_access=${token}`, "x-session-role": userId } : {} }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));

beforeAll(async () => {
  await mongoose.connect(env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  const driver = await User.create({ name: "Map Driver", email: "map-driver@example.test", passwordHash: "x", role: "user", emailVerified: true });
  userId = driver.id;
  token = new TokenService(jwtConfig).generateAccessToken({ userId, role: "user" });
  server = new App().app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  osrm.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe("map route", () => {
  it("needs a session", async () => {
    assert.equal((await get("/map/route?from=9.9,76.2&to=10,76.3", false)).status, 401);
  });

  it("returns the path as lat,lng with distance and duration", async () => {
    const r = await get("/map/route?from=9.9,76.2&to=10,76.3");
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data.path, [
      [9.9, 76.2],
      [10.0, 76.3],
    ]);
    assert.equal(r.json.data.distanceMeters, 1234);
    assert.equal(r.json.data.durationSeconds, 321);
  });

  it("starts and ends the path on the picked points, even when OSRM snapped them to a road", async () => {
    // The stand-in road runs 9.9,76.2 → 10,76.3; a picked start off that road must still be where the line starts.
    const r = await get("/map/route?from=9.95,76.25&to=10.01,76.31");
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data.path, [
      [9.95, 76.25],
      [9.9, 76.2],
      [10.0, 76.3],
      [10.01, 76.31],
    ]);
  });

  it("rejects missing, malformed and out-of-range coordinates", async () => {
    assert.equal((await get("/map/route")).status, 400);
    assert.equal((await get("/map/route?from=abc&to=1,1")).status, 400);
    assert.equal((await get("/map/route?from=91,0&to=1,1")).status, 400);
  });

  it("answers 404 NO_ROUTE when OSRM finds no route", async () => {
    const r = await get("/map/route?from=0,0&to=1,1");
    assert.equal(r.status, 404);
    assert.equal(r.json.code, "NO_ROUTE");
  });

  it("plans a walk on the foot profile when asked for walking", async () => {
    const r = await get("/map/route?from=9.9,76.2&to=10,76.3&mode=walking");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.distanceMeters, 800);
    assert.equal(r.json.data.durationSeconds, 600);
  });

  it("drives unless walking is asked for, and refuses any other mode", async () => {
    const driving = await get("/map/route?from=9.9,76.2&to=10,76.3");
    assert.equal(driving.json.data.durationSeconds, 321);
    assert.equal((await get("/map/route?from=9.9,76.2&to=10,76.3&mode=cycling")).status, 400);
  });

  it("answers 502 ROUTING_UNAVAILABLE when the routing server does not serve the mode", async () => {
    const r = await get("/map/route?from=2,2&to=3,3&mode=walking");
    assert.equal(r.status, 502);
    assert.equal(r.json.code, "ROUTING_UNAVAILABLE");
  });
});
