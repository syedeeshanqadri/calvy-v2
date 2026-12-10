// What the dashboard shows for "Plan & billing": the current plan as a badge, whether this account can open it, and why not when it cannot.
// Pure and client-safe. Only the owner manages the plan (lib/permissions.ts keeps billing out of the team permissions on purpose), so a team member
// sees the entry too, greyed out with the reason, instead of wondering where billing went. The pages and routes still enforce access themselves.
import { normalizePlanId } from "@/lib/plans";

export interface BillingNav {
  /** "Free", "Pro" or "Business". */
  badge: string;
  isFree: boolean;
  /** This account can open /dashboard/billing. */
  available: boolean;
  /** Shown instead of hiding the entry when `available` is false. */
  reason: string | null;
}

const BADGE = { free: "Free", professional: "Pro", business: "Business" } as const;
export const STAFF_BILLING_REASON = "Only the account owner can manage the plan and billing. Ask the owner.";
export const VIEW_AS_BILLING_REASON = "Billing is not available while viewing as a business.";

export function billingNav(i: { plan: string | null | undefined; isOwner: boolean; viewingAs?: boolean }): BillingNav {
  const id = normalizePlanId(i.plan);
  const base = { badge: BADGE[id as keyof typeof BADGE] ?? "Free", isFree: id === "free" };
  if (!i.isOwner) return { ...base, available: false, reason: STAFF_BILLING_REASON };
  if (i.viewingAs) return { ...base, available: false, reason: VIEW_AS_BILLING_REASON };
  return { ...base, available: true, reason: null };
}
