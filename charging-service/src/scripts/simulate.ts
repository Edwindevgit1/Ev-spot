/*
 * Runs a pretend charger. The station must have started a session on that charger first (in the web app: the owner starts
 * the booking or walk-in).
 *
 *   CHARGER_KEY=evc_... npm run simulate
 *   CHARGER_KEY=evc_... npm run simulate -- --kwh=8 --steps=16 --interval=3 --soc=20 --battery=40.5
 *
 * --url is the charging service (default http://localhost:4008). Ctrl+C stops the session with what was delivered.
 */
import { simulate } from "../simulator/simulate";

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [name = "", value = ""] = a.replace(/^--/, "").split("=");
    return [name, value] as const;
  }),
);
const number = (name: string, fallback: number) => {
  const value = args.has(name) ? Number(args.get(name)) : fallback;
  if (!Number.isFinite(value) || value < 0) {
    console.error(`--${name} takes a number.`);
    process.exit(1);
  }
  return value;
};

const given = process.env.CHARGER_KEY ?? args.get("key");
if (!given) {
  console.error("Set CHARGER_KEY to the key printed by `npm run charger -- register`.");
  process.exit(1);
}
const key: string = given;

const stop = new AbortController();
process.once("SIGINT", () => stop.abort());

async function main(): Promise<void> {
  try {
    await simulate({
      url: args.get("url") || "http://localhost:4008",
      key,
      kwh: number("kwh", 5),
      steps: Math.max(1, Math.round(number("steps", 10))),
      intervalSeconds: number("interval", 2),
      ...(args.has("soc") ? { socPercent: number("soc", 20), batteryKwh: number("battery", 40.5) } : {}),
      log: (line) => console.log(line),
      signal: stop.signal,
    });
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

void main();
