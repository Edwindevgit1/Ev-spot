/**
 * The day the journeys book and list slots on: two days from the start of the run, as India counts days (YYYY-MM-DD, as
 * the booking dialog's date input wants it). Worked out once and handed to every worker through the environment, so a run
 * that crosses midnight keeps asking about the same day. Two days, not one: after midnight it is still a whole day ahead.
 */
export const TEST_DAY = (process.env.E2E_TEST_DAY ??= new Date(Date.now() + 330 * 60_000 + 2 * 24 * 60 * 60_000).toISOString().slice(0, 10));
