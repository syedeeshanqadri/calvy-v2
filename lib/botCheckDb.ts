import { isHeldOffline } from "@/lib/botCheck";
import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

/** The delivery-log reason shown for a customer message that was not sent because the owner has not verified their email. */
export const HELD_OFFLINE_REASON = "owner email not verified";

/** Of these businesses, the ones whose owner signed up through the bot-check fallback and has not verified their email yet. */
export async function heldOfflineBusinessIds(db: Db, businessIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(businessIds)];
  if (!ids.length) return new Set();
  const rows = await db.business.findMany({
    where: { id: { in: ids }, owner: { botCheck: "fallback", emailVerified: null } },
    select: { id: true, owner: { select: { botCheck: true, emailVerified: true } } },
  });
  return new Set(rows.filter((r) => isHeldOffline(r.owner)).map((r) => r.id));
}
