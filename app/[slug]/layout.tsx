import { cache, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/requestCache";
import type { Metadata } from "next";
import { PUBLIC_SITE_SELECT, liveButHiddenFromSearch, publicSiteState, visitorOutcome } from "@/lib/publicSite";
import { PreviewBar } from "./PreviewBar";

/**
 * Unknown business -> a real HTTP 404 (with the not-found page's noindex), on a subdomain (slug.calvy.io, rewritten to /slug by proxy.ts) and on a path
 * (/slug). The check lives here, in the layout, on purpose: this segment's loading.tsx streams the page, and a notFound() thrown INSIDE the page
 * arrives after the 200 status was already sent (a soft 404 that search engines index). A layout sits above that loading boundary, so notFound()
 * here is thrown before anything is flushed. Static routes (/login, /dashboard, /api/..., /pricing ...) never reach this segment.
 */
export const tenantRow = cache(async (slug: string) =>
  prisma.business.findUnique({ where: { slug }, select: { ownerId: true, ...PUBLIC_SITE_SELECT } }));


/** A live site whose owner has not verified their email is visible but not indexed (lib/publicSite.ts isIndexable); proxy.ts adds X-Robots-Tag. */
export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await props.params;
  if (slug.includes(".")) return {};
  const row = await tenantRow(slug).catch(() => null);
  return row && liveButHiddenFromSearch(row) ? { robots: { index: false, follow: false } } : {};
}

/** The signed-in owner of a site that is not public yet sees it, with a preview bar, instead of the 404. Nobody else does (not team members, not customers). */
async function ownerPreview(ownerId: string): Promise<boolean> {
  const session = await getSession().catch(() => null);
  return !!session?.user?.id && session.user.kind !== "customer" && session.user.id === ownerId;
}

export default async function TenantLayout(props: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  // A slug is only lowercase letters, digits and hyphens (lib/slugs.ts), so anything with a dot is a file name (favicon.ico, apple-touch-icon.png ...),
  // never a business: answer 404 without a database lookup. Real root files live in app/ or public/ and are served before this segment.
  if (slug.includes(".")) notFound();
  const row = await tenantRow(slug);
  if (visitorOutcome(row) !== "not-found") return props.children;
  // Not public: the owner previews it (signed in, on calvy.io/<slug>, see lib/primaryAddress.ts); everyone else gets the 404.
  if (!row || !(await ownerPreview(row.ownerId))) notFound();
  return (
    <>
      <PreviewBar state={publicSiteState(row)} />
      {props.children}
    </>
  );
}
