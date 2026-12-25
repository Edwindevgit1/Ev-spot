import { SetMetadata } from "@nestjs/common";

const STRICT = "evspot:strict";

/** A DTO that refuses fields it does not know. Without it, they are left out and the rest is used. */
export const Strict = (): ClassDecorator => SetMetadata(STRICT, true);

export const isStrict = (dto: object): boolean => Reflect.getMetadata(STRICT, dto.constructor) === true;
