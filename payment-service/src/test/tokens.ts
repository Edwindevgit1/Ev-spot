import jwt from "jsonwebtoken";

/** An access token like the ones the auth service issues. Tests only. */
export const accessTokenFor = (userId: string, role: "user" | "owner" | "admin"): string =>
  jwt.sign({ role }, process.env.JWT_ACCESS_SECRET!, { algorithm: "HS256", subject: userId, expiresIn: "15m" });
