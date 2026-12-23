import type { RequestHandler } from "express";

/** One line for each request, when it is over. The address without its query, which can hold places and account ids. */
export const requestLog: RequestHandler = (req, res, next) => {
  const startedAt = performance.now();
  const { ctx } = res.locals;
  const path = req.path;
  res.once("close", () => {
    const fields = {
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Math.round(performance.now() - startedAt),
      ...(ctx.route ? { upstream: ctx.route.service } : {}),
      // The client left, or the answer was cut short.
      ...(res.writableFinished ? {} : { incomplete: true }),
    };
    if (res.statusCode >= 500) ctx.log.error(fields, "Request failed");
    else ctx.log.info(fields, "Request");
  });
  next();
};
