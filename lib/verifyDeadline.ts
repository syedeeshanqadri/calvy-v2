// The 7-day window an owner has to verify their email (day 0 = sign-up). Client-safe: no server imports.
// The expiry job (PR B) sends reminders on day 3 and day 6, soft-deletes on day 7 and hard-deletes 30 days later.

export const VERIFY_DAYS = 7;
const DAY_MS = 86_400_000;

/** The deadline for an owner who signs up (or is restored) at `now`. */
export const verifyByFrom = (now: Date = new Date()): Date => new Date(now.getTime() + VERIFY_DAYS * DAY_MS);
