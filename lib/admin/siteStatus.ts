// The REAL public state of a business for Calvy admin screens (list Status column, its filter, the detail badge).
// It is publicSiteState() (lib/publicSite.ts), the same function the tenant pages, booking APIs and sitemap use,
// so admin never says "Live" for a site that visitors get a 404 from. Client-safe: no server imports.
import type { Prisma } from "@prisma/client";
import { publicSiteState, type PublicSiteInput, type PublicSiteState } from "@/lib/publicSite";
import { restorableUntil } from "@/lib/verifyDeadline";

export type AdminSiteInput = PublicSiteInput & { owner: { emailVerified?: Date | string | null; verifyBy?: Date | string | null } | null };
export type AdminSiteTone = "green" | "amber" | "grey" | "red";
export type AdminSiteStatus = { state: PublicSiteState; label: string; tone: AdminSiteTone };

const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

export function adminSiteStatus(b: AdminSiteInput): AdminSiteStatus {
  const state = publicSiteState(b);
  switch (state) {
    case "live": return { state, label: "Live", tone: "green" };
    case "unverified": return { state, label: b.owner?.verifyBy ? `Pending verification (expires ${day(b.owner.verifyBy)})` : "Pending verification", tone: "amber" };
    case "unpublished": return { state, label: "Unfinished setup", tone: "grey" };
    case "suspended": return { state, label: "Suspended", tone: "red" };
    case "deleted": return { state, label: `Deleted (restorable until ${day(restorableUntil(b.deletedAt!))})`, tone: "red" };
  }
}

/** The filter options, in the order the select shows them. */
export const SITE_STATE_FILTERS = [
  ["live", "Live"], ["unverified", "Pending verification"], ["unpublished", "Unfinished setup"], ["suspended", "Suspended"], ["deleted", "Deleted"],
] as const satisfies readonly (readonly [PublicSiteState, string])[];

/**
 * The WHERE that selects exactly the businesses whose publicSiteState() is `state`: the same precedence
 * (deleted, unverified, unpublished, suspended, live), written as a query. tests/admin-site-status.test.ts
 * checks every combination against publicSiteState().
 */
export function siteStateWhere(state: PublicSiteState): Prisma.BusinessWhereInput {
  const notDeleted = { deletedAt: null };
  const verified = { owner: { emailVerified: { not: null } } };
  switch (state) {
    case "deleted": return { deletedAt: { not: null } };
    case "unverified": return { ...notDeleted, owner: { emailVerified: null } };
    case "unpublished": return { ...notDeleted, ...verified, onboardingCompletedAt: null };
    case "suspended": return { ...notDeleted, ...verified, onboardingCompletedAt: { not: null }, suspendedAt: { not: null } };
    case "live": return { ...notDeleted, ...verified, onboardingCompletedAt: { not: null }, suspendedAt: null };
  }
}
