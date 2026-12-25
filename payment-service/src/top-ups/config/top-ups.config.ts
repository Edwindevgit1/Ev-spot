import { registerAs } from "@nestjs/config";
import { IsOptional, Matches, MinLength } from "class-validator";
import { currentEnvironment, isProduction } from "../../utils/environment";
import validateConfig from "../../utils/validate-config";
import { IsAddress } from "../../utils/validators/is-address.validator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import type { TopUpsConfig } from "./top-ups-config.type";

const TOGETHER = "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together";

/**
 * Razorpay's keys: both or neither. Test keys (rzp_test_) are refused in production, whose wallets pay for real charging, and
 * live keys (rzp_live_) everywhere else, so that a development machine never takes real money.
 */
class EnvironmentVariablesValidator {
  @Satisfies<string>((key) => !key.startsWith("rzp_test_") || !isProduction(), "RAZORPAY_KEY_ID is a test key, which cannot be used in production")
  @Satisfies<string>((key) => !key.startsWith("rzp_live_") || isProduction(), "RAZORPAY_KEY_ID is a live key, which takes real money: use a test key (rzp_test_) outside production")
  @Satisfies((_key, env) => env.RAZORPAY_KEY_SECRET !== undefined, TOGETHER)
  @Matches(/^rzp_(test|live)_\w+$/, { message: "RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_" })
  @IsOptional()
  RAZORPAY_KEY_ID?: string;

  @Satisfies((_secret, env) => env.RAZORPAY_KEY_ID !== undefined, TOGETHER)
  @MinLength(8, { message: "RAZORPAY_KEY_SECRET is too short" })
  @IsOptional()
  RAZORPAY_KEY_SECRET?: string;

  @MinLength(16, { message: "RAZORPAY_WEBHOOK_SECRET must be at least 16 characters" })
  @IsOptional()
  RAZORPAY_WEBHOOK_SECRET?: string;

  /** A stand-in for Razorpay in tests. The key secret is sent there, so anything but a test refuses it. */
  @Satisfies(() => currentEnvironment() === "test", "RAZORPAY_API_URL is only for tests")
  @IsAddress()
  @IsOptional()
  RAZORPAY_API_URL?: string;
}

export default registerAs<TopUpsConfig>("topUps", () => {
  const env = validateConfig(process.env, EnvironmentVariablesValidator);
  return {
    razorpay: env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET ? { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET } : undefined,
    razorpayApiUrl: (env.RAZORPAY_API_URL ?? "https://api.razorpay.com").replace(/\/$/, ""),
  };
});
