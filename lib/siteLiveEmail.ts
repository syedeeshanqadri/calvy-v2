import { invalidateSitemap } from "@/lib/sitemapData";
import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notifications/enqueue";
import { ownerLive } from "@/lib/notifications/business";
import { PUBLIC_SITE_SELECT, isPubliclyLive } from "@/lib/publicSite";
import { logger } from "@/lib/logger";

/**
 * The "<business> is live" email, sent only when the site really is public (lib/publicSite.ts). Finishing onboarding calls it; so does every
 * place that verifies an owner's email, because a held site (bot-check fallback sign-up) goes public at that moment. The outbox key
 * (business.live + business + owner) makes repeat calls harmless: the owner gets it exactly once. Never throws.
 */
export async function announceSiteLiveIfReady(where: { userId: string } | { businessId: string }): Promise<boolean> {
  try {
    const b = await prisma.business.findUnique({
      where: "businessId" in where ? { id: where.businessId } : { ownerId: where.userId },
      select: { id: true, name: true, slug: true, onboardingCompletedAt: true, ...PUBLIC_SITE_SELECT, owner: { select: { ...PUBLIC_SITE_SELECT.owner.select, name: true, email: true } } },
    });
    if (!b?.onboardingCompletedAt || !b.owner || !isPubliclyLive(b)) return false;
    invalidateSitemap(); // the site is public now: list it on the next /sitemap.xml request
    await notify(ownerLive({ businessId: b.id, slug: b.slug, businessName: b.name, ownerName: b.owner.name, ownerEmail: b.owner.email }));
    return true;
  } catch (err) {
    logger.error("[site] business-live email not queued", { err });
    return false;
  }
}
