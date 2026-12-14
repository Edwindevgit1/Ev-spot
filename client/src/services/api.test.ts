import { AxiosError, CanceledError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { notifyError } = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock("../lib/notify", () => ({ notify: { error: notifyError, success: vi.fn(), info: vi.fn() } }));

import api from "./api";

/** A request that never reaches the network: the adapter answers with the given error. */
const failWith = (error: Error) => ({ adapter: () => Promise.reject(error) });

describe("the API client's error notices", () => {
  beforeEach(() => notifyError.mockClear());

  it("does not say the server is unreachable when the app cancelled the request", async () => {
    await expect(api.get("/anything", failWith(new CanceledError()))).rejects.toBeInstanceOf(CanceledError);
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("still says the server is unreachable for a real network failure", async () => {
    await expect(api.get("/anything", failWith(new AxiosError("Network Error", "ERR_NETWORK")))).rejects.toBeInstanceOf(AxiosError);
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(notifyError).toHaveBeenCalledWith("Could not reach the server. Check your connection and try again.");
  });
});
