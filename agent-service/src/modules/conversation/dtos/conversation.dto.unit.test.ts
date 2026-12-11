import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { RESULTS_MAX_AGE_MS } from "../../agent/orchestration/references.js";
import type { IConversation } from "../models/conversation.model.js";
import { toConversationDTO } from "./conversation.dto.js";

const conversation = (state: Partial<IConversation["state"]>): IConversation =>
  ({
    _id: new Types.ObjectId(),
    title: "t",
    status: "active",
    messageCount: 2,
    createdAt: new Date("2026-12-10T05:00:00.000Z"),
    lastMessageAt: new Date("2026-12-10T05:10:00.000Z"),
    state: { lastResults: [], ...state },
  }) as unknown as IConversation;
const ref = (n: number) => ({ position: n, stationId: new Types.ObjectId(), name: `Hub ${n}` });

describe("conversation DTO: resultsExpiresAt", () => {
  it("is the time the results were made plus the server's own limit (RESULTS_MAX_AGE_MS), from the actual results time", () => {
    const at = new Date("2026-12-10T05:07:30.000Z");
    const dto = toConversationDTO(conversation({ lastResults: [ref(1), ref(2)], lastResultsAt: at }));
    expect(dto.state.resultsAt).toBe("2026-12-10T05:07:30.000Z");
    expect(dto.state.resultsExpiresAt).toBe(new Date(at.getTime() + RESULTS_MAX_AGE_MS).toISOString());
    expect(dto.state.resultsExpiresAt).toBe("2026-12-10T05:37:30.000Z");
  });

  it("moves with the results: a newer list expires later", () => {
    const older = toConversationDTO(conversation({ lastResults: [ref(1)], lastResultsAt: new Date("2026-12-10T05:00:00.000Z") }));
    const newer = toConversationDTO(conversation({ lastResults: [ref(1)], lastResultsAt: new Date("2026-12-10T06:00:00.000Z") }));
    expect(Date.parse(newer.state.resultsExpiresAt!) - Date.parse(older.state.resultsExpiresAt!)).toBe(60 * 60_000);
  });

  it("is null when there is no results list", () => {
    expect(toConversationDTO(conversation({})).state).toEqual({ resultsCount: 0, resultsExpiresAt: null });
  });

  it("is null when no time was recorded, and when the list is empty", () => {
    expect(toConversationDTO(conversation({ lastResults: [ref(1)] })).state.resultsExpiresAt).toBeNull();
    expect(toConversationDTO(conversation({ lastResults: [], lastResultsAt: new Date() })).state.resultsExpiresAt).toBeNull();
  });

  it("an already expired list still reports its (past) expiry time", () => {
    const dto = toConversationDTO(conversation({ lastResults: [ref(1)], lastResultsAt: new Date("2020-01-01T00:00:00.000Z") }));
    expect(Date.parse(dto.state.resultsExpiresAt!)).toBeLessThan(Date.now());
  });
});
