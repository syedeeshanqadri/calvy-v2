// The "final step: activate your plan" mode of the Billing page. An owner who picked Pro or Business in onboarding is sent to Billing with ?from=onboarding,
// and a short-lived cookie remembers it, because Cashfree returns to /dashboard/billing?subscription_id=... without our query. Client-safe: no server imports.
export const ONBOARDING_UPGRADE_COOKIE = "calvy_ob_upgrade";
export const ONBOARDING_UPGRADE_MAX_AGE_S = 2 * 3600;

/** Is this Billing visit part of onboarding? The query flag, or the cookie set when the wizard handed over. */
export function inOnboardingUpgrade(query: string | null | undefined, cookie: string | null | undefined): boolean {
  return query === "onboarding" || cookie === "1";
}

export const PAYMENTS_BEING_SET_UP = "Online plan payments are being set up. You can continue on Free now and upgrade as soon as they are ready.";
