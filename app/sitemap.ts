import { SITE_URL, CANONICAL_ROOT_DOMAIN } from "@/lib/site";
import { publicSiteUrl } from "@/lib/siteBase";
import { getSitemapData, type SitemapData } from "@/lib/sitemapData";
import type { MetadataRoute } from "next";
import { HELP_ARTICLES } from "@/lib/helpArticles";
import { FOR_PAGES } from "@/lib/forPages";

const APP_URL = SITE_URL;

// Never prerendered at build: the Docker build has only a dummy database. The data is cached for an hour instead (lib/sitemapData.ts).
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${APP_URL}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${APP_URL}/pricing`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${APP_URL}/in/pricing`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${APP_URL}/blog`, changeFrequency: "daily", priority: 0.8 },
    { url: `${APP_URL}/help`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${APP_URL}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${APP_URL}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${APP_URL}/refund-policy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${APP_URL}/about`, changeFrequency: "yearly", priority: 0.4 },
    { url: `${APP_URL}/contact`, changeFrequency: "yearly", priority: 0.4 },
    { url: `${APP_URL}/service-delivery`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${APP_URL}/data-deletion`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${APP_URL}/cookies`, changeFrequency: "yearly", priority: 0.3 },
    ...FOR_PAGES.map((p) => ({ url: `${APP_URL}/for/${p.slug}`, changeFrequency: "monthly" as const, priority: 0.7 })),
  ];

  // Read at request time (the route is dynamic, so `next build` never runs it against the Docker build's dummy database), cached for an
  // hour and invalidated when a site goes live or is suspended (lib/sitemapData.ts). If the database is down, serve the static routes now
  // and try again on the next request (errors are not cached).
  let data: SitemapData = { posts: [], businesses: [] };
  try {
    data = await getSitemapData();
  } catch {
    // keep the static routes
  }

  const postRoutes: MetadataRoute.Sitemap = data.posts.map((p) => ({
    url: `${APP_URL}/blog/${p.slug}`,
    lastModified: new Date(p.updatedAt),
    changeFrequency: "monthly",
    priority: 0.6,
  }));

  const helpRoutes: MetadataRoute.Sitemap = HELP_ARTICLES.map((a) => ({
    url: `${APP_URL}/help/${a.slug}`,
    changeFrequency: "monthly",
    priority: 0.5,
  }));

  // Public business sites, by their only public address (https://<slug>.calvy.io).
  const businessRoutes: MetadataRoute.Sitemap = data.businesses.map((b) => ({
    url: publicSiteUrl(b.slug, CANONICAL_ROOT_DOMAIN),
    lastModified: new Date(b.updatedAt),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  return [...staticRoutes, ...helpRoutes, ...postRoutes, ...businessRoutes];
}
