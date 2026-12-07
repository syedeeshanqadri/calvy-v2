import { cache, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { PUBLIC_SITE_SELECT, visitorOutcome } from "@/lib/publicSite";

/**
 * Unknown business -> a real HTTP 404 (with the not-found page's noindex), on a subdomain (slug.calvy.io, rewritten to /slug by proxy.ts) and on a path
 * (/slug). The check lives here, in the layout, on purpose: this segment's loading.tsx streams the page, and a notFound() thrown INSIDE the page
 * arrives after the 200 status was already sent (a soft 404 that search engines index). A layout sits above that loading boundary, so notFound()
 * here is thrown before anything is flushed. Static routes (/login, /dashboard, /api/..., /pricing ...) never reach this segment.
 */
export const tenantExists = cache(async (slug: string): Promise<boolean> => {
  // The one rule for "is this site public" (lib/publicSite.ts). A held site (bot-check fallback sign-up, email not verified yet) is a real 404;
  // a suspended one renders its "unavailable" page from the page itself.
  const row = await prisma.business.findUnique({ where: { slug }, select: PUBLIC_SITE_SELECT });
  return visitorOutcome(row) !== "not-found";
});

export default async function TenantLayout(props: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  // A slug is only lowercase letters, digits and hyphens (lib/slugs.ts), so anything with a dot is a file name (favicon.ico, apple-touch-icon.png ...),
  // never a business: answer 404 without a database lookup. Real root files live in app/ or public/ and are served before this segment.
  if (slug.includes(".") || !(await tenantExists(slug))) notFound();
  return props.children;
}
