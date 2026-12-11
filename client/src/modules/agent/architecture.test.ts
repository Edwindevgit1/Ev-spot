/*
 * The chat's booking boundary (Phase 5f): the agent module never books, pays or reads the wallet by itself. Its only path to a
 * booking is the agent service's proposal and approval routes, where the server checks everything; it never calls EV Spot's
 * own booking API, the booking service, or the wallet service's calls.
 */
import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(["./**/*.ts", "./**/*.tsx", "!./**/*.test.ts", "!./**/*.test.tsx", "!./test/**", "!./services/fixtures/**"], {
  eager: true,
  query: "?raw",
  import: "default",
});

describe("the agent module's booking boundary", () => {
  it("reads its own sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(Object.keys(sources)).toContain("./components/cards/BookingProposalCard.tsx");
  });

  it.each([
    ["EV Spot's booking calls", /booking\/services\/booking\.service/],
    ["EV Spot's booking or wallet routes", /API_ROUTES\.(BOOKINGS|WALLET|WALLET_TOPUP)\b/],
    ["a direct booking call", /\bcreateBooking\s*\(/],
    ["wallet calls (only its rupee formatter is used)", /import\s*\{[^}]*\b(getWallet|topUp\w*|payBooking)\b[^}]*\}\s*from\s*"[^"]*wallet/],
  ])("never uses %s", (_l, pattern) => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => pattern.test(text))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("an approval sends the request's own hash and nothing else", () => {
    const service = sources["./services/agent.service.ts"]!;
    expect(service).toMatch(/approveAction\(conversationId, action\.id\), \{ paramsHash: action\.paramsHash \}\)/);
  });
});
