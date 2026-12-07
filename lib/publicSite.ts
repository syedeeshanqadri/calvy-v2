// ONE source of truth for "is this business's website public right now?". The tenant segment (app/[slug]) decides what visitors get from it,
// and every screen that tells the owner the site is live ("You're live", the dashboard share card, the verify banner, the "is live" email,
// the sitemap) asks the same function, so the owner is never told "live" while visitors get a 404 (tests/public-site-state.test.ts).
// Client-safe: no server imports.
import { isHeldOffline } from "@/lib/botCheck";

/**
 * - "live": public.
 * - "held": a bot-check fallback sign-up whose email is not verified yet. Visitors get a real 404; the owner sees "Almost live" and the code box.
 * - "unpublished": onboarding is not finished (Business.onboardingCompletedAt is null). Visitors get a real 404; the owner sees "Your site goes
 *   public when you finish setup". Finishing onboarding publishes it (lib/siteLiveEmail.ts sends the "is live" email and refreshes the sitemap).
 * - "suspended": paused by Calvy. Visitors see the "temporarily unavailable" page; nothing is bookable.
 * Precedence: held, then unpublished, then suspended. A site that is held or unpublished must not be visible at all (404), while a suspended
 * one shows its "unavailable" page. Finishing onboarding is the only publish step: there is no separate switch.
 */
export type PublicSiteState = "live" | "held" | "unpublished" | "suspended";

/** States in which visitors get a 404 and the signed-in owner gets a preview instead (app/[slug]/layout.tsx). */
export const NOT_PUBLIC_STATES: readonly PublicSiteState[] = ["held", "unpublished"];

export type PublicSiteInput = {
  /** Required on purpose: a query that forgets to select it must not compile (null means "not finished"). */
  onboardingCompletedAt: Date | string | null;
  suspendedAt?: Date | string | null;
  owner: { botCheck?: string | null; emailVerified?: Date | string | null } | null;
};

/** The Prisma `select` that carries everything publicSiteState needs. */
export const PUBLIC_SITE_SELECT = {
  onboardingCompletedAt: true,
  suspendedAt: true,
  owner: { select: { botCheck: true, emailVerified: true } },
} as const;

/** Held wins, then unpublished, then suspended (see above). */
export function publicSiteState(b: PublicSiteInput): PublicSiteState {
  if (isHeldOffline(b.owner)) return "held";
  if (!b.onboardingCompletedAt) return "unpublished";
  if (b.suspendedAt) return "suspended";
  return "live";
}

export const isPubliclyLive = (b: PublicSiteInput): boolean => publicSiteState(b) === "live";

/** What a visitor of the site gets in each state: the tenant layout and pages act on exactly this. */
export type VisitorOutcome = "site" | "not-found" | "unavailable";
export function visitorOutcome(b: PublicSiteInput | null): VisitorOutcome {
  if (!b) return "not-found";
  const s = publicSiteState(b);
  return NOT_PUBLIC_STATES.includes(s) ? "not-found" : s === "suspended" ? "unavailable" : "site";
}

/** The one line an owner sees, everywhere, while onboarding is not finished. */
export const UNPUBLISHED_LINE = "Your site goes public when you finish setup";

/** The short note under a greyed-out booking link, per state (empty when live). */
export function pendingLinkNote(state: PublicSiteState): string {
  if (state === "held") return "goes live after verification";
  if (state === "unpublished") return "goes public when you finish setup";
  if (state === "suspended") return "not public while the account is suspended";
  return "";
}

/**
 * Search visibility, on top of "live" (who can see the site does not change): a live site is indexed only once its owner's email is verified.
 * Until then it is served with noindex (meta + X-Robots-Tag) and left out of the sitemap. Verifying (code, link, Google) makes it indexable;
 * every verify path calls announceSiteLiveIfReady, which refreshes the sitemap.
 */
export const isIndexable = (b: PublicSiteInput): boolean => isPubliclyLive(b) && !!b.owner?.emailVerified;

/** Live but not indexable yet: the one case that gets noindex while visitors still see the site. */
export const liveButHiddenFromSearch = (b: PublicSiteInput): boolean => isPubliclyLive(b) && !isIndexable(b);

/** The dashboard banner for an owner whose email is not verified yet. */
export const UNVERIFIED_BANNER_LINE = "Verify your email to appear on Google and unlock payments & WhatsApp";

export const NOINDEX = "noindex, nofollow";
