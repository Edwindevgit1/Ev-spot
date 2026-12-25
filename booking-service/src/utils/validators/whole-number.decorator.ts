import { applyDecorators } from "@nestjs/common";
import { Transform } from "class-transformer";
import { Satisfies } from "./satisfies.validator";

/** A whole number in a query string, such as ?page=2: digits only, from `min` to `max`. The DTO gets it as a number. */
export const WholeNumber = (min: number, max: number, message: string): PropertyDecorator =>
  applyDecorators(
    Satisfies((value) => typeof value === "number" && value >= min && value <= max, message),
    Transform(({ value }: { value: unknown }) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value)),
  );
