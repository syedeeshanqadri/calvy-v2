// ONE source of truth for "is this business's website public right now?". The tenant segment (app/[slug]) decides what visitors get from it,
// and every screen that tells the owner the site is live ("You're live", the dashboard share card and banners, the "is live" email, the sitemap,
// the booking APIs, the X-Robots-Tag) asks the same function, so the owner is never told "live" while visitors get a 404
// (tests/public-site-state.test.ts). Client-safe: no server imports.

/**
 * A site is public only when ALL of these hold: onboarding finished, the owner's email verified (every sign-up path; Google sign-ups arrive
 * verified), not suspended, not deleted. Live therefore implies verified, so every live site is also indexable.
 * - "live": public and indexed.
 * - "deleted": soft-deleted (not verified in time, or by Calvy). A 404 for everyone, the owner included (their sessions are ended).
 * - "unverified": the owner's email is not verified yet. Visitors get a real 404; the signed-in owner gets a preview and the code box.
 * - "unpublished": onboarding is not finished. Visitors get a real 404; the owner sees "Your site goes public when you finish setup".
 * - "suspended": paused by Calvy. Visitors see the "temporarily unavailable" page; nothing is bookable.
 * Precedence: deleted, unverified, unpublished, suspended. Finishing onboarding and verifying are the only publish steps: whichever comes last
 * publishes (lib/siteLiveEmail.ts sends the "is live" email and refreshes the sitemap).
 */
export type PublicSiteState = "live" | "deleted" | "unverified" | "unpublished" | "suspended";

/** States in which visitors get a 404 and the signed-in owner gets a preview instead (app/[slug]/layout.tsx). A deleted site has no preview. */
export const NOT_PUBLIC_STATES: readonly PublicSiteState[] = ["unverified", "unpublished"];

export type PublicSiteInput = {
  /** Required on purpose: a query that forgets to select it must not compile (null means "not finished"). */
  onboardingCompletedAt: Date | string | null;
  suspendedAt?: Date | string | null;
  deletedAt?: Date | string | null;
  owner: { emailVerified?: Date | string | null } | null;
};

/** The Prisma `select` that carries everything publicSiteState needs. */
export const PUBLIC_SITE_SELECT = {
  onboardingCompletedAt: true,
  suspendedAt: true,
  deletedAt: true,
  owner: { select: { emailVerified: true } },
} as const;

/** Is the owner's email verified? (No owner row counts as not verified.) */
export const ownerVerified = (b: Pick<PublicSiteInput, "owner">): boolean => !!b.owner?.emailVerified;

/** Deleted, then unverified, then unpublished, then suspended (see above). */
export function publicSiteState(b: PublicSiteInput): PublicSiteState {
  if (b.deletedAt) return "deleted";
  if (!ownerVerified(b)) return "unverified";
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
  return s === "suspended" ? "unavailable" : s === "live" ? "site" : "not-found";
}

/** The one line an owner sees, everywhere, while onboarding is not finished. */
export const UNPUBLISHED_LINE = "Your site goes public when you finish setup";

/** The short note under a greyed-out booking link, per state (empty when live). */
export function pendingLinkNote(state: PublicSiteState): string {
  if (state === "unverified") return "goes live after verification";
  if (state === "unpublished") return "goes public when you finish setup";
  if (state === "suspended") return "not public while the account is suspended";
  if (state === "deleted") return "not public: the account was deleted";
  return "";
}

/** The owner's preview bar text, per not-public state. */
export function previewBarNote(state: PublicSiteState): string {
  return state === "unverified" ? "Verify your email to go live" : UNPUBLISHED_LINE;
}

export const DAY_MS = 86_400_000;

/** Whole days left before the deadline, rounded up (0 on the last day or after). */
export function daysLeft(verifyBy: Date | string, now = new Date()): number {
  return Math.max(0, Math.ceil((new Date(verifyBy).getTime() - now.getTime()) / DAY_MS));
}

/**
 * The persistent dashboard banner for an unverified owner. With a deadline it counts down; without one (owners from before the rule, until the
 * expiry job has set it) it makes no deletion claim.
 */
export function unverifiedBannerLine(verifyBy: Date | string | null | undefined, now = new Date()): string {
  if (!verifyBy) return "Verify your email to publish your site";
  const n = daysLeft(verifyBy, now);
  const when = n <= 0 ? "today" : n === 1 ? "in 1 day" : `in ${n} days`;
  return `Verify your email to publish your site — your account will be deleted ${when} if not verified`;
}

export const NOINDEX = "noindex, nofollow";
