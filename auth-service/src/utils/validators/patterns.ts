/** An account, station, booking ... id: a MongoDB ObjectId as hex. */
export const OBJECT_ID = /^[a-f0-9]{24}$/;

/** An email address. Simpler than class-validator's `@IsEmail`, and the same rule as in every other place that reads one. */
export const EMAIL = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** A phone number without spaces and dashes: 10 to 15 digits, optionally starting with +. */
export const PHONE = /^\+?[0-9]{10,15}$/;

/** A moment as Date.toISOString() writes it: UTC, with a real date. */
export const ISO_DATE_TIME =
  /^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z))$/;
