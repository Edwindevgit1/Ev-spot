import { ValidateBy, type ValidationOptions } from "class-validator";

/** An absolute address (http://user:4004). With `protocols`, only of those, such as ["amqp", "amqps"]. */
export const IsAddress = (protocols?: string[], options?: ValidationOptions): PropertyDecorator =>
  ValidateBy(
    {
      name: "isAddress",
      validator: {
        validate: (value: unknown): boolean => typeof value === "string" && URL.canParse(value) && (!protocols || protocols.includes(new URL(value).protocol.slice(0, -1))),
        defaultMessage: (args) => `${args?.property} must be a valid address`,
      },
    },
    options,
  );
