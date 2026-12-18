import { describe, expect, it } from "vitest";
import { assertTestDatabase } from "@/test/testDatabase";

describe("assertTestDatabase: tests may only touch a throwaway database", () => {
  it("accepts a local database whose name ends in _test", () => {
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27018/evspot_booking_test")).not.toThrow();
    expect(() => assertTestDatabase("mongodb://localhost:27018/evspot_test?directConnection=true")).not.toThrow();
  });

  it("accepts a local replica set (several hosts), which a plain URL parser cannot read", () => {
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27018,127.0.0.1:27019/evspot_test?replicaSet=rs0")).not.toThrow();
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27018,db.example.com:27019/evspot_test")).toThrow(/local/);
  });

  it("refuses the development or production database", () => {
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27017/evspot")).toThrow(/_test/);
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27018/evspot_testing")).toThrow(/_test/);
  });

  it("refuses a URI with no database name, because MongoDB would fall back to the default database", () => {
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27018")).toThrow(/_test/);
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27018/")).toThrow(/_test/);
  });

  it("refuses a remote host, even with a _test name, unless explicitly allowed", () => {
    const atlas = "mongodb+srv://someone:secret@cluster0.example.mongodb.net/evspot_test";
    expect(() => assertTestDatabase(atlas)).toThrow(/local/);
    expect(() => assertTestDatabase(atlas, { allowRemote: true })).not.toThrow();
  });

  it("never prints the password from the URI in its error", () => {
    const uri = "mongodb://admin:hunter2@db.example.com:27017/evspot";
    expect(() => assertTestDatabase(uri)).toThrow();
    try {
      assertTestDatabase(uri);
    } catch (e) {
      expect((e as Error).message).not.toContain("hunter2");
    }
  });

  it("refuses a missing or unreadable URI", () => {
    expect(() => assertTestDatabase(undefined)).toThrow();
    expect(() => assertTestDatabase("not a uri")).toThrow();
  });
});
