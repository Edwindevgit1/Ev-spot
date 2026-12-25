import type { NestExpressApplication } from "@nestjs/platform-express";

type Layer = { route?: { path: string } };

/** Every address the app answers, each once: "/user/notifications/:id/read". */
export function addressesOf(app: NestExpressApplication): string[] {
  const { stack } = (app.getHttpAdapter().getInstance() as unknown as { router: { stack: Layer[] } }).router;
  return [...new Set(stack.flatMap((layer) => (layer.route ? [layer.route.path] : [])))].sort();
}
