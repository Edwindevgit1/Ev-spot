import { createHash, randomBytes } from "node:crypto";

/** 256 random bits, so a key cannot be guessed; the prefix says what it is wherever it turns up. */
export const newChargerKey = (): string => `evc_${randomBytes(32).toString("base64url")}`;

/** What is stored and looked up. A fast hash is enough for a key this random; it is not a password. */
export const hashChargerKey = (key: string): string => createHash("sha256").update(key).digest("hex");
