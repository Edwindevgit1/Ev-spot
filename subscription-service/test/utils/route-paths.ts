import type { INestApplication } from "@nestjs/common";

interface Layer {
  route?: { path: string };
}

/** Every address the app answers, in order, without its API docs. */
export function routePaths(app: INestApplication): string[] {
  const { router } = app.getHttpAdapter().getInstance() as { router: { stack: Layer[] } };
  const paths = router.stack.flatMap((layer) => layer.route?.path ?? []).filter((path) => !path.startsWith("/docs"));
  return [...new Set(paths)].sort();
}
