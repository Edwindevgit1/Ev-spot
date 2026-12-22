/*
 * Next.js bundles the startup code and the routes apart, so one process can hold two copies of these modules: an error made
 * by one copy has to be understood by the other, or every refusal is answered as a 500.
 */
import { describe, expect, it, vi } from "vitest";

describe("an error from another copy of the modules", () => {
  it("keeps its status, its code and its extra headers", async () => {
    const { AppError } = await import("@/shared/errors/AppError");
    const { ResponseError } = await import("@/middlewares/error.middleware");
    vi.resetModules();
    const other = await import("@/middlewares/error.middleware");

    const plain = other.errorMiddleware(new AppError("Please log in.", 401, "UNAUTHENTICATED"));
    expect(plain.status).toBe(401);
    expect(await plain.json()).toMatchObject({ code: "UNAUTHENTICATED", message: "Please log in." });

    const decorated = other.errorMiddleware(new ResponseError(new AppError("Slow down.", 429), (res) => res.headers.set("retry-after", "5")));
    expect(decorated.status).toBe(429);
    expect(decorated.headers.get("retry-after")).toBe("5");

    const { CoreUnavailableError } = await import("@/services/clients/core.client");
    vi.resetModules();
    const third = await import("@/middlewares/error.middleware");
    expect(third.errorMiddleware(new CoreUnavailableError("timeout")).status).toBe(503);
  });
});
