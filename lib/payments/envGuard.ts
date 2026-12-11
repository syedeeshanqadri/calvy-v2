// Startup guard for Calvy's OWN payment gateways (Cashfree for the Rs 10 fee and India plans, Razorpay for international plans).
// It returns plain-English problems (names and modes only, never a value); instrumentation.ts refuses to start the server when there is one.
//   1. Strict mode: once any Cashfree key or CASHFREE_ENV is present, CASHFREE_ENV must be exactly "sandbox" or "production" (a typo used to mean
//      sandbox without a word), and the keys must be of that mode: a live key with "sandbox", or a test key with "production", is an error.
//   2. Staging guard: live Cashfree (CASHFREE_ENV=production or a live key) and live Razorpay (rzp_live_) are only allowed on the real site,
//      NEXT_PUBLIC_APP_URL === "https://calvy.io". A Vercel staging or preview deployment, a laptop or CI can never run on live keys.
// Unrecognised key formats are tolerated in sandbox (dummy values in CI and dev) and refused in production mode.

export type PaymentEnv = Record<string, string | undefined>;

/** The only origin where live gateway keys may run. */
export const LIVE_APP_URL = "https://calvy.io";

const has = (v: string | undefined) => typeof v === "string" && v.trim() !== "";

export type KeyMode = "live" | "test" | "unknown";

/** Cashfree live secrets start `cfsk_ma_prod_`, test secrets `cfsk_ma_test_`. */
export function cashfreeSecretMode(secret: string | undefined): KeyMode {
  const s = secret?.trim() ?? "";
  if (s.startsWith("cfsk_ma_prod_")) return "live";
  if (s.startsWith("cfsk_ma_test_")) return "test";
  return "unknown";
}

/** Sandbox app ids start with TEST. A live app id has no such prefix (it is not otherwise recognisable). */
export function cashfreeAppIdIsTest(appId: string | undefined): boolean {
  return /^test/i.test(appId?.trim() ?? "");
}

/** Razorpay: `rzp_live_` or `rzp_test_`. */
export function razorpayKeyMode(keyId: string | undefined): KeyMode {
  const k = keyId?.trim() ?? "";
  if (k.startsWith("rzp_live_")) return "live";
  if (k.startsWith("rzp_test_")) return "test";
  return "unknown";
}

/** True when this environment would take real money through Calvy's own Cashfree. */
export function cashfreeIsLive(env: PaymentEnv): boolean {
  return env.CASHFREE_ENV === "production" || cashfreeSecretMode(env.CASHFREE_SECRET_KEY) === "live";
}

export function razorpayIsLive(env: PaymentEnv): boolean {
  return razorpayKeyMode(env.RAZORPAY_KEY_ID) === "live";
}

/** Every problem with the payment configuration; empty means the server may start. */
export function paymentEnvProblems(env: PaymentEnv = process.env): string[] {
  const out: string[] = [];

  // Cashfree
  const anyCashfree = has(env.CASHFREE_APP_ID) || has(env.CASHFREE_SECRET_KEY) || env.CASHFREE_ENV !== undefined;
  if (anyCashfree) {
    const mode = env.CASHFREE_ENV;
    if (mode !== "sandbox" && mode !== "production") {
      out.push(`CASHFREE_ENV must be exactly "sandbox" or "production" (it is ${mode === undefined ? "not set" : `"${mode}"`}). Anything else used to mean sandbox silently.`);
    }
    if (has(env.CASHFREE_APP_ID) !== has(env.CASHFREE_SECRET_KEY)) {
      out.push("CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be set together.");
    }
    const secret = cashfreeSecretMode(env.CASHFREE_SECRET_KEY);
    if (mode === "production") {
      if (has(env.CASHFREE_SECRET_KEY) && secret !== "live") out.push(`CASHFREE_ENV is "production" but CASHFREE_SECRET_KEY is not a live key (${secret === "test" ? "it is a test key" : "its format is not a Cashfree live secret, cfsk_ma_prod_..."}).`);
      if (has(env.CASHFREE_APP_ID) && cashfreeAppIdIsTest(env.CASHFREE_APP_ID)) out.push('CASHFREE_ENV is "production" but CASHFREE_APP_ID is a test App ID (it starts with TEST).');
    } else if (mode === "sandbox") {
      if (secret === "live") out.push('CASHFREE_ENV is "sandbox" but CASHFREE_SECRET_KEY is a live key. Set CASHFREE_ENV=production, or use the test keys.');
    }
  }

  // Which gateway takes the booking fee: a typo must not silently mean Razorpay.
  const gw = env.CALVY_PAYMENT_GATEWAY?.trim().toLowerCase();
  if (gw && gw !== "razorpay" && gw !== "cashfree") out.push(`CALVY_PAYMENT_GATEWAY must be "razorpay" or "cashfree" (it is "${env.CALVY_PAYMENT_GATEWAY}").`);

  // Razorpay
  if (has(env.RAZORPAY_KEY_ID) && razorpayKeyMode(env.RAZORPAY_KEY_ID) === "unknown") {
    out.push("RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_.");
  }

  // Staging guard: live money only on the real site.
  const live = [cashfreeIsLive(env) && anyCashfree ? "live Cashfree" : "", razorpayIsLive(env) ? "live Razorpay (rzp_live_)" : ""].filter(Boolean);
  if (live.length && env.NEXT_PUBLIC_APP_URL !== LIVE_APP_URL) {
    out.push(`${live.join(" and ")} is only allowed when NEXT_PUBLIC_APP_URL is exactly ${LIVE_APP_URL} (it is ${has(env.NEXT_PUBLIC_APP_URL) ? `"${env.NEXT_PUBLIC_APP_URL}"` : "not set"}). Staging, previews and local machines must use test keys.`);
  }
  return out;
}

/** The startup error text, or null when all is well. */
export function paymentEnvError(env: PaymentEnv = process.env): string | null {
  const problems = paymentEnvProblems(env);
  return problems.length ? `[payments] refusing to start: ${problems.join(" ")}` : null;
}
