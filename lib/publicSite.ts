// ONE source of truth for "is this business's website public right now?". The tenant segment (app/[slug]) decides what visitors get from it,
// and every screen that tells the owner the site is live ("You're live", the dashboard share card, the verify banner, the "is live" email,
// the sitemap) asks the same function, so the owner is never told "live" while visitors get a 404 (tests/public-site-state.test.ts).
// Client-safe: no server imports.
import { isHeldOffline } from "@/lib/botCheck";

/**
 * - "live": public.
 * - "held": a bot-check fallback sign-up whose email is not verified yet. Visitors get a real 404; the owner sees "Almost live" and the code box.
 * - "suspended": paused by Calvy. Visitors see the "temporarily unavailable" page; nothing is bookable.
 * There is no separate publish switch: a site is public from the moment its business exists (even before onboarding finishes).
 */
export type PublicSiteState = "live" | "held" | "suspended";

export type PublicSiteInput = {
  suspendedAt?: Date | string | null;
  owner: { botCheck?: string | null; emailVerified?: Date | string | null } | null;
};

/** The Prisma `select` that carries everything publicSiteState needs. */
export const PUBLIC_SITE_SELECT = {
  suspendedAt: true,
  owner: { select: { botCheck: true, emailVerified: true } },
} as const;

/** Held wins over suspended: a held site must not be visible at all, while a suspended one shows its "unavailable" page. */
export function publicSiteState(b: PublicSiteInput): PublicSiteState {
  if (isHeldOffline(b.owner)) return "held";
  if (b.suspendedAt) return "suspended";
  return "live";
}

export const isPubliclyLive = (b: PublicSiteInput): boolean => publicSiteState(b) === "live";

/** What a visitor of the site gets in each state: the tenant layout and pages act on exactly this. */
export type VisitorOutcome = "site" | "not-found" | "unavailable";
export function visitorOutcome(b: PublicSiteInput | null): VisitorOutcome {
  if (!b) return "not-found";
  const s = publicSiteState(b);
  return s === "held" ? "not-found" : s === "suspended" ? "unavailable" : "site";
}
