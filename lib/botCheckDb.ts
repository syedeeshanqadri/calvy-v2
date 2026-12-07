import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

/** The delivery-log reason shown for a customer message that was not sent because the owner has not verified their email. */
export const HELD_OFFLINE_REASON = "owner email not verified";

/**
 * Of these businesses, the ones whose owner has not verified their email yet (any sign-up path). Their site is not public (lib/publicSite.ts),
 * and nothing is sent to their customers (email or WhatsApp) until they verify: lib/notifications/enqueue.ts records those as skipped.
 */
export async function heldOfflineBusinessIds(db: Db, businessIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(businessIds)];
  if (!ids.length) return new Set();
  const rows = await db.business.findMany({ where: { id: { in: ids }, owner: { emailVerified: null } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}
