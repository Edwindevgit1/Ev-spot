import { applyDecorators } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsInt, IsNumber, Matches, Max, Min } from "class-validator";
import { BOOKING_MESSAGES as M } from "../../constants/messages";
import { MinText } from "../../utils/validators/satisfies.validator";

/* The rules that several bookings DTOs share. */

/** A real moment, in UTC or with an offset: 2026-12-24T10:00:00+05:30. */
const DATE_TIME =
  /^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|([+-](?:[01]\d|2[0-3]):[0-5]\d)))$/;

/** An optional idempotency key, a UUID say: the same key with the same request returns the original record. */
export const REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;

/** A query string only has text: read it as a number. */
export const FromText = (): PropertyDecorator => Type(() => Number);

/** An id that is looked up. One that is not an id is simply not found. */
export const IsRecordId = (): PropertyDecorator => MinText(1, M.STATION_NOT_FOUND);

export const IsMoment = (): PropertyDecorator => Matches(DATE_TIME, { message: M.SLOT_NOT_HOUR });

/** A battery level in percent. */
export const IsBatteryLevel = (max: number): PropertyDecorator => applyDecorators(IsNumber({}, { message: M.SOC_INVALID }), Min(0, { message: M.SOC_INVALID }), Max(max, { message: M.SOC_INVALID }));

/** A charger's place in the station's list. */
export const IsChargerIndex = (): PropertyDecorator => applyDecorators(IsInt({ message: M.CHARGER_INVALID }), Min(0, { message: M.CHARGER_INVALID }), Max(20, { message: M.CHARGER_INVALID }));
