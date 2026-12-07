import { PUBLIC_SITE_SELECT, isIndexable } from "@/lib/publicSite";

// X-Robots-Tag for tenant pages (proxy.ts). A page cannot set response headers, so the proxy asks here, with the same rule as the page's own
// meta and the sitemap (lib/publicSite.ts isIndexable). Cached per slug for a short while so a burst of page loads is one read; after an owner
// verifies, the header is gone within SEARCH_CACHE_MS (the page's meta and the sitemap change at once).

export const SEARCH_CACHE_MS = 60_000;
const cache = new Map<string, { noindex: boolean; at: number }>();

/** True when the tenant site at this slug must carry noindex (not indexable: unverified owner, or not public at all). Fails open (false) on a database error: the page's meta still says noindex. */
export async function tenantNoindex(slug: string, now = Date.now()): Promise<boolean> {
  const hit = cache.get(slug);
  if (hit && now - hit.at < SEARCH_CACHE_MS) return hit.noindex;
  try {
    const { prisma } = await import("@/lib/prisma"); // lazily: the proxy loads the database client only for tenant pages
    const row = await prisma.business.findUnique({ where: { slug }, select: PUBLIC_SITE_SELECT });
    const noindex = !row || !isIndexable(row);
    if (cache.size > 5000) cache.clear();
    cache.set(slug, { noindex, at: now });
    return noindex;
  } catch {
    return false;
  }
}

/** Tests only. */
export const clearSearchCache = () => cache.clear();
