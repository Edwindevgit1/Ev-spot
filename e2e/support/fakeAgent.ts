import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page, Route } from "@playwright/test";

/*
 * A stand-in for the agent service in browser tests, built from the real responses captured from it
 * (client/src/modules/agent/services/fixtures, see README there). The browser, the client code and the EV Spot API are real;
 * only the agent's answers are scripted, so tests are repeatable and need no language model. Every request it receives is
 * recorded, so a test can check exactly what the client sent.
 */

type Json = Record<string, any>;
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../client/src/modules/agent/services/fixtures");
const fixture = (name: string): { status: number; body: Json } => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));

export interface Suggested {
  stationId: string;
  stationCode?: string;
  name: string;
  latitude: number;
  longitude: number;
  ownerReportedStatus?: "available" | "busy" | "offline";
}

/** What the next message gets: a station list, a plain answer, an error answer from the captured errors, or a dropped connection. */
export type Reply =
  | { kind: "stations"; stations: Suggested[]; expiresAt?: string | null; delayMs?: number }
  | { kind: "text"; text?: string }
  | { kind: "error"; fixture: string; headers?: Record<string, string> }
  | { kind: "raw"; status: number; body: Json }
  | { kind: "abort" };

export interface SentMessage {
  conversationId: string;
  body: { text: string; clientMessageId: string; inputMode: string; context: Json };
}

const hex = (n: number) => n.toString(16).padStart(24, "0");

export class FakeAgent {
  readonly sent: SentMessage[] = [];
  /** Failures to inject on the list call ("error-internal", ...). */
  listFailures: string[] = [];
  private conversations = new Map<string, { conversation: Json; messages: Json[] }>();
  private replies: Reply[] = [];
  private counter = 0x1000;
  /** The calls made, as "METHOD path". */
  readonly calls: string[] = [];

  /** Queue what the next message(s) get. Without a queue every message gets a plain answer. */
  queue(...replies: Reply[]): void {
    this.replies.push(...replies);
  }

  private newConversation(title = "Chat"): Json {
    const base = fixture("conversation-create").body.data.conversation as Json;
    const id = hex(++this.counter);
    const now = new Date().toISOString();
    return { ...base, id, title, status: "active", messageCount: 0, createdAt: now, lastMessageAt: now, state: { resultsCount: 0, resultsExpiresAt: null } };
  }

  /** A conversation that already exists, with a station list from the "turn-stations" capture. */
  seed(title: string, opts: { stations?: Suggested[]; expiresAt?: string | null; lists?: { stations: Suggested[] }[] } = {}): string {
    const conversation = this.newConversation(title);
    const messages: Json[] = [];
    const lists = opts.lists ?? (opts.stations ? [{ stations: opts.stations }] : []);
    for (const list of lists) {
      const t = this.turn(conversation, "turn-stations", `Find chargers (${title})`, list.stations);
      messages.push(t.userMessage, t.assistantMessage);
    }
    if (lists.length)
      conversation.state = { ...(conversation.state as Json), resultsCount: lists.at(-1)!.stations.length, resultsAt: new Date().toISOString(), resultsExpiresAt: opts.expiresAt ?? null };
    conversation.messageCount = messages.length;
    this.conversations.set(conversation.id as string, { conversation, messages });
    return conversation.id as string;
  }

  /** One answered turn, from a captured turn with the station list replaced. */
  private turn(conversation: Json, name: string, userText: string, stations?: Suggested[]): Json {
    const t = structuredClone(fixture(name).body.data) as Json;
    const userId = hex(++this.counter);
    const assistantId = hex(++this.counter);
    t.userMessage = { ...t.userMessage, id: userId, text: userText, createdAt: new Date().toISOString() };
    t.assistantMessage = { ...t.assistantMessage, id: assistantId, createdAt: new Date().toISOString() };
    if (stations) {
      const card = t.assistantMessage.cards.find((c: Json) => c.type === "stations") as Json;
      const base = card.stations[0] as Json;
      card.stations = stations.map((s, i) => ({ ...base, ...s, ownerReportedStatus: s.ownerReportedStatus ?? "available", position: i + 1, rank: i + 1 }));
      t.assistantMessage.text = `Here are ${stations.length} stations for your car: ${stations.map((s) => s.name).join(", ")}.`;
    }
    t.conversation = conversation;
    return t;
  }

  async install(page: Page): Promise<void> {
    await page.route("**/api/agent/**", (route) => this.handle(route));
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/agent/, "");
    const method = req.method();
    this.calls.push(`${method} ${path}`);
    const json = (status: number, body: unknown) => route.fulfill({ status, json: body });
    const ok = (data: unknown, status = 200) => json(status, { success: true, message: "ok", data });
    const fail = (name: string, headers: Record<string, string> = {}) => {
      const f = fixture(name);
      return route.fulfill({ status: f.status, json: f.body, headers });
    };

    if (path === "/conversations" && method === "GET") {
      const failure = this.listFailures.shift();
      if (failure) return fail(failure);
      const list = [...this.conversations.values()].map((c) => c.conversation).sort((a, b) => String(b.lastMessageAt).localeCompare(String(a.lastMessageAt)));
      return ok({ conversations: list });
    }
    if (path === "/conversations" && method === "POST") {
      const conversation = this.newConversation();
      this.conversations.set(conversation.id as string, { conversation, messages: [] });
      return ok({ conversation }, 201);
    }
    const m = /^\/conversations\/([^/]+)(\/messages)?$/.exec(path);
    const entry = m ? this.conversations.get(m[1]!) : undefined;
    if (!m || !entry) return fail("error-not-found");

    if (!m[2] && method === "GET") return ok({ conversation: entry.conversation, messages: entry.messages });
    if (!m[2] && method === "DELETE") {
      this.conversations.delete(m[1]!);
      return route.fulfill({ status: 204 });
    }
    if (m[2] && method === "POST") {
      const body = req.postDataJSON() as SentMessage["body"];
      this.sent.push({ conversationId: m[1]!, body });
      const reply = this.replies.shift() ?? ({ kind: "text" } as Reply);
      if (reply.kind === "abort") return route.abort("failed");
      if (reply.kind === "error") return fail(reply.fixture, reply.headers);
      if (reply.kind === "raw") return json(reply.status, reply.body);
      let t: Json;
      if (reply.kind === "stations") {
        if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
        t = this.turn(entry.conversation, "turn-stations", body.text, reply.stations);
        entry.conversation.state = {
          ...(entry.conversation.state as Json),
          resultsCount: reply.stations.length,
          resultsAt: new Date().toISOString(),
          resultsExpiresAt: reply.expiresAt === undefined ? new Date(Date.now() + 30 * 60_000).toISOString() : reply.expiresAt,
        };
      } else {
        t = this.turn(entry.conversation, "turn-conversational", body.text);
        if (reply.text) t.assistantMessage.text = reply.text;
      }
      entry.conversation.title = entry.conversation.title === "Chat" ? body.text.slice(0, 40) : entry.conversation.title;
      entry.conversation.lastMessageAt = new Date().toISOString();
      entry.conversation.messageCount = (entry.conversation.messageCount as number) + 2;
      entry.messages.push(t.userMessage, t.assistantMessage);
      t.conversation = entry.conversation;
      return ok(t);
    }
    return fail("error-not-found");
  }
}
