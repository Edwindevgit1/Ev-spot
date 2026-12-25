import { ValidateBy } from "class-validator";

/** A rule that class-validator has no decorator for, or whose own one counts differently. `body` is the whole DTO. */
export const Satisfies = <T = unknown>(rule: (value: T, body: Record<string, unknown>) => boolean, message: string): PropertyDecorator =>
  ValidateBy({
    name: `satisfies:${message}`,
    validator: { validate: (value: T, args) => rule(value, (args?.object ?? {}) as Record<string, unknown>), defaultMessage: () => message.replaceAll("$", "$$") },
  });

/** At most `max` characters (Unicode code points). `@MaxLength` leaves some out of its count. */
export const MaxText = (max: number, message?: string): PropertyDecorator =>
  ValidateBy({
    name: "maxText",
    validator: {
      validate: (value: unknown) => typeof value === "string" && (value.length <= max || [...value].length <= max),
      defaultMessage: (args) => message ?? `${args?.property} must be at most ${max} characters`,
    },
  });

/** At least `min` characters, counted the same way. */
export const MinText = (min: number, message?: string): PropertyDecorator =>
  ValidateBy({
    name: "minText",
    validator: {
      validate: (value: unknown) => typeof value === "string" && [...value].length >= min,
      defaultMessage: (args) => message ?? `${args?.property} must be at least ${min} ${min === 1 ? "character" : "characters"}`,
    },
  });
