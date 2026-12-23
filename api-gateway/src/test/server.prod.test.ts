import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SERVICE_NAMES, serviceUrlVariable } from "../constants/services.ts";
import { asDriver, cleanUp, SECRET, stub } from "./harness.ts";

/** The built gateway, run as it is in production. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const running: ChildProcess[] = [];

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

function start(env: Record<string, string>) {
  // Only what is given: nothing from this shell or a local .env.
  const child = spawn(process.execPath, ["dist/server.js"], { cwd: ROOT, env: { PATH: process.env.PATH, NODE_ENV: "production", ...env }, stdio: "pipe" });
  running.push(child);
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d: Buffer) => (output += d.toString()));
  const exit = new Promise<number | null>((resolve) => child.once("exit", resolve));
  return { child, exit, output: () => output };
}

describe("the built gateway", () => {
  beforeAll(() => {
    execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
  });
  afterAll(async () => {
    for (const child of running) child.kill("SIGKILL");
    await cleanUp();
  });

  it("does not start without its settings, and names what is missing", async () => {
    const { exit, output } = start({ JWT_ACCESS_SECRET: "too-short" });
    expect(await exit).toBe(1);
    expect(output()).toMatch(/JWT_ACCESS_SECRET must be at least 32 characters/);
    expect(output()).toMatch(/WALLET_SERVICE_URL is required in production/);
    expect(output()).not.toContain("too-short");
  });

  it("serves, logs JSON, and stops cleanly on SIGTERM", async () => {
    const service = await stub((_req, res) => res.end('{"success":true}'));
    const port = await freePort();
    // With a Redis that is not there: nothing of this waits for it.
    const { child, exit, output } = start({
      PORT: String(port),
      JWT_ACCESS_SECRET: SECRET,
      REDIS_URL: "redis://127.0.0.1:1",
      ...Object.fromEntries(SERVICE_NAMES.map((n) => [serviceUrlVariable(n), service])),
    });
    await expect
      .poll(
        async () =>
          fetch(`http://127.0.0.1:${port}/ready`).then(
            (r) => r.status,
            () => 0,
          ),
        { timeout: 10_000 },
      )
      .toBe(200);
    expect((await fetch(`http://127.0.0.1:${port}/api/wallet`, { headers: asDriver() })).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${port}/api/wallet`)).status).toBe(401);
    child.kill("SIGTERM");
    expect(await exit).toBe(0);
    const lines = output()
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { msg: string });
    expect(lines.map((l) => l.msg)).toEqual(expect.arrayContaining(["EV Spot API gateway is listening", "SIGTERM received, stopping", "Stopped"]));
  });
});
