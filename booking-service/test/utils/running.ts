import type { AddressInfo } from "node:net";
import type { INestApplication, Type } from "@nestjs/common";
import { DatabaseService } from "../../src/database/database.service";

let current: INestApplication | undefined;

export const setRunningApp = (app: INestApplication): void => void (current = app);

/** One of the running app's own objects, for tests that call it directly. */
export function running<T>(type: Type<T> | (abstract new (...args: never[]) => T)): T {
  if (!current) throw new Error("No test app is running.");
  return current.get<T>(type as Type<T>, { strict: false });
}

/** The database of the app that this test file started. */
export const database = (): DatabaseService => running(DatabaseService);

/** Where the running app listens. */
export const runningUrl = (): string => {
  if (!current) throw new Error("No test app is running.");
  return `http://127.0.0.1:${(current.getHttpServer().address() as AddressInfo).port}`;
};
