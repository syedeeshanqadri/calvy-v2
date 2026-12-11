// Go-live check for online payments (pure). Booleans and names only: never a key, secret or customer detail.
export interface HealthInput {
  flagOn: boolean;
  /** The FEATURE_ONLINE_PAYMENTS variable exists at all (even as 0). Optional so older callers keep working. */
  flagSet?: boolean;
  /** The gateway Calvy's booking fee is set to use. */
  gateway: "razorpay" | "cashfree";
  /** The adapter in use: RAZORPAY, CASHFREE, MOCK (no keys, development only) or null (production without keys). */
  provider: string | null;
  /** "production" = live keys (Razorpay rzp_live_, or CASHFREE_ENV=production). */
  keyEnv: "sandbox" | "production";
  /** Razorpay only: without it no webhook can be verified. */
  webhookSecretSet?: boolean;
  appUrl: string;
  cronSecretSet: boolean;
  receiptCompanyDetailsSet: boolean;
  /** "production" for the live deployment; anything else (preview, development) is a test deployment. */
  deployment: "production" | "preview" | "development";
}

export interface HealthResult { ready: boolean; mode: "sandbox" | "production"; problems: string[]; warnings: string[] }

/**
 * `problems` block going live; `warnings` do not. Sandbox is the expected setup on a preview or on localhost, so it is not a
 * problem there; on production it is (real customers could not pay). a gateway can only call https, but locally the return
 * page rechecks the order, so a non-https address is a warning outside production.
 */
export function evaluatePaymentsHealth(i: HealthInput): HealthResult {
  const problems: string[] = [];
  const warnings: string[] = [];
  const live = i.deployment === "production";
  if (!i.flagOn) {
    problems.push(live && i.flagSet === false
      ? "FEATURE_ONLINE_PAYMENTS is MISSING in Production: Basic India bookings confirm with no Rs 10 payment step. Add it (value 1) and redeploy."
      : "FEATURE_ONLINE_PAYMENTS is not on.");
  }
  const razorpay = i.gateway === "razorpay";
  const name = razorpay ? "Razorpay" : "Cashfree";
  const keys = razorpay ? "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET" : "CASHFREE_APP_ID and CASHFREE_SECRET_KEY";
  if (i.provider !== (razorpay ? "RAZORPAY" : "CASHFREE")) problems.push(`${name} is not configured (set ${keys}).`);
  if (live && i.keyEnv === "sandbox") problems.push(`${razorpay ? "The Razorpay key is a test key" : "CASHFREE_ENV is sandbox"} on the production deployment: real customers cannot pay.`);
  if (!live && i.keyEnv === "production") problems.push(`${razorpay ? "A live Razorpay key is" : "CASHFREE_ENV is production"} on a test deployment: use test keys outside production.`);
  if (razorpay && !i.webhookSecretSet) (live ? problems : warnings).push("RAZORPAY_WEBHOOK_SECRET is not set: Razorpay webhooks are refused.");
  const https = i.appUrl.startsWith("https://");
  if (!https) (live ? problems : warnings).push(live ? `The app URL is not https: ${name} webhooks cannot reach it.` : `The app URL is not https: ${name} cannot call the webhook; the return page recheck still confirms bookings.`);
  if (!i.cronSecretSet) (live ? problems : warnings).push("CRON_SECRET is not set: lapsed holds are not swept.");
  if (!i.receiptCompanyDetailsSet) warnings.push("CALVY_LEGAL_NAME / CALVY_ADDRESS are not set: receipts say \"Receipt details not configured\".");
  return { ready: problems.length === 0, mode: i.keyEnv, problems, warnings };
}
