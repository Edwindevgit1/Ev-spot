import type { IncomingMessage } from "node:http";
import jwt from "jsonwebtoken";

/** An access token like the ones the auth service issues (auth-service/src/services/auth/token.service.ts). Tests only. */
export const accessTokenFor = (userId: string, role: "user" | "owner" | "admin"): string =>
  jwt.sign({ role }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: userId, expiresIn: "15m" });

/** Who a request's session cookie belongs to, or null. */
export function userIdOf(req: IncomingMessage): string | null {
  const token = /(?:^|;\s*)ev_\w+_access=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  if (!token) return null;
  try {
    return (jwt.verify(token, process.env.JWT_ACCESS_SECRET!) as { sub: string }).sub;
  } catch {
    return null;
  }
}
