import { createCashfreeProvider } from "./cashfree";
import { createCalvyRazorpayProvider } from "./calvyRazorpay";
import { calvyFeeGateway } from "./calvyGateway";
import { createMockProvider } from "./mock";
import type { PaymentProvider } from "./provider";

let cached: PaymentProvider | null | undefined;

/**
 * Calvy's OWN gateway for the booking fee: Razorpay by default, Cashfree when CALVY_PAYMENT_GATEWAY=cashfree (lib/payments/calvyGateway.ts).
 * Without that gateway's keys: the in-memory mock in dev/test, and null in production (callers must fail closed). A live Razorpay key outside
 * production gives no gateway at all.
 */
export function getPaymentProvider(env: NodeJS.ProcessEnv = process.env): PaymentProvider | null {
  if (env === process.env && cached !== undefined) return cached;
  const provider = calvyFeeGateway(env) === "razorpay" ? razorpay(env) : cashfree(env);
  if (env === process.env) cached = provider;
  return provider;
}

const fallback = (env: NodeJS.ProcessEnv): PaymentProvider | null => (env.NODE_ENV === "production" ? null : createMockProvider());

function razorpay(env: NodeJS.ProcessEnv): PaymentProvider | null {
  const keyId = env.RAZORPAY_KEY_ID?.trim(), keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return fallback(env);
  if (keyId.startsWith("rzp_live_") && env.NODE_ENV !== "production") return null;
  return createCalvyRazorpayProvider({ keyId, keySecret, apiBaseUrl: env.RAZORPAY_API_URL?.trim() || undefined });
}

function cashfree(env: NodeJS.ProcessEnv): PaymentProvider | null {
  if (!env.CASHFREE_APP_ID || !env.CASHFREE_SECRET_KEY) return fallback(env);
  return createCashfreeProvider({
    appId: env.CASHFREE_APP_ID,
    secretKey: env.CASHFREE_SECRET_KEY,
    env: env.CASHFREE_ENV === "production" ? "production" : "sandbox",
    apiBaseUrl: env.CASHFREE_SANDBOX_API_URL?.trim() || undefined,
  });
}

export * from "./provider";
