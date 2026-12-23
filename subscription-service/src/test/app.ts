/* Every src/app/.../route.ts behind a plain HTTP server, for the integration tests: see router.ts. */
import { createServer, type Server } from "node:http";
import { createRouter, type RouteModule } from "./router";

const files = import.meta.glob<RouteModule>("../app/**/route.ts", { eager: true });

export const { handle, routePaths } = createRouter(Object.fromEntries(Object.entries(files).map(([file, mod]) => [file.slice("../app".length), mod])));
export const createApp = (): Server => createServer(handle);
