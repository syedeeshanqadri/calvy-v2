import { revalidateTag, unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { PUBLIC_SITE_SELECT, isPubliclyLive } from "@/lib/publicSite";

// The sitemap's database part, read at request time (never at `next build`, where the Docker build only has a dummy database) and cached for
// an hour under one tag. A site going live, being suspended or unsuspended, or changing its content (services decide whether it is listed)
// invalidates the tag, so the next /sitemap.xml request is fresh.

export const SITEMAP_TAG = "sitemap";
export const SITEMAP_REVALIDATE_S = 3600;

export type SitemapData = { posts: { slug: string; updatedAt: string }[]; businesses: { slug: string; updatedAt: string }[] };

/** Uncached read. Businesses: at least one active service (a real, set-up page) and live (lib/publicSite.ts: finished, owner verified, not suspended or deleted). */
export async function readSitemapData(): Promise<SitemapData> {
  const [posts, rows] = await Promise.all([
    prisma.post.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }),
    prisma.business.findMany({ where: { services: { some: { isActive: true } } }, select: { slug: true, updatedAt: true, ...PUBLIC_SITE_SELECT } }),
  ]);
  return {
    // ISO strings: the cache stores JSON, so Dates would come back as strings anyway.
    posts: posts.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt.toISOString() })),
    businesses: rows.filter(isPubliclyLive).map((b) => ({ slug: b.slug, updatedAt: b.updatedAt.toISOString() })),
  };
}

/** Cached for an hour and tagged; a thrown error (database down) is not cached, so the next request tries again. */
export const getSitemapData = unstable_cache(readSitemapData, ["sitemap-data-v1"], { revalidate: SITEMAP_REVALIDATE_S, tags: [SITEMAP_TAG] });

/** Make the next /sitemap.xml request read the database again. Safe anywhere on the server; never throws. */
export function invalidateSitemap(): void {
  try {
    revalidateTag(SITEMAP_TAG, { expire: 0 }); // no stale copy: the next request is fresh
  } catch {
    // Outside a request (a script, a unit test): nothing is cached there to drop.
  }
}
