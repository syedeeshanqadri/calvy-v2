// The 7-day email-verification window (owner-approved product rule): a site is never public until the owner's email is verified, and an
// account that is not verified in time is removed. Runs as a step of the notifications cron, ON PRODUCTION ONLY (NEXT_PUBLIC_APP_URL is
// https://calvy.io): staging and localhost share or copy data and must never delete anyone.
//   1. Start the clock: an unverified owner without a deadline (accounts from before the rule) gets verifyBy = first run + 7 days.
//   2. Remind on day 3 and day 6: the code + a one-click verify link. One cadence per account: never two owner reminder emails within a day
//      (the onboarding reminders share User.lastOwnerReminderAt). Undeliverable addresses are counted and logged, never sent.
//   3. Day 7: soft-delete. The user is disabled (sessions end, sign-in refused), the business is hidden (404) with its slug still reserved,
//      its staff memberships are suspended, and "Your Calvy account was deleted" goes out (reply within 30 days to restore; Admin → Restore).
//   4. Day 37: hard-delete (lib/accountPurge.ts). Audit logs untouched, the lead anonymised, the slug freed, memberships removed, and
//      staff users who own no business of their own deleted too.
// "Owner" = not a Calvy admin and not a team member. Verifying at any point (code, link, Google, admin) stops all of it.
import type { PrismaClient } from "@prisma/client";
import { logger } from "@/lib/logger";
import { notify } from "@/lib/notifications/enqueue";
import { accountDeletedEmail, verifyReminderEmail } from "@/lib/notifications/events";
import { packVerifySecret } from "@/lib/notifications/verifySecret";
import { issueCode } from "@/lib/emailCode";
import { issueOwnerLoginToken } from "@/lib/ownerLogin";
import { isUndeliverableEmail } from "@/lib/deliverability";
import { audit } from "@/lib/audit";
import { RESTORE_DAYS, VERIFY_DAYS, restorableUntil, verifyByFrom } from "@/lib/verifyDeadline";
import { purgeUnverifiedAccount } from "@/lib/accountPurge";

const DAY_MS = 86_400_000;
export const PRODUCTION_APP_URL = "https://calvy.io";
/** Reminder n is due this many days after the start of the window (verifyBy - 7 days). */
export const VERIFY_REMINDER_DAYS = [3, 6] as const;
/** One cadence per account: no owner reminder within this long of the previous one. */
export const OWNER_REMINDER_GAP_MS = 24 * 3_600_000;
export const REMINDER_CODE_TTL_MS = 3 * DAY_MS;
/** Safety valves: a run that would soft- or hard-delete more than this refuses and logs an error instead (a bug, not real expiries). */
export const MAX_SOFT_DELETES_PER_RUN = 25;
export const MAX_HARD_DELETES_PER_RUN = 10;
const BATCH = 100;

/**
 * Only on production: NEXT_PUBLIC_APP_URL is https://calvy.io AND not a Vercel deployment. Vercel (calvy-v2.vercel.app) is staging on the
 * same database and runs the same cron; every Vercel deployment has VERCEL set, production on Coolify never does. Anything else
 * (staging, preview, localhost, unset) never reminds or deletes.
 */
export const verifyExpiryEnabled = (appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL, onVercel: string | undefined = process.env.VERCEL): boolean =>
  !onVercel && (appUrl ?? "").trim().replace(/\/+$/, "") === PRODUCTION_APP_URL;

/** Unverified owner accounts: not a Calvy admin, not a team member. */
export const UNVERIFIED_OWNER = { emailVerified: null, isSuperAdmin: false, teamMember: { is: null } } as const;

/** Pure: which verification reminder (1 = day 3, 2 = day 6) is due now, or null. Overdue ones collapse into the latest (never a burst). */
export function verifyReminderDue(u: { verifyBy: Date; verifyRemindersSent: number }, now: Date): 1 | 2 | null {
  const t = now.getTime(), end = u.verifyBy.getTime();
  if (t >= end) return null; // deletion time, not reminder time
  const start = end - VERIFY_DAYS * DAY_MS;
  const target = t >= start + VERIFY_REMINDER_DAYS[1] * DAY_MS ? 2 : t >= start + VERIFY_REMINDER_DAYS[0] * DAY_MS ? 1 : 0;
  return target > u.verifyRemindersSent ? (target as 1 | 2) : null;
}

/** Pure: did this account get an owner reminder too recently (one cadence per account)? */
export const ownerReminderTooSoon = (last: Date | null | undefined, now: Date): boolean => !!last && now.getTime() - last.getTime() < OWNER_REMINDER_GAP_MS;

/** "Monday, 14 December 2026" (UTC; the deadline is a moment, the date is what the owner needs). */
export const longDate = (d: Date): string => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export type VerifyExpiryResult =
  | { skipped: "not production" }
  | { started: number; reminded: number; reminderSkippedUndeliverable: number; softDeleted: number; hardDeleted: number; refused: string[] };

export async function runVerifyExpiry(db: PrismaClient, now = new Date()): Promise<VerifyExpiryResult> {
  if (!verifyExpiryEnabled()) return { skipped: "not production" };
  const refused: string[] = [];

  // 1. Start the clock for owners from before the rule (day 0 = the first run).
  const started = (await db.user.updateMany({ where: { ...UNVERIFIED_OWNER, disabledAt: null, verifyBy: null }, data: { verifyBy: verifyByFrom(now), verifyRemindersSent: 0 } })).count;

  // 2. Day 3 / day 6 reminders.
  let reminded = 0, reminderSkippedUndeliverable = 0;
  const due = await db.user.findMany({
    where: { ...UNVERIFIED_OWNER, disabledAt: null, verifyBy: { gt: now }, verifyRemindersSent: { lt: VERIFY_REMINDER_DAYS.length } },
    select: { id: true, name: true, email: true, verifyBy: true, verifyRemindersSent: true, lastOwnerReminderAt: true, business: { select: { name: true, onboardingCompletedAt: true, onboardingStep: true } } },
    orderBy: { verifyBy: "asc" }, take: BATCH,
  });
  for (const u of due) {
    if (!u.verifyBy) continue;
    const n = verifyReminderDue({ verifyBy: u.verifyBy, verifyRemindersSent: u.verifyRemindersSent }, now);
    if (!n || ownerReminderTooSoon(u.lastOwnerReminderAt, now)) continue;
    try {
      // Claim first (conditional on what we read), so two runs cannot both send reminder n.
      const claimed = await db.user.updateMany({ where: { id: u.id, emailVerified: null, disabledAt: null, verifyRemindersSent: u.verifyRemindersSent }, data: { verifyRemindersSent: n, lastOwnerReminderAt: now } });
      if (claimed.count !== 1) continue;
      if (isUndeliverableEmail(u.email)) { reminderSkippedUndeliverable++; logger.info("[verify-expiry] reminder skipped: undeliverable address", { userId: u.id, n }); continue; }
      const { code } = await issueCode(db, u.id, now, REMINDER_CODE_TTL_MS);
      const token = await issueOwnerLoginToken(db, u.id, "resume", u.business?.onboardingStep ?? null, now);
      const base = (process.env.NEXT_PUBLIC_APP_URL ?? PRODUCTION_APP_URL).replace(/\/+$/, "");
      await notify(verifyReminderEmail({
        userId: u.id, to: u.email, name: u.name, businessName: u.business?.name ?? null, n, verifyBy: u.verifyBy, deleteOnLabel: longDate(u.verifyBy),
        finishSetup: !u.business?.onboardingCompletedAt, secret: packVerifySecret(code, `${base}/auth/magic?token=${token}`),
      }));
      reminded++;
    } catch (err) {
      logger.error("[verify-expiry] reminder not queued", { err, userId: u.id, n });
    }
  }

  // 3. Day 7: soft-delete.
  let softDeleted = 0;
  const expired = await db.user.findMany({
    where: { ...UNVERIFIED_OWNER, disabledAt: null, verifyBy: { lte: now } },
    select: { id: true, name: true, email: true, business: { select: { id: true, name: true } } },
    orderBy: { verifyBy: "asc" }, take: MAX_SOFT_DELETES_PER_RUN + 1,
  });
  if (expired.length > MAX_SOFT_DELETES_PER_RUN) {
    refused.push(`soft-delete: more than ${MAX_SOFT_DELETES_PER_RUN} accounts expired at once`);
    logger.error("[verify-expiry] refusing to soft-delete: too many at once", { count: expired.length, max: MAX_SOFT_DELETES_PER_RUN });
  } else {
    for (const u of expired) {
      try {
        const done = await db.$transaction(async (tx) => {
          const r = await tx.user.updateMany({ where: { id: u.id, emailVerified: null, disabledAt: null, verifyBy: { lte: now } }, data: { disabledAt: now } });
          if (r.count !== 1) return false;
          await tx.business.updateMany({ where: { ownerId: u.id, deletedAt: null }, data: { deletedAt: now, deletedReason: "not_verified" } });
          // Staff of that business lose access to it (they see /business-deleted); their own login keeps working. Restore clears this.
          await tx.teamMember.updateMany({ where: { business: { ownerId: u.id }, suspendedAt: null }, data: { suspendedAt: now } });
          // Nothing left that could sign them in or verify them; their sessions end on the next request (lib/auth.ts jwt).
          await tx.ownerLoginToken.deleteMany({ where: { userId: u.id } });
          await tx.emailVerifyCode.deleteMany({ where: { userId: u.id } });
          return true;
        });
        if (!done) continue;
        softDeleted++;
        if (u.business) await audit({ businessId: u.business.id, actorId: "system", action: "account.deleted_unverified", detail: { restorableUntil: restorableUntil(now).toISOString() } });
        logger.info("[verify-expiry] soft-deleted", { userId: u.id, businessId: u.business?.id ?? null });
        if (isUndeliverableEmail(u.email)) { logger.info("[verify-expiry] deletion email skipped: undeliverable address", { userId: u.id }); continue; }
        await notify(accountDeletedEmail({ userId: u.id, to: u.email, name: u.name, businessName: u.business?.name ?? null, deletedAt: now, restoreUntilLabel: longDate(restorableUntil(now)) }));
      } catch (err) {
        logger.error("[verify-expiry] soft-delete failed", { err, userId: u.id });
      }
    }
  }

  // 4. Day 37: hard-delete.
  let hardDeleted = 0;
  const purgeable = await db.user.findMany({
    where: { emailVerified: null, isSuperAdmin: false, disabledAt: { lte: new Date(now.getTime() - RESTORE_DAYS * DAY_MS) } },
    select: { id: true }, orderBy: { disabledAt: "asc" }, take: MAX_HARD_DELETES_PER_RUN + 1,
  });
  if (purgeable.length > MAX_HARD_DELETES_PER_RUN) {
    refused.push(`hard-delete: more than ${MAX_HARD_DELETES_PER_RUN} accounts due at once`);
    logger.error("[verify-expiry] refusing to hard-delete: too many at once", { count: purgeable.length, max: MAX_HARD_DELETES_PER_RUN });
  } else {
    for (const { id } of purgeable) {
      try {
        const r = await purgeUnverifiedAccount(db, id, now);
        if (r.purged) { hardDeleted++; logger.info("[verify-expiry] hard-deleted", { userId: id, businessId: r.businessId, slugFreed: r.slug, staffUsersDeleted: r.staffUsersDeleted }); }
        else logger.info("[verify-expiry] hard-delete skipped", { userId: id, reason: r.reason });
      } catch (err) {
        logger.error("[verify-expiry] hard-delete failed", { err, userId: id });
      }
    }
  }

  return { started, reminded, reminderSkippedUndeliverable, softDeleted, hardDeleted, refused };
}
