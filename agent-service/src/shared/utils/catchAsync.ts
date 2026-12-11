import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Sends any rejected promise to the error middleware, so controllers need no try/catch. */
export const catchAsync = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | void): RequestHandler => {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
