import { prisma } from "@/lib/prisma";
import { PUBLIC_SITE_SELECT, publicSiteState, type PublicSiteState } from "@/lib/publicSite";

/** A business's public-site state, loaded from the database (server only). Null when the business does not exist. */
export async function publicSiteStatusFor(businessId: string): Promise<{ state: PublicSiteState; live: boolean; slug: string; name: string; ownerEmail: string; verifyBy: Date | null } | null> {
  const b = await prisma.business.findUnique({
    where: { id: businessId },
    select: { slug: true, name: true, ...PUBLIC_SITE_SELECT, owner: { select: { ...PUBLIC_SITE_SELECT.owner.select, email: true, verifyBy: true } } },
  });
  if (!b) return null;
  const state = publicSiteState(b);
  return { state, live: state === "live", slug: b.slug, name: b.name, ownerEmail: b.owner?.email ?? "", verifyBy: b.owner?.verifyBy ?? null };
}
