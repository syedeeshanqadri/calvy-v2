import { cache, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { isHeldOffline } from "@/lib/botCheck";

/**
 * Unknown business -> a real HTTP 404 (with the not-found page's noindex), on a subdomain (slug.calvy.io, rewritten to /slug by proxy.ts) and on a path
 * (/slug). The check lives here, in the layout, on purpose: this segment's loading.tsx streams the page, and a notFound() thrown INSIDE the page
 * arrives after the 200 status was already sent (a soft 404 that search engines index). A layout sits above that loading boundary, so notFound()
 * here is thrown before anything is flushed. Static routes (/login, /dashboard, /api/..., /pricing ...) never reach this segment.
 */
export const tenantExists = cache(async (slug: string): Promise<boolean> => {
  // A business whose owner signed up through the bot-check fallback is not published until the owner verifies their email (a real 404 until then).
  // Decided in code, not with a NOT filter: NOT { botCheck: "fallback", ... } is NULL in SQL for an owner whose botCheck is NULL, which hid every
  // unverified owner without a bot-check mark (Google, older accounts, sign-ups without Turnstile keys) behind a 404.
  const row = await prisma.business.findUnique({ where: { slug }, select: { owner: { select: { botCheck: true, emailVerified: true } } } });
  return !!row && !isHeldOffline(row.owner);
});

export default async function TenantLayout(props: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  // A slug is only lowercase letters, digits and hyphens (lib/slugs.ts), so anything with a dot is a file name (favicon.ico, apple-touch-icon.png ...),
  // never a business: answer 404 without a database lookup. Real root files live in app/ or public/ and are served before this segment.
  if (slug.includes(".") || !(await tenantExists(slug))) notFound();
  return props.children;
}
