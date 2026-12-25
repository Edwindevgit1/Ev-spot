import { describe, expect, it } from "vitest";
import { assertTestPostgres } from "./test-postgres";

describe("assertTestPostgres: tests may only touch a throwaway database", () => {
  it("accepts a local database whose name ends in _test", () => {
    expect(assertTestPostgres("postgresql://postgres@127.0.0.1:5433/evspot_charging_test")).toBe("evspot_charging_test");
    expect(assertTestPostgres("postgres://localhost/a_test")).toBe("a_test");
  });

  it("refuses the development or production database, and a URL with no database", () => {
    for (const url of ["postgresql://127.0.0.1:5433/wallet_db", "postgresql://127.0.0.1:5433/evspot_testing", "postgresql://127.0.0.1:5433"]) {
      expect(() => assertTestPostgres(url)).toThrow(/_test/);
    }
  });

  it("refuses a remote host, unless explicitly allowed", () => {
    const remote = "postgresql://someone:secret@db.example.com/evspot_test";
    expect(() => assertTestPostgres(remote)).toThrow(/remote/);
    expect(() => assertTestPostgres(remote, { allowRemote: true })).not.toThrow();
  });

  it("never prints the password from the URL in its error", () => {
    expect(() => assertTestPostgres("postgresql://admin:hunter2@db.example.com/evspot")).toThrow(expect.not.objectContaining({ message: expect.stringContaining("hunter2") }));
  });

  it("refuses a missing, unreadable or MongoDB URL", () => {
    for (const url of [undefined, "not a url", "mongodb://127.0.0.1:27018/evspot_test"]) expect(() => assertTestPostgres(url)).toThrow();
  });
});
