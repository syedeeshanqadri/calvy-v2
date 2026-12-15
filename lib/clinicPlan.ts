// India clinic plan rules (pure). Only a business in India with the Clinic pack gets these; every other business is untouched.
import { regionOf } from "@/lib/payments/region";
import type { PlanLimits } from "@/lib/planData";

export type LoginRole = "DOCTOR" | "RECEPTION";

export interface ClinicFacts { currency?: string | null; country?: string | null; packId?: string | null }

/** An Indian business running the Clinic pack. */
export const isIndiaClinic = (b: ClinicFacts): boolean => b.packId === "CLINIC" && regionOf(b) === "IN";

/**
 * Calvy's fee per online booking, in paise, for this business. The plan's own fee wins (Free = 1000); otherwise an India clinic pays the
 * plan's clinic fee (Premium = 1000) so it also uses Calvy's Razorpay and never its own gateway. Anyone else: the plan's fee unchanged.
 */
export function effectiveFeeMinorIN(limits: Pick<PlanLimits, "platformFeeMinorIN" | "clinicPlatformFeeMinorIN">, b: ClinicFacts): number {
  if (limits.platformFeeMinorIN > 0) return limits.platformFeeMinorIN;
  return isIndiaClinic(b) ? Math.max(0, limits.clinicPlatformFeeMinorIN) : 0;
}

/** Login cap for a role on this plan: -1 unlimited, 0 none. */
export const loginCap = (limits: Pick<PlanLimits, "maxDoctorLogins" | "maxReceptionLogins">, role: LoginRole): number =>
  role === "DOCTOR" ? limits.maxDoctorLogins : limits.maxReceptionLogins;

/** The error for adding one more login of this role when `used` exist, or null when allowed. */
export function loginRoleDenial(limits: Pick<PlanLimits, "maxDoctorLogins" | "maxReceptionLogins">, role: LoginRole, used: number): { code: "FEATURE_LOCKED" | "LIMIT_REACHED"; error: string; limit: number } | null {
  const cap = loginCap(limits, role);
  if (cap === -1 || used < cap) return null;
  const noun = role === "DOCTOR" ? "doctor" : "reception";
  return cap === 0
    ? { code: "FEATURE_LOCKED", limit: 0, error: `${noun[0].toUpperCase()}${noun.slice(1)} logins are not available on your plan.` }
    : { code: "LIMIT_REACHED", limit: cap, error: `Your plan allows ${cap} ${noun} login${cap === 1 ? "" : "s"}. Upgrade to add more.` };
}

/** Free India clinics that run on tokens open on the Queue screen instead of the general dashboard. */
export function landsOnQueue(b: ClinicFacts & { bookingMode?: string | null; plan?: string | null }): boolean {
  return isIndiaClinic(b) && b.bookingMode === "TOKEN" && (b.plan ?? "free") === "free";
}
