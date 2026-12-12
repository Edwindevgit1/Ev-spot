import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "../../../services/api";
import { createBooking } from "./booking.service";

vi.mock("../../../services/api", () => ({ default: { post: vi.fn() } }));
const post = vi.mocked(api.post);

const SOC = { current: 20, target: 80 };
const book = (startsAt = "2026-12-20T04:30:00.000Z") => createBooking("s1", "c1", startsAt, 0, SOC);
const answer = (status = "pending", replayed = false) => ({ data: { data: { booking: { id: "b1", status }, replayed } } });
const refusal = (status: number, code: string) =>
  new AxiosError("x", undefined, undefined, undefined, { status, statusText: "", headers: {}, config: { headers: new AxiosHeaders() }, data: { message: code, code } });
const sentKey = (call: number) => (post.mock.calls[call]![1] as { clientRequestId: string }).clientRequestId;

beforeEach(() => {
  post.mockReset();
  sessionStorage.clear();
});

describe("createBooking's request key", () => {
  it("is sent in the form the server accepts, and is new for each booking that was answered", async () => {
    post.mockResolvedValue(answer());
    await book();
    await book();
    expect(sentKey(0)).toMatch(/^[A-Za-z0-9-]{16,64}$/);
    expect(sentKey(1)).not.toBe(sentKey(0));
  });

  it("is the same when the same booking is tried again after no answer, and different for different details", async () => {
    post.mockRejectedValueOnce(new AxiosError("Network Error")).mockRejectedValueOnce(refusal(409, "REQUEST_IN_PROGRESS")).mockResolvedValue(answer());
    await expect(book()).rejects.toThrow();
    await expect(book()).rejects.toThrow();
    await book("2026-12-20T05:30:00.000Z");
    await book();
    expect(sentKey(1)).toBe(sentKey(0));
    expect(sentKey(3)).toBe(sentKey(0));
    expect(sentKey(2)).not.toBe(sentKey(0));
  });

  it("is replaced, once, when the server has closed it", async () => {
    post.mockRejectedValueOnce(refusal(409, "REQUEST_CLOSED")).mockResolvedValueOnce(answer());
    await expect(book()).resolves.toMatchObject({ id: "b1" });
    expect(post).toHaveBeenCalledTimes(2);
    expect(sentKey(1)).not.toBe(sentKey(0));
  });

  it("is replaced when it only replays a booking that is already over", async () => {
    post.mockResolvedValueOnce(answer("cancelled", true)).mockResolvedValueOnce(answer());
    await expect(book()).resolves.toMatchObject({ status: "pending" });
    expect(sentKey(1)).not.toBe(sentKey(0));
  });

  it("returns a replay of a live booking as the booking", async () => {
    post.mockResolvedValueOnce(answer("confirmed", true));
    await expect(book()).resolves.toMatchObject({ status: "confirmed" });
    expect(post).toHaveBeenCalledTimes(1);
  });
});
