import { headers } from "next/headers";
import { SITE_URL, isVercelHost } from "@/lib/site";
import type { MetadataRoute } from "next";

const APP_URL = SITE_URL;

export default async function robots(): Promise<MetadataRoute.Robots> {
  // Staging and previews (*.vercel.app) use the production database: disallow everything so they are never indexed as a duplicate site.
  const host = (await headers()).get("host");
  if (isVercelHost(host)) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/dashboard/", "/admin/", "/api/", "/crm/", "/onboarding", "/account/"],
    },
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}
