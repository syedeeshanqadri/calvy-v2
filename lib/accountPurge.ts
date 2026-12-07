// Hard delete of an owner account that was soft-deleted for not verifying its email (lib/verifyExpiry.ts, day 37). The same table list as
// the owner-approved manual deletions (docs/server-changes.md, 2026-12-07): the business and everything that cascades from it, the user and
// its tokens/codes/devices, the outbox and email log rows addressed to them, opt-outs, WhatsApp setup, duplicate reports, verification tokens.
// NOT touched: AuditLog and AdminAuditLog (append-only). The sign-up lead is anonymised, not deleted: source, dates and outcome stay for stats.
// Deleting the business frees its slug. Its staff memberships go with it, and a staff login that owns no business of its own is deleted
// by the same rule as the owner (its user row, tokens, outbox and email log rows); a staff member who owns a business keeps their account.
import type { PrismaClient } from "@prisma/client";
import { RESTORE_DAYS } from "@/lib/verifyDeadline";

const DAY_MS = 86_400_000;

export type PurgeResult = { purged: false; reason: string } | { purged: true; businessId: string | null; slug: string | null; staffUsersDeleted: number };

/** Pure: may this user be hard-deleted now? Only an unverified, non-admin account soft-deleted at least RESTORE_DAYS ago. */
export function purgeAllowed(u: { emailVerified: Date | null; disabledAt: Date | null; isSuperAdmin: boolean } | null, now: Date): string | null {
  if (!u) return "user gone";
  if (u.isSuperAdmin) return "super admin";
  if (u.emailVerified) return "verified";
  if (!u.disabledAt) return "not soft-deleted";
  if (now.getTime() - u.disabledAt.getTime() < RESTORE_DAYS * DAY_MS) return "still restorable";
  return null;
}

export async function purgeUnverifiedAccount(db: PrismaClient, userId: string, now = new Date()): Promise<PurgeResult> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, emailVerified: true, disabledAt: true, isSuperAdmin: true, business: { select: { id: true, slug: true } } },
  });
  const refused = purgeAllowed(user, now);
  if (refused || !user) return { purged: false, reason: refused ?? "user gone" };
  const email = user.email.toLowerCase();
  const bid = user.business?.id ?? null;

  let staffOnly: { id: string; email: string }[] = [];
  await db.$transaction(async (tx) => {
    // Re-check inside the transaction: a restore between the read and here wins.
    const still = await tx.user.findFirst({ where: { id: user.id, emailVerified: null, disabledAt: { not: null } }, select: { id: true } });
    if (!still) throw new PurgeAborted();

    await tx.notificationOutbox.deleteMany({ where: { OR: [...(bid ? [{ businessId: bid }] : []), { recipient: { equals: email, mode: "insensitive" } }] } });
    await tx.emailLog.deleteMany({ where: { OR: [...(bid ? [{ businessId: bid }] : []), { to: { equals: email, mode: "insensitive" } }] } });
    await tx.verificationToken.deleteMany({ where: { email: { equals: email, mode: "insensitive" } } });
    await tx.emailDuplicateReport.deleteMany({ where: { OR: [...(bid ? [{ businessId: bid }] : []), { normalizedEmail: email }] } });

    const lead = await tx.lead.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (lead) {
      await tx.lead.update({
        where: { id: lead.id },
        data: { userId: null, name: "Deleted account", email: `deleted+${lead.id}@deleted.invalid`, phone: null, message: null, notes: "[auto] Account deleted: email not verified in time", businessType: null },
      });
    }

    if (bid) {
      await tx.notificationOptOut.deleteMany({ where: { businessId: bid } });
      await tx.whatsAppConfig.deleteMany({ where: { businessId: bid } });
      await tx.whatsAppTemplate.deleteMany({ where: { businessId: bid } });
      await tx.whatsAppOptOut.deleteMany({ where: { businessId: bid } });
      await tx.adminSession.updateMany({ where: { viewAsBusinessId: bid }, data: { viewAsBusinessId: null } });
      // Staff logins of this business that own no business themselves (TeamMember is one per user, so this was their only business).
      const staff = await tx.teamMember.findMany({ where: { businessId: bid, userId: { not: null } }, select: { user: { select: { id: true, email: true, isSuperAdmin: true, business: { select: { id: true } } } } } });
      staffOnly = staff.map((m) => m.user).filter((x): x is NonNullable<typeof x> => !!x && !x.business && !x.isSuperAdmin);
      await tx.teamMember.deleteMany({ where: { businessId: bid } });
      // Appointment -> Client / Service are ON DELETE RESTRICT: remove appointments first, then the business cascades to the rest.
      await tx.appointment.deleteMany({ where: { businessId: bid } });
      await tx.business.delete({ where: { id: bid } });
    }
    await tx.user.delete({ where: { id: user.id } }); // cascades to tokens, codes, push devices and preferences
    for (const s of staffOnly) {
      const e = s.email.toLowerCase();
      await tx.notificationOutbox.deleteMany({ where: { recipient: { equals: e, mode: "insensitive" } } });
      await tx.emailLog.deleteMany({ where: { to: { equals: e, mode: "insensitive" } } });
      await tx.verificationToken.deleteMany({ where: { email: { equals: e, mode: "insensitive" } } });
      await tx.user.delete({ where: { id: s.id } });
    }
  }, { timeout: 30_000 }).catch((err) => { if (!(err instanceof PurgeAborted)) throw err; return "aborted"; });

  const gone = await db.user.findUnique({ where: { id: user.id }, select: { id: true } });
  if (gone) return { purged: false, reason: "restored meanwhile" };
  return { purged: true, businessId: bid, slug: user.business?.slug ?? null, staffUsersDeleted: staffOnly.length };
}

class PurgeAborted extends Error {}
