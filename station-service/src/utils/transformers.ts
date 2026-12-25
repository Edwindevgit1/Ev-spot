import { Transform } from "class-transformer";

const ifText = (change: (text: string) => string): PropertyDecorator => Transform(({ value }: { value: unknown }) => (typeof value === "string" ? change(value) : value));

export const Trim = (): PropertyDecorator => ifText((text) => text.trim());
export const Lowercase = (): PropertyDecorator => ifText((text) => text.toLowerCase());
export const Uppercase = (): PropertyDecorator => ifText((text) => text.toUpperCase());
/** Without the spaces and dashes people write in a phone number. */
export const Compact = (): PropertyDecorator => ifText((text) => text.replace(/[\s-]/g, ""));
