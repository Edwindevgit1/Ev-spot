import { createClient, defineScript } from "@redis/client";
import type { Logger } from "../utils/logger.ts";

/** Longer than Redis ever needs. A request waits no longer than this for its count. */
const ANSWER_WITHIN_MS = 250;
/** After Redis failed to answer, it is left alone for this long, so that not every request waits for it. */
const PAUSE_MS = 5_000;

/**
 * Counts one request and says how many milliseconds to wait when it is one too many, or 0.
 *
 * A sliding window: this window's requests, and of the one before the part that a window ending now still covers. So there is no
 * moment at which a client may send its whole limit twice. Refused requests are not counted. It is one step for Redis,
 * whatever number of gateways ask at once, and by Redis's clock, not theirs.
 */
const COUNT = `
local limit, window = tonumber(ARGV[1]), tonumber(ARGV[2])
local time = redis.call("TIME")
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local number = math.floor(now / window)
local into = now - number * window
local kept = redis.call("HMGET", KEYS[1], "window", "count", "before")
local count, before = 0, 0
if tonumber(kept[1]) == number then
  count, before = tonumber(kept[2]), tonumber(kept[3])
elseif tonumber(kept[1]) == number - 1 then
  before = tonumber(kept[2])
end
if count + before * (window - into) / window < limit then
  redis.call("HSET", KEYS[1], "window", number, "count", count + 1, "before", before)
  redis.call("PEXPIRE", KEYS[1], window * 2)
  return 0
end
if count >= limit then return window - into end
return math.max(1, math.ceil(window - into - (limit - count) * window / before))
`;

const connect = (url: string) =>
  createClient({
    url,
    // Refused at once while there is no connection, never kept for later.
    disableOfflineQueue: true,
    commandOptions: { timeout: ANSWER_WITHIN_MS, rejectInFlight: true },
    socket: { connectTimeout: 2_000, reconnectStrategy: (tries) => Math.min(100 * 2 ** tries, 5_000) + Math.random() * 200 },
    scripts: {
      countRequest: defineScript({
        SCRIPT: COUNT,
        NUMBER_OF_KEYS: 1,
        parseCommand(parser, key: string, limit: number, windowMs: number) {
          parser.pushKey(key);
          parser.push(String(limit), String(windowMs));
        },
        transformReply: (reply: unknown) => Number(reply),
      }),
    },
  });

/** Counts that all gateways share. */
export interface SharedCounts {
  /** Milliseconds to wait, 0 when the request is within the limit, or null when Redis cannot say. */
  count(key: string, limit: number, windowMs: number): Promise<number | null>;
  close(): void;
}

/** What went wrong, without the address, which can hold a password. */
const reason = (error: unknown): string => {
  const { code, name, message } = error as NodeJS.ErrnoException;
  return code ?? (name === "Error" || name === "SimpleError" ? message.split(" ")[0]! : name);
};

/** Connects by itself, now and whenever the connection is lost: nothing waits for Redis, and nothing fails without it. */
export function redisCounts(url: string, logger: Logger): SharedCounts {
  const client = connect(url);
  let answering: boolean | undefined;
  let pausedUntil = 0;

  // One line for each change, not for each request or attempt.
  const works = () => {
    if (answering !== true) logger.info("Rate limits are shared through Redis");
    answering = true;
  };
  const fails = (error: unknown) => {
    if (answering !== false) logger.warn({ reason: reason(error) }, "Redis does not answer: this gateway counts for itself until it does");
    answering = false;
  };

  client.on("error", fails);
  // Rejects only when it is closed before it ever connected.
  client.connect().catch(() => undefined);

  return {
    async count(key, limit, windowMs) {
      if (!client.isReady || Date.now() < pausedUntil) return null;
      try {
        const wait = await client.countRequest(key, limit, windowMs);
        works();
        return wait;
      } catch (error) {
        pausedUntil = Date.now() + PAUSE_MS;
        fails(error);
        return null;
      }
    },
    close() {
      if (client.isOpen) client.destroy();
    },
  };
}
