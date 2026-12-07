// The 7-day window an owner has to verify their email (day 0 = sign-up). Client-safe: no server imports.
// The expiry job (PR B) sends reminders on day 3 and day 6, soft-deletes on day 7 and hard-deletes 30 days later.

export const VERIFY_DAYS = 7;
const DAY_MS = 86_400_000;

/** The deadline for an owner who signs up (or is restored) at `now`. */
export const verifyByFrom = (now: Date = new Date()): Date => new Date(now.getTime() + VERIFY_DAYS * DAY_MS);

/** A soft-deleted account can be restored for this many days; then the expiry job hard-deletes it and frees the slug. */
export const RESTORE_DAYS = 30;

/** The last day a soft-deleted account can be restored. */
export const restorableUntil = (deletedAt: Date | string): Date => new Date(new Date(deletedAt).getTime() + RESTORE_DAYS * DAY_MS);
